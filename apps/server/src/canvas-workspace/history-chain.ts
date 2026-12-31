import type { CanvasAccount } from '@unfold/canvas-core';
import type { DomainOperation, ResourceRevision } from '@unfold/dto';

export type ResourceKind = ResourceRevision['kind'];

export type LogicalEffect = {
  kind: ResourceKind;
  id: string;
  beforeLogicalId: string;
  afterLogicalId: string;
};

export type ResourceHead = {
  kind: ResourceKind;
  id: string;
  logicalId: string;
  present: boolean;
  revision: number | null;
};

export type HistoryOrigin = 'command' | 'undo' | 'redo';

type LiveRevision = (kind: ResourceKind, id: string) => number | null;

export function observe(account: CanvasAccount, kind: ResourceKind, id: string): { present: boolean; revision: number | null } {
  const revision = liveRevision(account, kind, id);
  if (revision === null) return { present: false, revision: null };
  return { present: true, revision };
}

export function planCommandEffects(
  resources: readonly ResourceRevision[],
  heads: readonly ResourceHead[],
  mint: () => string,
): { ok: true; effects: LogicalEffect[]; heads: ResourceHead[] } | { ok: false; kind: ResourceKind } {
  const stored = new Map(heads.map((head) => [resourceKey(head.kind, head.id), head]));
  const effects: LogicalEffect[] = [];
  const next: ResourceHead[] = [];
  for (const resource of resources) {
    const head = stored.get(resourceKey(resource.kind, resource.id));
    const beforePresent = resource.before !== null;
    let beforeLogicalId: string;
    if (head) {
      if (head.present !== beforePresent || (head.present && head.revision !== resource.before)) {
        return { ok: false, kind: resource.kind };
      }
      beforeLogicalId = head.logicalId;
    } else {
      beforeLogicalId = mint();
    }
    let afterLogicalId = mint();
    if (afterLogicalId === beforeLogicalId) afterLogicalId = mint();
    effects.push({ kind: resource.kind, id: resource.id, beforeLogicalId, afterLogicalId });
    next.push({
      kind: resource.kind,
      id: resource.id,
      logicalId: afterLogicalId,
      present: resource.after !== null,
      revision: resource.after,
    });
  }
  return { ok: true, effects, heads: next };
}

export function proveApply(input: {
  resources: readonly ResourceRevision[];
  inverse: DomainOperation;
  effects: readonly LogicalEffect[];
  childId: string | null;
  heads: readonly ResourceHead[];
  account: CanvasAccount;
  boardCommand: boolean;
}): { ok: true; operation: DomainOperation; expectedBoardRevision?: number; boardId?: string } | { ok: false; kind: ResourceKind } {
  const fallback = input.resources[0]?.kind ?? input.effects[0]?.kind ?? 'board';
  if (input.childId || input.effects.length === 0 || !sameResourceSet(input.effects, input.resources)) {
    return { ok: false, kind: fallback };
  }
  const stored = new Map(input.heads.map((head) => [resourceKey(head.kind, head.id), head]));
  for (const effect of input.effects) {
    const head = stored.get(resourceKey(effect.kind, effect.id));
    const live = observe(input.account, effect.kind, effect.id);
    if (!head || head.logicalId !== effect.afterLogicalId || head.present !== live.present || head.revision !== live.revision) {
      return { ok: false, kind: effect.kind };
    }
  }
  const operation = executionInverse(input.inverse, (kind, id) => {
    const head = stored.get(resourceKey(kind, id));
    return head?.present ? head.revision : null;
  });
  if (!operation) return { ok: false, kind: fallback };
  if (!input.boardCommand) return { ok: true, operation };
  const board = input.resources.find((resource) => resource.kind === 'board' && resource.after !== null);
  const revision = board ? stored.get(resourceKey('board', board.id))?.revision ?? null : null;
  if (!board || revision === null) return { ok: false, kind: 'board' };
  return { ok: true, operation, expectedBoardRevision: revision, boardId: board.id };
}

