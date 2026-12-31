import { randomUUID } from 'node:crypto';
import type { BoardPatch, HistoryRecord, Tombstone } from '@unfold/dto';
import { historyRecordSchema } from '@unfold/dto';
import type { CanvasAccount } from '@unfold/canvas-core';
import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { createDb } from '../db/client.js';
import {
  canvasAssetRefs,
  canvasAssets,
  canvasBoardItems,
  canvasBoards,
  canvasCommandReceipts,
  canvasContents,
  canvasHistory,
  canvasHistoryEffects,
  canvasMaterialLinks,
  canvasRelationViews,
  canvasRelations,
  canvasResourceHeads,
  canvasTombstones,
} from '../db/schema.js';
import type { HistoryOrigin, LogicalEffect, ResourceHead, ResourceKind } from './history-chain.js';
import { parseStamp } from './clock.js';
import { CanvasRollback, duplicateId, notFound, parseResponse, postgresCode, type CanvasFailure } from './http-error.js';
import {
  boardFromRow,
  boardValues,
  contentFromRow,
  contentValues,
  itemFromRow,
  itemValues,
  materialFromRow,
  referencedAssetIds,
  relationFromRow,
  relationValues,
  tombstoneFromRow,
  viewFromRow,
} from './rows.js';

export type Database = ReturnType<typeof createDb>;
export type CanvasTx = Parameters<Parameters<Database['transaction']>[0]>[0];

export type CanvasState = {
  account: CanvasAccount;
  tombstones: Tombstone[];
  assetIds: Set<string>;
};

type IdOwner = { id: string; userId: string };

export async function withUserLock<T>(db: Database, userId: string, run: (tx: CanvasTx) => Promise<T>): Promise<T | CanvasFailure> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(cast(${userId} as text), 421))`);
      return run(tx);
    });
  } catch (error) {
    if (error instanceof CanvasRollback) return error.failure;
    const code = postgresCode(error);
    if (code === '23505') return duplicateId;
    if (code === '23503') return notFound;
    throw error;
  }
}

export async function lockBoard(tx: CanvasTx, userId: string, boardId: string): Promise<void> {
  await tx.execute(sql`select id from canvas_boards where user_id = cast(${userId} as uuid) and id = cast(${boardId} as uuid) for update`);
}

/** 快照、搜索、导出共用。快照从本事务第一条查询开始，中途提交的写入不会混进来。 */
export const consistentRead = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

export async function lockAsset(tx: CanvasTx, assetId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(cast(${assetId} as text), 422))`);
}

export async function readState(db: Database, userId: string, betweenReads?: () => Promise<void>): Promise<CanvasState> {
  return db.transaction(async (tx) => loadState(tx, userId, betweenReads), consistentRead);
}

export async function loadState(tx: CanvasTx, userId: string, betweenReads?: () => Promise<void>): Promise<CanvasState> {
  const contentRows = await tx.select().from(canvasContents).where(and(eq(canvasContents.userId, userId), isNull(canvasContents.deletedAt)));
  if (betweenReads) await betweenReads();
  const boardRows = await tx.select().from(canvasBoards).where(and(eq(canvasBoards.userId, userId), isNull(canvasBoards.deletedAt)));
  const itemRows = await tx.select().from(canvasBoardItems).where(eq(canvasBoardItems.userId, userId));
  const relationRows = await tx.select().from(canvasRelations).where(and(eq(canvasRelations.userId, userId), isNull(canvasRelations.deletedAt)));
  const viewRows = await tx.select().from(canvasRelationViews).where(eq(canvasRelationViews.userId, userId));
  const materialRows = await tx.select().from(canvasMaterialLinks).where(eq(canvasMaterialLinks.userId, userId));
  const tombstoneRows = await tx.select().from(canvasTombstones).where(eq(canvasTombstones.userId, userId));
  const assetRows = await tx.select({ id: canvasAssets.id }).from(canvasAssets).where(eq(canvasAssets.userId, userId));
  return {
    account: {
      contents: contentRows.map(contentFromRow),
      boards: boardRows.map(boardFromRow),
      items: itemRows.map(itemFromRow),
      relations: relationRows.map(relationFromRow),
      relationViews: viewRows.map(viewFromRow),
      materials: materialRows.map(materialFromRow),
    },
    tombstones: tombstoneRows.map(tombstoneFromRow),
    assetIds: new Set(assetRows.map((row) => row.id)),
  };
}

