import type {
  BoardCommandResult,
  CanvasLiveEvent,
  DomainOperation,
  HistoryRecord,
  ResourceRevision,
  Tombstone,
} from '@unfold/dto';
import {
  CANVAS_MUTATION_RECEIPT_TTL_MS,
  boardCommandResultSchema,
  canvasLiveEventSchema,
  canvasMessages,
  historyRecordSchema,
  uuidSchema,
} from '@unfold/dto';
import {
  applyDomainOperation,
  closeTombstone,
  createIdConflict,
  matchTombstone,
  openTombstone,
  type ApplySuccess,
  type CanvasAccount,
} from '@unfold/canvas-core';
import { parseStamp } from './clock.js';
import {
  landedHeads,
  nextOrigin,
  physicalDecreased,
  planCommandEffects,
  proveApply,
  reverseEffects,
  sameResourceSet,
  type LogicalEffect,
} from './history-chain.js';
import { CanvasRollback, fail, failIssue, notFound, parseResponse, type CanvasFailure } from './http-error.js';
import {
  deleteExpiredReceipts,
  findOwners,
  loadHeads,
  loadHistory,
  loadHistoryMeta,
  loadReceipt,
  loadState,
  lockBoard,
  nextHistorySeq,
  persistPatch,
  saveEffects,
  saveHeads,
  saveHistory,
  saveReceipt,
  saveTombstones,
  withUserLock,
  newId,
  type CanvasState,
  type CanvasTx,
  type Database,
} from './store.js';

export type Outcome<T> = { ok: true; status: number; body: T; events: CanvasLiveEvent[] } | CanvasFailure;

type ResourceKind = 'content' | 'board' | 'relation';

type Primary = { kind: ResourceKind; id: string };

type CommitInput<T> = {
  operation: DomainOperation;
  forward: DomainOperation;
  clientId: string | null;
  mutationId: string | null;
  boardId?: string;
  expectedBoardRevision?: number;
  primary: Primary | null;
  ignoreAffectedBoardId?: string | null;
  status: number;
  receipt?: { boardId: string; mutationId: string; fingerprint: string };
  causal?: { origin: 'undo' | 'redo'; appliedHistoryId: string; effects: readonly LogicalEffect[] };
  present: (effect: Committed) => T;
};

export type Committed = {
  account: CanvasAccount;
  result: ApplySuccess;
  history: HistoryRecord;
  tombstone: Tombstone | null;
  affectedBoardIds: string[];
};

const boardCommandTypes = new Set<string>([
  'create_content_and_place',
  'place_content',
  'move_resize',
  'group',
  'dissolve_region',
  'add_mindmap_item',
  'reparent_mindmap',
  'join_mindmap',
  'detach_mindmap',
  'set_collapsed',
  'remove_items',
  'place_board_ref',
  'set_relation_view',
  'clear_relation_view',
  'set_item_presentation',
  'update_region',
  'revert_created_content',
  'restore_items',
  'restore_grouped_region',
  'restore_item_fields',
  'revert_items',
]);

export function isBoardCommand(operation: DomainOperation): boolean {
  return boardCommandTypes.has(operation.type);
}

export async function commitOperation<T>(db: Database, userId: string, now: string, input: CommitInput<T>): Promise<Outcome<T>> {
  const locked = await withUserLock(db, userId, async (tx) => {
    if (input.boardId) await lockBoard(tx, userId, input.boardId);
    if (input.receipt) {
      await deleteExpiredReceipts(tx, userId, parseStamp(now));
      const existing = await loadReceipt(tx, userId, input.receipt.boardId, input.receipt.mutationId);
      if (existing) {
        if (existing.fingerprint !== input.receipt.fingerprint) throw new CanvasRollback(fail(409, 'conflict', canvasMessages.mutationMismatch));
        const stored = parseResponse(boardCommandResultSchema, existing.response);
        return { ok: true as const, status: 200, body: { ...stored, replayed: true } as T, events: [] };
      }
    }
    const state = await loadState(tx, userId);
    const outcome = await finishPrepared(tx, userId, state, input, now);
    if (!outcome.ok) return outcome;
    if (input.receipt) {
      const expiresAt = new Date(parseStamp(now).getTime() + CANVAS_MUTATION_RECEIPT_TTL_MS);
      await saveReceipt(tx, userId, input.receipt.boardId, input.receipt.mutationId, input.receipt.fingerprint, outcome.body, expiresAt);
    }
    return outcome;
  });
  return locked;
}