export function reverseEffects(effects: readonly LogicalEffect[]): LogicalEffect[] {
  return effects.map((effect) => ({
    kind: effect.kind,
    id: effect.id,
    beforeLogicalId: effect.afterLogicalId,
    afterLogicalId: effect.beforeLogicalId,
  }));
}

export function landedHeads(effects: readonly LogicalEffect[], resources: readonly ResourceRevision[]): ResourceHead[] | null {
  const listed = new Map(resources.map((resource) => [resourceKey(resource.kind, resource.id), resource]));
  const heads: ResourceHead[] = [];
  for (const effect of effects) {
    const resource = listed.get(resourceKey(effect.kind, effect.id));
    if (!resource) return null;
    heads.push({
      kind: effect.kind,
      id: effect.id,
      logicalId: effect.afterLogicalId,
      present: resource.after !== null,
      revision: resource.after,
    });
  }
  return heads;
}

export function sameResourceSet(
  effects: readonly { kind: string; id: string }[],
  resources: readonly { kind: string; id: string }[],
): boolean {
  if (effects.length !== resources.length) return false;
  const keys = new Set(effects.map((effect) => resourceKey(effect.kind, effect.id)));
  if (keys.size !== effects.length) return false;
  return resources.every((resource) => keys.has(resourceKey(resource.kind, resource.id)));
}

export function physicalDecreased(resources: readonly ResourceRevision[]): ResourceKind | null {
  for (const resource of resources) {
    if (resource.before !== null && resource.after !== null && resource.after < resource.before) return resource.kind;
  }
  return null;
}

export function nextOrigin(origin: HistoryOrigin): 'undo' | 'redo' {
  return origin === 'undo' ? 'redo' : 'undo';
}

function executionInverse(inverse: DomainOperation, revisionOf: LiveRevision): DomainOperation | null {
  const copy = structuredClone(inverse);
  switch (copy.type) {
    case 'patch_content':
    case 'put_content_materials':
    case 'delete_content':
      return assignRevision(copy, revisionOf('content', copy.contentId));
    case 'patch_relation':
    case 'put_relation_materials':
    case 'delete_relation':
      return assignRevision(copy, revisionOf('relation', copy.relationId));
    case 'patch_board':
    case 'delete_board':
      return assignRevision(copy, revisionOf('board', copy.boardId));
    case 'duplicate_content':
      return assignRevision(copy, revisionOf('content', copy.sourceId));
    case 'revert_created_content': {
      const revision = revisionOf('content', copy.contentId);
      if (revision === null) return null;
      copy.expectedContentRevision = revision;
      return copy;
    }
    case 'restore_deleted_content':
    case 'restore_deleted_relation':
    case 'restore_deleted_board':
      return assignBoardRevisions(copy, revisionOf);
    default:
      return copy;
  }
}

function assignRevision<T extends { expectedRevision: number }>(operation: T, revision: number | null): T | null {
  if (revision === null) return null;
  operation.expectedRevision = revision;
  return operation;
}

function assignBoardRevisions<T extends { boards: { id: string; expectedRevision: number }[] }>(
  operation: T,
  revisionOf: LiveRevision,
): T | null {
  for (const board of operation.boards) {
    const revision = revisionOf('board', board.id);
    if (revision === null) return null;
    board.expectedRevision = revision;
  }
  return operation;
}

function liveRevision(account: CanvasAccount, kind: ResourceKind, id: string): number | null {
  if (kind === 'board') return account.boards.find((item) => item.id === id)?.revision ?? null;
  if (kind === 'content') return account.contents.find((item) => item.id === id)?.revision ?? null;
  return account.relations.find((item) => item.id === id)?.revision ?? null;
}

function resourceKey(kind: string, id: string): string {
  return `${kind}:${id}`;
}