export async function findOwners(tx: CanvasTx, ids: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  const owners = new Map<string, string>();
  if (unique.length === 0) return owners;
  const tables = [
    { table: canvasContents, id: canvasContents.id, userId: canvasContents.userId },
    { table: canvasBoards, id: canvasBoards.id, userId: canvasBoards.userId },
    { table: canvasRelations, id: canvasRelations.id, userId: canvasRelations.userId },
    { table: canvasBoardItems, id: canvasBoardItems.id, userId: canvasBoardItems.userId },
    { table: canvasAssets, id: canvasAssets.id, userId: canvasAssets.userId },
  ];
  for (const source of tables) {
    const rows = await tx
      .select({ id: source.id, userId: source.userId })
      .from(source.table)
      .where(inArray(source.id, unique));
    for (const row of rows) owners.set(row.id, row.userId);
  }
  return owners;
}

export async function persistPatch(tx: CanvasTx, userId: string, patch: BoardPatch, now: string): Promise<void> {
  await deleteMaterials(tx, userId, patch.deleteMaterials);
  await deleteViews(tx, userId, patch.deleteRelationViewIds);
  await deleteIds(tx, canvasBoardItems, canvasBoardItems.userId, canvasBoardItems.id, userId, patch.deleteItemIds);
  await softDelete(tx, canvasRelations, userId, patch.deleteRelationIds, now);
  await softDelete(tx, canvasContents, userId, patch.deleteContentIds, now);
  await softDelete(tx, canvasBoards, userId, patch.deleteBoardIds, now);
  for (const board of patch.upsertBoards) await upsertBoard(tx, userId, board);
  if (patch.board) await upsertBoard(tx, userId, patch.board);
  for (const content of patch.upsertContents) await upsertContent(tx, userId, content);
  for (const relation of patch.upsertRelations) await upsertRelation(tx, userId, relation);
  for (const item of patch.upsertItems) await upsertItem(tx, userId, item);
  for (const view of patch.upsertRelationViews) await upsertView(tx, userId, view);
  for (const link of patch.upsertMaterials) await upsertMaterial(tx, userId, link);
  await replaceAssetRefs(tx, userId, patch);
}

export async function saveTombstones(tx: CanvasTx, userId: string, tombstones: readonly Tombstone[]): Promise<void> {
  for (const tombstone of tombstones) {
    const values = {
      userId,
      resourceKind: tombstone.resourceKind,
      resourceId: tombstone.resourceId,
      revision: tombstone.revision,
      historyId: tombstone.historyId,
      open: tombstone.open,
    };
    const updated = await tx
      .update(canvasTombstones)
      .set({ revision: tombstone.revision, historyId: tombstone.historyId, open: tombstone.open })
      .where(and(eq(canvasTombstones.userId, userId), eq(canvasTombstones.resourceKind, tombstone.resourceKind), eq(canvasTombstones.resourceId, tombstone.resourceId)))
      .returning({ id: canvasTombstones.resourceId });
    if (updated.length === 0) await tx.insert(canvasTombstones).values(values);
  }
}

export type HistoryWrite = {
  record: HistoryRecord;
  seq: number;
  origin: HistoryOrigin;
  appliedHistoryId: string | null;
  clientId: string | null;
};