export async function applySavedHistory<T>(
  db: Database,
  userId: string,
  historyId: string,
  tombstoneRevision: number | null,
  clientId: string | null,
  now: string,
  pathResourceId: string | null,
  present: (effect: Committed) => T,
): Promise<Outcome<T>> {
  return withUserLock(db, userId, async (tx) => prepareHistory(
    tx,
    userId,
    historyId,
    tombstoneRevision,
    clientId,
    now,
    pathResourceId,
    present,
  ));
}

async function prepareHistory<T>(
  tx: CanvasTx,
  userId: string,
  historyId: string,
  tombstoneRevision: number | null,
  clientId: string | null,
  now: string,
  pathResourceId: string | null,
  present: (effect: Committed) => T,
): Promise<Outcome<T>> {
  const record = await loadHistory(tx, userId, historyId);
  if (!record) throw new CanvasRollback(notFound);
  const restoring = restoredResource(record.inverse);
  if (restoring) {
    if (tombstoneRevision === null) throw new CanvasRollback(fail(400, 'invalid_body', canvasMessages.invalidBody));
    if (pathResourceId && pathResourceId !== restoring.id) throw new CanvasRollback(fail(400, 'invalid_body', canvasMessages.invalidBody));
  } else if (tombstoneRevision !== null) {
    throw new CanvasRollback(fail(400, 'invalid_body', canvasMessages.invalidBody));
  }
  const board = record.resources.find((resource) => resource.kind === 'board' && resource.after !== null);
  if (isBoardCommand(record.inverse)) {
    if (!board) throw new CanvasRollback(fail(400, 'invalid_body', canvasMessages.dangling));
    await lockBoard(tx, userId, board.id);
  }
  const state = await loadState(tx, userId);
  if (restoring) {
    const current = state.tombstones.find((item) => item.resourceKind === restoring.kind && item.resourceId === restoring.id) ?? null;
    const issue = matchTombstone(current, historyId, tombstoneRevision ?? 0);
    if (issue) throw new CanvasRollback(failIssue(issue));
  }
  const meta = await loadHistoryMeta(tx, userId, historyId);
  if (!meta) throw new CanvasRollback(revisionConflict(record.resources[0]?.kind ?? 'board'));
  const heads = await loadHeads(tx, userId, record.resources.map((resource) => resource.id));
  const proof = proveApply({
    resources: record.resources,
    inverse: record.inverse,
    effects: meta.effects,
    childId: meta.childId,
    heads,
    account: state.account,
    boardCommand: isBoardCommand(record.inverse),
  });
  if (!proof.ok) throw new CanvasRollback(revisionConflict(proof.kind));
  return finishPrepared(tx, userId, state, {
    operation: proof.operation,
    forward: proof.operation,
    clientId,
    mutationId: null,
    ...(proof.boardId !== undefined && proof.expectedBoardRevision !== undefined
      ? { boardId: proof.boardId, expectedBoardRevision: proof.expectedBoardRevision }
      : {}),
    primary: primaryOf(proof.operation),
    ignoreAffectedBoardId: proof.operation.type === 'delete_board' ? proof.operation.boardId : null,
    status: 200,
    causal: { origin: nextOrigin(meta.origin), appliedHistoryId: record.id, effects: meta.effects },
    present,
  }, now);
}

async function finishPrepared<T>(tx: CanvasTx, userId: string, state: CanvasState, input: CommitInput<T>, now: string): Promise<Outcome<T>> {
  await assertIds(tx, userId, state, input.operation);
  const applied = applyDomainOperation(state.account, input.operation, {
    now,
    assetIds: state.assetIds,
    ...(input.expectedBoardRevision !== undefined ? { expectedBoardRevision: input.expectedBoardRevision } : {}),
    ...(input.boardId ? { boardId: input.boardId } : {}),
  });
  if (!applied.ok) throw new CanvasRollback(failIssue(applied.issues[0] ?? { code: 'invalid', message: canvasMessages.invalidBody }));
  const decreased = physicalDecreased(applied.resources);
  if (decreased) throw new CanvasRollback(revisionConflict(decreased));
  const history = parseResponse(historyRecordSchema, {
    id: newId(),
    at: now,
    label: applied.label,
    forward: input.forward,
    inverse: applied.inverse,
    resources: applied.resources,
    patch: withoutEmptyBoard(applied.patch),
  });
  const planned = planTombstones(state.tombstones, applied.resources, history.id);
  if (!planned.ok) throw new CanvasRollback(failIssue(planned.issue));
  const chain = await historyChain(tx, userId, input.causal, applied.resources);
  await persistPatch(tx, userId, history.patch, now);
  await saveTombstones(tx, userId, [...planned.opened, ...planned.closed]);
  await saveHistory(tx, userId, {
    record: history,
    seq: await nextHistorySeq(tx, userId),
    origin: input.causal?.origin ?? 'command',
    appliedHistoryId: input.causal?.appliedHistoryId ?? null,
    clientId: input.clientId,
  });
  await saveEffects(tx, userId, history.id, chain.effects);
  await saveHeads(tx, userId, chain.heads);
  const effect: Committed = {
    account: applied.account,
    result: { ...applied, patch: history.patch },
    history,
    tombstone: primaryTombstone(input.primary, planned.opened, planned.closed),
    affectedBoardIds: affectedBoardIds(applied.resources, input.ignoreAffectedBoardId ?? null),
  };
  return { ok: true, status: input.status, body: input.present(effect), events: liveEvents(applied.resources, input.clientId, input.mutationId) };
}

async function historyChain(
  tx: CanvasTx,
  userId: string,
  causal: CommitInput<unknown>['causal'],
  resources: readonly ResourceRevision[],
): Promise<{ effects: LogicalEffect[]; heads: Parameters<typeof saveHeads>[2] }> {
  if (causal) {
    if (!sameResourceSet(causal.effects, resources)) throw new CanvasRollback(revisionConflict(resources[0]?.kind ?? 'board'));
    const effects = reverseEffects(causal.effects);
    const heads = landedHeads(effects, resources);
    if (!heads) throw new CanvasRollback(revisionConflict(resources[0]?.kind ?? 'board'));
    return { effects, heads };
  }
  const planned = planCommandEffects(resources, await loadHeads(tx, userId, resources.map((resource) => resource.id)), newId);
  if (!planned.ok) throw new CanvasRollback(revisionConflict(planned.kind));
  return planned;
}

export function presentCommand(boardId: string, mutationId: string, effect: Committed): BoardCommandResult {
  if (!effect.result.snapshot) throw new Error('board command did not return a snapshot');
  const board = effect.account.boards.find((item) => item.id === boardId);
  if (!board) throw new Error('board command lost the board');
  return parseResponse(boardCommandResultSchema, {
    boardId,
    revision: board.revision,
    mutationId,
    replayed: false,
    patch: effect.history.patch,
    snapshot: effect.result.snapshot,
    history: effect.history,
    tombstone: effect.tombstone,
  });
}

async function assertIds(tx: CanvasTx, userId: string, state: CanvasState, operation: DomainOperation): Promise<void> {
  const fresh = new Set(freshIds(operation));
  const referenced = collectIds(operation);
  const owners = await findOwners(tx, [...referenced, ...fresh]);
  for (const id of referenced) {
    if (fresh.has(id)) continue;
    const owner = owners.get(id);
    if (owner && owner !== userId) throw new CanvasRollback(notFound);
  }
  for (const id of fresh) {
    const owner = owners.get(id);
    if (owner && owner !== userId) throw new CanvasRollback(notFound);
    if (owner === userId) throw new CanvasRollback(fail(409, 'conflict', canvasMessages.duplicateId));
    const tombstone = state.tombstones.find((item) => item.resourceId === id) ?? null;
    if (createIdConflict(false, tombstone)) throw new CanvasRollback(fail(409, 'conflict', canvasMessages.duplicateId));
  }
}

function freshIds(operation: DomainOperation): string[] {
  switch (operation.type) {
    case 'create_content':
      return [operation.content.id];
    case 'create_board':
      return [operation.id];
    case 'duplicate_content':
      return [operation.id];
    case 'create_relation':
      return [operation.id];
    case 'create_content_and_place':
      return [operation.content.id, operation.item.id];
    case 'add_mindmap_item':
      return [operation.content.id, operation.itemId];
    case 'place_content':
      return [operation.item.id];
    case 'place_board_ref':
      return [operation.item.id];
    case 'group':
      return [operation.regionId];
    default:
      return [];
  }
}