export async function saveHistory(tx: CanvasTx, userId: string, write: HistoryWrite): Promise<void> {
  const parsed = parseResponse(historyRecordSchema, write.record);
  await tx.insert(canvasHistory).values({
    id: parsed.id,
    userId,
    record: parsed,
    createdAt: parseStamp(parsed.at),
    seq: write.seq,
    origin: write.origin,
    appliedHistoryId: write.appliedHistoryId,
    clientId: write.clientId,
  });
}

export async function nextHistorySeq(tx: CanvasTx, userId: string): Promise<number> {
  const rows = await tx
    .select({ seq: canvasHistory.seq })
    .from(canvasHistory)
    .where(eq(canvasHistory.userId, userId))
    .orderBy(desc(canvasHistory.seq))
    .limit(1);
  return Number(rows[0]?.seq ?? 0) + 1;
}

export async function loadHistoryMeta(
  tx: CanvasTx,
  userId: string,
  historyId: string,
): Promise<{ origin: HistoryOrigin; effects: LogicalEffect[]; childId: string | null } | null> {
  const rows = await tx
    .select({ origin: canvasHistory.origin })
    .from(canvasHistory)
    .where(and(eq(canvasHistory.userId, userId), eq(canvasHistory.id, historyId)))
    .limit(1);
  const origin = rows[0]?.origin;
  if (origin !== 'command' && origin !== 'undo' && origin !== 'redo') return null;
  const effects = await tx
    .select()
    .from(canvasHistoryEffects)
    .where(and(eq(canvasHistoryEffects.userId, userId), eq(canvasHistoryEffects.historyId, historyId)));
  const children = await tx
    .select({ id: canvasHistory.id })
    .from(canvasHistory)
    .where(and(eq(canvasHistory.userId, userId), eq(canvasHistory.appliedHistoryId, historyId)))
    .limit(1);
  return {
    origin,
    effects: effects.flatMap((effect) => {
      if (!isResourceKind(effect.resourceKind)) return [];
      return [{
        kind: effect.resourceKind,
        id: effect.resourceId,
        beforeLogicalId: effect.beforeLogicalId,
        afterLogicalId: effect.afterLogicalId,
      }];
    }),
    childId: children[0]?.id ?? null,
  };
}

export async function loadHeads(tx: CanvasTx, userId: string, ids: readonly string[]): Promise<ResourceHead[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = await tx
    .select()
    .from(canvasResourceHeads)
    .where(and(eq(canvasResourceHeads.userId, userId), inArray(canvasResourceHeads.resourceId, unique)));
  return rows.flatMap((row) => {
    if (!isResourceKind(row.resourceKind)) return [];
    return [{
      kind: row.resourceKind,
      id: row.resourceId,
      logicalId: row.logicalId,
      present: row.present,
      revision: row.revision,
    }];
  });
}

export async function saveHeads(tx: CanvasTx, userId: string, heads: readonly ResourceHead[]): Promise<void> {
  if (heads.length === 0) return;
  await tx
    .insert(canvasResourceHeads)
    .values(heads.map((head) => ({
      userId,
      resourceKind: head.kind,
      resourceId: head.id,
      logicalId: head.logicalId,
      present: head.present,
      revision: head.revision,
    })))
    .onConflictDoUpdate({
      target: [canvasResourceHeads.userId, canvasResourceHeads.resourceKind, canvasResourceHeads.resourceId],
      set: {
        logicalId: sql`excluded.logical_id`,
        present: sql`excluded.present`,
        revision: sql`excluded.revision`,
      },
    });
}

export async function saveEffects(tx: CanvasTx, userId: string, historyId: string, effects: readonly LogicalEffect[]): Promise<void> {
  if (effects.length === 0) return;
  await tx.insert(canvasHistoryEffects).values(effects.map((effect) => ({
    historyId,
    userId,
    resourceKind: effect.kind,
    resourceId: effect.id,
    beforeLogicalId: effect.beforeLogicalId,
    afterLogicalId: effect.afterLogicalId,
  })));
}

function isResourceKind(value: string): value is ResourceKind {
  return value === 'content' || value === 'relation' || value === 'board';
}