function collectIds(value: unknown): string[] {
  const ids = new Set<string>();
  walk(value, ids, '');
  return [...ids];
}

function walk(value: unknown, ids: Set<string>, key: string): void {
  if (typeof value === 'string') {
    if (idKey(key) && uuidSchema.safeParse(value).success) ids.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (idKey(key) && typeof item === 'string' && uuidSchema.safeParse(item).success) ids.add(item);
      else walk(item, ids, '');
    }
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [childKey, item] of Object.entries(value)) walk(item, ids, childKey);
}

function idKey(key: string): boolean {
  return key === 'id' || key.endsWith('Id') || key.endsWith('Ids');
}

function planTombstones(previous: readonly Tombstone[], resources: readonly ResourceRevision[], historyId: string) {
  const byKey = new Map(previous.map((item) => [`${item.resourceKind}:${item.resourceId}`, item]));
  const opened: Tombstone[] = [];
  const closed: Tombstone[] = [];
  for (const resource of resources) {
    if (resource.kind !== 'content' && resource.kind !== 'relation' && resource.kind !== 'board') continue;
    const key = `${resource.kind}:${resource.id}`;
    const prior = byKey.get(key) ?? null;
    if (resource.after === null && resource.before !== null) {
      const result = openTombstone(prior, resource.kind, resource.id, historyId);
      if (!result.ok) return result;
      byKey.set(key, result.tombstone);
      opened.push(result.tombstone);
    } else if (resource.before === null && resource.after !== null && prior?.open) {
      const next = closeTombstone(prior);
      byKey.set(key, next);
      closed.push(next);
    }
  }
  return { ok: true as const, opened, closed };
}

function primaryTombstone(primary: Primary | null, opened: readonly Tombstone[], closed: readonly Tombstone[]): Tombstone | null {
  if (!primary) return null;
  return opened.find((item) => item.resourceKind === primary.kind && item.resourceId === primary.id)
    ?? closed.find((item) => item.resourceKind === primary.kind && item.resourceId === primary.id)
    ?? null;
}

function affectedBoardIds(resources: readonly ResourceRevision[], ignore: string | null): string[] {
  return resources
    .filter((resource) => resource.kind === 'board' && resource.before !== null && resource.after !== null && resource.id !== ignore)
    .map((resource) => resource.id);
}

function liveEvents(resources: readonly ResourceRevision[], clientId: string | null, mutationId: string | null): CanvasLiveEvent[] {
  return resources.map((resource) => parseResponse(canvasLiveEventSchema, {
    type: 'canvas_changed',
    resource: resource.kind,
    id: resource.id,
    revision: resource.after,
    clientId,
    mutationId,
  }));
}

function withoutEmptyBoard<T extends { board?: unknown }>(patch: T): T {
  if (patch.board === undefined) {
    const copy = { ...patch };
    delete copy.board;
    return copy;
  }
  return patch;
}

function restoredResource(operation: DomainOperation): Primary | null {
  if (operation.type === 'restore_deleted_content') return { kind: 'content', id: operation.content.id };
  if (operation.type === 'restore_deleted_relation') return { kind: 'relation', id: operation.relation.id };
  if (operation.type === 'restore_deleted_board') return { kind: 'board', id: operation.board.id };
  return null;
}

function primaryOf(operation: DomainOperation): Primary | null {
  switch (operation.type) {
    case 'delete_content':
    case 'revert_created_content':
      return { kind: 'content', id: operation.type === 'delete_content' ? operation.contentId : operation.contentId };
    case 'delete_relation':
      return { kind: 'relation', id: operation.relationId };
    case 'delete_board':
      return { kind: 'board', id: operation.boardId };
    default:
      return restoredResource(operation);
  }
}

function revisionConflict(kind: ResourceRevision['kind']): CanvasFailure {
  if (kind === 'content') return fail(409, 'conflict', canvasMessages.contentRevision);
  if (kind === 'relation') return fail(409, 'conflict', canvasMessages.relationRevision);
  return fail(409, 'conflict', canvasMessages.boardRevision);
}