export async function loadHistory(tx: CanvasTx, userId: string, historyId: string): Promise<HistoryRecord | null> {
  const rows = await tx
    .select({ record: canvasHistory.record })
    .from(canvasHistory)
    .where(and(eq(canvasHistory.userId, userId), eq(canvasHistory.id, historyId)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return parseResponse(historyRecordSchema, row.record);
}

export async function loadReceipt(tx: CanvasTx, userId: string, boardId: string, mutationId: string) {
  const rows = await tx
    .select()
    .from(canvasCommandReceipts)
    .where(and(eq(canvasCommandReceipts.userId, userId), eq(canvasCommandReceipts.boardId, boardId), eq(canvasCommandReceipts.mutationId, mutationId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function deleteExpiredReceipts(tx: CanvasTx, userId: string, now: Date): Promise<void> {
  await tx.delete(canvasCommandReceipts).where(and(eq(canvasCommandReceipts.userId, userId), lt(canvasCommandReceipts.expiresAt, now)));
}

export async function saveReceipt(
  tx: CanvasTx,
  userId: string,
  boardId: string,
  mutationId: string,
  fingerprint: string,
  response: unknown,
  expiresAt: Date,
): Promise<void> {
  await tx.insert(canvasCommandReceipts).values({ userId, boardId, mutationId, fingerprint, response, expiresAt });
}

export function newId(): string {
  return randomUUID();
}

async function upsertContent(tx: CanvasTx, userId: string, content: CanvasAccount['contents'][number]): Promise<void> {
  const values = contentValues(userId, content);
  const { createdAt, ...mutable } = values;
  const updated = await tx
    .update(canvasContents)
    .set(mutable)
    .where(and(eq(canvasContents.id, content.id), eq(canvasContents.userId, userId)))
    .returning({ id: canvasContents.id });
  if (updated.length === 0) await tx.insert(canvasContents).values({ ...values, createdAt });
}

async function upsertBoard(tx: CanvasTx, userId: string, board: CanvasAccount['boards'][number]): Promise<void> {
  const values = boardValues(userId, board);
  const { createdAt, ...mutable } = values;
  const updated = await tx
    .update(canvasBoards)
    .set(mutable)
    .where(and(eq(canvasBoards.id, board.id), eq(canvasBoards.userId, userId)))
    .returning({ id: canvasBoards.id });
  if (updated.length === 0) await tx.insert(canvasBoards).values({ ...values, createdAt });
}

async function upsertRelation(tx: CanvasTx, userId: string, relation: CanvasAccount['relations'][number]): Promise<void> {
  const values = relationValues(userId, relation);
  const { createdAt, ...mutable } = values;
  const updated = await tx
    .update(canvasRelations)
    .set(mutable)
    .where(and(eq(canvasRelations.id, relation.id), eq(canvasRelations.userId, userId)))
    .returning({ id: canvasRelations.id });
  if (updated.length === 0) await tx.insert(canvasRelations).values({ ...values, createdAt });
}

async function upsertItem(tx: CanvasTx, userId: string, item: CanvasAccount['items'][number]): Promise<void> {
  const values = itemValues(userId, item);
  const { createdAt, ...mutable } = values;
  const updated = await tx
    .update(canvasBoardItems)
    .set(mutable)
    .where(and(eq(canvasBoardItems.id, item.id), eq(canvasBoardItems.userId, userId)))
    .returning({ id: canvasBoardItems.id });
  if (updated.length === 0) await tx.insert(canvasBoardItems).values({ ...values, createdAt });
}

async function upsertView(tx: CanvasTx, userId: string, view: CanvasAccount['relationViews'][number]): Promise<void> {
  const values = {
    userId,
    boardId: view.boardId,
    relationId: view.relationId,
    fromItemId: view.fromItemId,
    toItemId: view.toItemId,
    hidden: view.hidden,
    appearance: view.appearance,
  };
  const updated = await tx
    .update(canvasRelationViews)
    .set({ fromItemId: view.fromItemId, toItemId: view.toItemId, hidden: view.hidden, appearance: view.appearance })
    .where(and(eq(canvasRelationViews.boardId, view.boardId), eq(canvasRelationViews.relationId, view.relationId), eq(canvasRelationViews.userId, userId)))
    .returning({ relationId: canvasRelationViews.relationId });
  if (updated.length === 0) await tx.insert(canvasRelationViews).values(values);
}

async function upsertMaterial(tx: CanvasTx, userId: string, link: CanvasAccount['materials'][number]): Promise<void> {
  const values = { userId, ownerKind: link.ownerKind, ownerId: link.ownerId, contentId: link.contentId, sortOrder: link.order };
  const updated = await tx
    .update(canvasMaterialLinks)
    .set({ sortOrder: link.order })
    .where(and(
      eq(canvasMaterialLinks.userId, userId),
      eq(canvasMaterialLinks.ownerKind, link.ownerKind),
      eq(canvasMaterialLinks.ownerId, link.ownerId),
      eq(canvasMaterialLinks.contentId, link.contentId),
    ))
    .returning({ contentId: canvasMaterialLinks.contentId });
  if (updated.length === 0) await tx.insert(canvasMaterialLinks).values(values);
}

async function deleteMaterials(tx: CanvasTx, userId: string, links: BoardPatch['deleteMaterials']): Promise<void> {
  for (const link of links) {
    await tx.delete(canvasMaterialLinks).where(and(
      eq(canvasMaterialLinks.userId, userId),
      eq(canvasMaterialLinks.ownerKind, link.ownerKind),
      eq(canvasMaterialLinks.ownerId, link.ownerId),
      eq(canvasMaterialLinks.contentId, link.contentId),
    ));
  }
}

async function deleteViews(tx: CanvasTx, userId: string, keys: BoardPatch['deleteRelationViewIds']): Promise<void> {
  for (const key of keys) {
    await tx.delete(canvasRelationViews).where(and(
      eq(canvasRelationViews.userId, userId),
      eq(canvasRelationViews.boardId, key.boardId),
      eq(canvasRelationViews.relationId, key.relationId),
    ));
  }
}

async function deleteIds(
  tx: CanvasTx,
  table: typeof canvasBoardItems,
  userColumn: typeof canvasBoardItems.userId,
  idColumn: typeof canvasBoardItems.id,
  userId: string,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  await tx.delete(table).where(and(eq(userColumn, userId), inArray(idColumn, [...ids])));
}

async function softDelete(
  tx: CanvasTx,
  table: typeof canvasContents | typeof canvasBoards | typeof canvasRelations,
  userId: string,
  ids: readonly string[],
  now: string,
): Promise<void> {
  if (ids.length === 0) return;
  const deletedAt = parseStamp(now);
  await tx
    .update(table)
    .set({ deletedAt, updatedAt: deletedAt })
    .where(and(eq(table.userId, userId), inArray(table.id, [...ids]), isNull(table.deletedAt)));
}

async function replaceAssetRefs(tx: CanvasTx, userId: string, patch: BoardPatch): Promise<void> {
  const contentIds = [...new Set([...patch.deleteContentIds, ...patch.upsertContents.map((content) => content.id)])];
  if (contentIds.length > 0) {
    await tx.delete(canvasAssetRefs).where(and(eq(canvasAssetRefs.userId, userId), inArray(canvasAssetRefs.contentId, contentIds)));
  }
  const refs = new Map<string, { assetId: string; userId: string; contentId: string }>();
  for (const content of patch.upsertContents) {
    for (const assetId of referencedAssetIds(content)) {
      refs.set(`${content.id}:${assetId}`, { assetId, userId, contentId: content.id });
    }
  }
  const values = [...refs.values()];
  if (values.length > 0) await tx.insert(canvasAssetRefs).values(values);
}

export type { IdOwner };
