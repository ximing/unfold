import type { CanvasBackup, CanvasSearchHit, Content, ContentSummary, MaterialSummary } from '@unfold/dto';
import {
  CANVAS_EXCERPT_MAX,
  assetResponseSchema,
  canvasBackupSchema,
  canvasMessages,
} from '@unfold/dto';
import {
  adaptPrototypeV2,
  boardSnapshot,
  contentSearchText,
  contentUsageOf,
  decodeBase64,
  imageBytesIssue,
  includesQuery,
  paginate,
  remapBackup,
  validateBackup,
  type CanvasAccount,
} from '@unfold/canvas-core';
import { and, eq } from 'drizzle-orm';
import {
  canvasAssetRefs,
  canvasAssets,
  canvasBoardItems,
  canvasBoards,
  canvasContents,
  canvasMaterialLinks,
  canvasRelationViews,
  canvasRelations,
} from '../db/schema.js';
import { nowStamp, parseStamp, stamp } from './clock.js';
import { AssetFileBusy, readCanvasAsset, readInspiration, removeCanvasAssets, writeCanvasAsset } from './files.js';
import type { ResourceHead } from './history-chain.js';
import { CanvasRollback, duplicateId, fail, failIssue, notFound, parseResponse, type CanvasFailure } from './http-error.js';
import { boardValues, contentValues, itemValues, referencedAssetIds, relationValues } from './rows.js';
import { consistentRead, findOwners, loadHeads, loadState, lockAsset, newId, saveHeads, withUserLock, type CanvasTx, type Database } from './store.js';

type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export type ImportedIds = {
  contents: { id: string; revision: number }[];
  boards: { id: string; revision: number }[];
  relations: { id: string; revision: number }[];
  assetIds: string[];
};

type HitSource = { updatedAt: string; id: string; hit: CanvasSearchHit };

export function listBoards(account: CanvasAccount, cursor: string | undefined, limit: number) {
  const page = paginate(account.boards, limit, cursor ?? null, (board) => ({ sort: board.updatedAt, id: board.id }));
  if (!page) return fail(400, 'invalid_body', canvasMessages.cursor);
  return { ok: true as const, status: 200, body: { items: page.items, nextCursor: page.nextCursor } };
}

export function listContents(
  account: CanvasAccount,
  filter: { q?: string; unplaced?: 'true' | 'false'; kind?: Content['kind'] },
  cursor: string | undefined,
  limit: number,
) {
  const placed = placedIds(account);
  const items = account.contents.filter((content) => {
    if (filter.kind && content.kind !== filter.kind) return false;
    if (filter.unplaced === 'true' && placed.has(content.id)) return false;
    if (filter.unplaced === 'false' && !placed.has(content.id)) return false;
    if (filter.q && !includesQuery(contentSearchText(content), filter.q)) return false;
    return true;
  });
  const page = paginate(items, limit, cursor ?? null, (content) => ({ sort: content.updatedAt, id: content.id }));
  if (!page) return fail(400, 'invalid_body', canvasMessages.cursor);
  return {
    ok: true as const,
    status: 200,
    body: {
      items: page.items.map((content) => summarize(content, placed.has(content.id))),
      nextCursor: page.nextCursor,
    },
  };
}

export function searchAccount(
  account: CanvasAccount,
  query: string,
  boardId: string | undefined,
  cursor: string | undefined,
  limit: number,
): { ok: true; status: 200; body: { hits: CanvasSearchHit[]; nextCursor: string | null } } | CanvasFailure {
  if (boardId && !account.boards.some((board) => board.id === boardId)) return notFound;
  const sources: HitSource[] = [];
  for (const board of account.boards) {
    if (boardId && board.id !== boardId) continue;
    if (!includesQuery(board.title, query)) continue;
    sources.push({
      updatedAt: board.updatedAt,
      id: board.id,
      hit: { kind: 'board', id: board.id, title: board.title, excerpt: clip(board.title), boardId: board.id, itemId: null },
    });
  }
  for (const content of account.contents) {
    if (!includesQuery(contentSearchText(content), query)) continue;
    const location = contentLocation(account, content.id, boardId);
    if (boardId && !location) continue;
    sources.push({
      updatedAt: content.updatedAt,
      id: content.id,
      hit: {
        kind: 'content',
        id: content.id,
        title: content.title,
        excerpt: contentExcerpt(content, query),
        boardId: location?.boardId ?? null,
        itemId: location?.itemId ?? null,
      },
    });
  }
  for (const relation of account.relations) {
    const text = [relation.label, relation.description].filter((part) => part.length > 0).join('\n');
    if (!includesQuery(text, query)) continue;
    const location = relationLocation(account, relation.fromContentId, relation.toContentId, boardId);
    if (boardId && !location) continue;
    const excerpt = includesQuery(relation.label, query) ? clip(relation.label) : snippet(relation.description, query) ?? clip(relation.label || relation.description);
    sources.push({
      updatedAt: relation.updatedAt,
      id: relation.id,
      hit: {
        kind: 'relation',
        id: relation.id,
        title: relation.label || '关系',
        excerpt,
        boardId: location?.boardId ?? null,
        itemId: null,
      },
    });
  }
  const page = paginate(sources, limit, cursor ?? null, (source) => ({ sort: source.updatedAt, id: source.id }));
  if (!page) return fail(400, 'invalid_body', canvasMessages.cursor);
  return { ok: true, status: 200, body: { hits: page.items.map((source) => source.hit), nextCursor: page.nextCursor } };
}

export function detailMaterials(account: CanvasAccount, ownerKind: 'content' | 'relation', ownerId: string): MaterialSummary[] {
  return account.materials
    .filter((link) => link.ownerKind === ownerKind && link.ownerId === ownerId)
    .sort((left, right) => left.order - right.order)
    .flatMap((link) => {
      const content = account.contents.find((item) => item.id === link.contentId);
      if (!content) return [];
      return [{
        ownerKind: link.ownerKind,
        ownerId: link.ownerId,
        contentId: link.contentId,
        order: link.order,
        content: {
          id: content.id,
          title: content.title,
          summary: content.summary,
          kind: content.kind,
          template: content.template,
          revision: content.revision,
        },
      }];
    });
}

export function usageOf(account: CanvasAccount, contentId: string) {
  if (!account.contents.some((content) => content.id === contentId)) return notFound;
  return { ok: true as const, status: 200, body: contentUsageOf(account, contentId) };
}

export function snapshotOf(account: CanvasAccount, boardId: string) {
  const shot = boardSnapshot(account, boardId);
  if (!shot.ok) return failIssue(shot.issues[0] ?? { code: 'not_found', message: canvasMessages.notFound });
  return { ok: true as const, status: 200, body: shot.snapshot };
}

export async function exportBoard(
  db: Database,
  userId: string,
  boardId: string,
  betweenReads?: () => Promise<void>,
): Promise<{ ok: true; status: 200; body: CanvasBackup } | CanvasFailure> {
  return db.transaction(async (tx) => {
    const state = await loadState(tx, userId, betweenReads);
    if (!state.account.boards.some((board) => board.id === boardId)) return notFound;
    const assetRows = await tx.select().from(canvasAssets).where(eq(canvasAssets.userId, userId));
    const backup = await buildBackup(state.account, assetRows, boardId, nowStamp());
    return { ok: true, status: 200, body: parseResponse(canvasBackupSchema, backup) };
  }, consistentRead);
}

export async function importDocument(
  db: Database,
  userId: string,
  source: 'backup' | 'prototype-v2',
  document: unknown,
  now: string,
): Promise<{ ok: true; status: 201; body: { boardIds: string[]; contentCount: number; relationCount: number; assetCount: number }; created: ImportedIds } | CanvasFailure> {
  const adapted = source === 'prototype-v2' ? adaptPrototypeV2(document, () => newId(), now) : { ok: true as const, backup: document };
  if (!adapted.ok) return failIssue(adapted.issues[0] ?? { code: 'invalid', message: canvasMessages.invalidBody });
  const validated = validateBackup(adapted.backup);
  if (!validated.ok) return failIssue(validated.issues[0] ?? { code: 'invalid', message: canvasMessages.invalidBody });
  const backup = remapBackup(validated.backup, () => newId());
  const checked = validateBackup(backup);
  if (!checked.ok) return failIssue(checked.issues[0] ?? { code: 'invalid', message: canvasMessages.invalidBody });
  const written: string[] = [];
  try {
    const locked = await withUserLock(db, userId, async (tx) => {
      const ids = [
        ...checked.backup.contents.map((content) => content.id),
        ...checked.backup.boards.map((board) => board.id),
        ...checked.backup.items.map((item) => item.id),
        ...checked.backup.relations.map((relation) => relation.id),
        ...checked.backup.assets.map((asset) => asset.id),
      ];
      const assetIds = [...new Set(checked.backup.assets.map((asset) => asset.id))].sort();
      for (const assetId of assetIds) await lockAsset(tx, assetId);
      const owners = await findOwners(tx, ids);
      for (const id of ids) {
        const owner = owners.get(id);
        if (!owner) continue;
        throw new CanvasRollback(owner === userId ? duplicateId : notFound);
      }
      const state = await loadState(tx, userId);
      for (const id of ids) {
        if (state.tombstones.some((item) => item.resourceId === id)) throw new CanvasRollback(fail(409, 'conflict', canvasMessages.duplicateId));
      }
      for (const asset of checked.backup.assets) {
        if (asset.source !== 'embedded') continue;
        const bytes = decodeBase64(asset.dataBase64);
        if (!bytes || bytes.byteLength !== asset.byteSize) throw new CanvasRollback(fail(400, 'invalid_body', canvasMessages.invalidBody));
        await writeOwnedAsset(asset.id, Buffer.from(bytes));
        written.push(asset.id);
      }
      await insertBackup(tx, userId, checked.backup);
      await seedImportedHeads(tx, userId, checked.backup);
      return {
        ok: true as const,
        status: 201 as const,
        body: {
          boardIds: checked.backup.boards.map((board) => board.id),
          contentCount: checked.backup.contents.length,
          relationCount: checked.backup.relations.length,
          assetCount: checked.backup.assets.length,
        },
        created: {
          contents: checked.backup.contents.map((content) => ({ id: content.id, revision: content.revision })),
          boards: checked.backup.boards.map((board) => ({ id: board.id, revision: board.revision })),
          relations: checked.backup.relations.map((relation) => ({ id: relation.id, revision: relation.revision })),
          assetIds: checked.backup.assets.map((asset) => asset.id),
        },
      };
    });
    if (!locked.ok) await releaseFailedAssets(db, written);
    return locked;
  } catch (error) {
    await releaseFailedAssets(db, written);
    throw error;
  }
}

async function seedImportedHeads(tx: CanvasTx, userId: string, backup: CanvasBackup): Promise<void> {
  const heads: ResourceHead[] = [
    ...backup.contents.map((content) => ({ kind: 'content' as const, id: content.id, logicalId: newId(), present: true, revision: content.revision })),
    ...backup.boards.map((board) => ({ kind: 'board' as const, id: board.id, logicalId: newId(), present: true, revision: board.revision })),
    ...backup.relations.map((relation) => ({ kind: 'relation' as const, id: relation.id, logicalId: newId(), present: true, revision: relation.revision })),
  ];
  if (heads.length === 0) return;
  const existing = await loadHeads(tx, userId, heads.map((head) => head.id));
  const wanted = new Set(heads.map((head) => `${head.kind}:${head.id}`));
  if (existing.some((head) => wanted.has(`${head.kind}:${head.id}`))) throw new CanvasRollback(duplicateId);
  await saveHeads(tx, userId, heads);
}

async function insertBackup(tx: CanvasTx, userId: string, backup: CanvasBackup): Promise<void> {
  if (backup.assets.length > 0) {
    await tx.insert(canvasAssets).values(backup.assets.map((asset) => ({
      id: asset.id,
      userId,
      mime: asset.mime,
      byteSize: asset.byteSize,
      storageKey: asset.source === 'embedded' ? `canvas/${asset.id}` : null,
      builtinKey: asset.source === 'builtin' ? asset.builtinKey : null,
      createdAt: parseStamp(backup.exportedAt),
    })));
  }
  if (backup.contents.length > 0) {
    await tx.insert(canvasContents).values(backup.contents.map((content) => contentValues(userId, content)));
  }
  if (backup.boards.length > 0) {
    await tx.insert(canvasBoards).values(backup.boards.map((board) => boardValues(userId, board)));
  }
  if (backup.relations.length > 0) {
    await tx.insert(canvasRelations).values(backup.relations.map((relation) => relationValues(userId, relation)));
  }
  if (backup.items.length > 0) {
    await tx.insert(canvasBoardItems).values(backup.items.map((item) => itemValues(userId, item)));
  }
  if (backup.relationViews.length > 0) {
    await tx.insert(canvasRelationViews).values(backup.relationViews.map((view) => ({
      userId,
      boardId: view.boardId,
      relationId: view.relationId,
      fromItemId: view.fromItemId,
      toItemId: view.toItemId,
      hidden: view.hidden,
      appearance: view.appearance,
    })));
  }
  if (backup.materials.length > 0) {
    await tx.insert(canvasMaterialLinks).values(backup.materials.map((link) => ({
      userId,
      ownerKind: link.ownerKind,
      ownerId: link.ownerId,
      contentId: link.contentId,
      sortOrder: link.order,
    })));
  }
  const refs = new Map<string, { assetId: string; userId: string; contentId: string }>();
  for (const content of backup.contents) {
    for (const assetId of referencedAssetIds(content)) refs.set(`${content.id}:${assetId}`, { assetId, userId, contentId: content.id });
  }
  const refValues = [...refs.values()];
  if (refValues.length > 0) await tx.insert(canvasAssetRefs).values(refValues);
}

async function buildBackup(
  account: CanvasAccount,
  assetRows: { id: string; mime: string; byteSize: number; builtinKey: string | null; createdAt: Date }[],
  rootBoardId: string,
  exportedAt: string,
): Promise<CanvasBackup> {
  const boardIds = new Set<string>();
  const pending = [rootBoardId];
  while (pending.length > 0) {
    const id = pending.pop();
    if (!id || boardIds.has(id)) continue;
    if (!account.boards.some((board) => board.id === id)) throw new Error('export missed a board');
    boardIds.add(id);
    for (const item of account.items) {
      if (item.boardId === id && item.kind === 'board_ref') pending.push(item.targetBoardId);
    }
  }
  const items = account.items.filter((item) => boardIds.has(item.boardId));
  const contentIds = new Set(items.flatMap((item) => (item.kind === 'content' ? [item.contentId] : [])));
  const relations: CanvasAccount['relations'] = [];
  const relationIds = new Set<string>();
  const materials: CanvasAccount['materials'] = [];
  const materialKeys = new Set<string>();
  let grown = true;
  while (grown) {
    grown = false;
    for (const relation of account.relations) {
      if (relationIds.has(relation.id)) continue;
      if (!contentIds.has(relation.fromContentId) || !contentIds.has(relation.toContentId)) continue;
      relationIds.add(relation.id);
      relations.push(relation);
      grown = true;
    }
    for (const link of account.materials) {
      const ownerIncluded = (link.ownerKind === 'content' && contentIds.has(link.ownerId))
        || (link.ownerKind === 'relation' && relationIds.has(link.ownerId));
      if (!ownerIncluded) continue;
      const key = `${link.ownerKind}:${link.ownerId}:${link.contentId}`;
      if (!materialKeys.has(key)) {
        materialKeys.add(key);
        materials.push(link);
      }
      if (!contentIds.has(link.contentId)) {
        contentIds.add(link.contentId);
        grown = true;
      }
    }
  }
  const contents = account.contents.filter((content) => contentIds.has(content.id));
  const relationViews = account.relationViews.filter((view) => boardIds.has(view.boardId) && relationIds.has(view.relationId));
  const needed = new Set(contents.flatMap((content) => referencedAssetIds(content)));
  const assets: CanvasBackup['assets'] = [];
  for (const row of assetRows) {
    if (!needed.has(row.id)) continue;
    if (row.builtinKey === 'inspiration') {
      assets.push({ source: 'builtin', id: row.id, builtinKey: 'inspiration', mime: 'image/svg+xml', byteSize: 0 });
      continue;
    }
    const bytes = await readCanvasAsset(row.id);
    assets.push({
      source: 'embedded',
      id: row.id,
      mime: row.mime as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif',
      byteSize: bytes.byteLength,
      dataBase64: bytes.toString('base64'),
    });
  }
  const backup = {
    format: 'unfold-canvas' as const,
    version: 1 as const,
    exportedAt,
    contents,
    materials,
    boards: account.boards.filter((board) => boardIds.has(board.id)),
    items,
    relations,
    relationViews,
    assets,
  };
  const validated = validateBackup(backup);
  if (!validated.ok) throw new Error(validated.issues.map((issue) => issue.message).join('; '));
  return validated.backup;
}

function summarize(content: Content, placed: boolean): ContentSummary {
  return {
    id: content.id,
    title: content.title,
    summary: content.summary,
    kind: content.kind,
    template: content.template,
    revision: content.revision,
    updatedAt: content.updatedAt,
    placed,
    excerpt: clip(bodyOf(content) || content.summary || content.title),
  };
}

function contentExcerpt(content: Content, query: string): string {
  const attribute = attributeValues(content).find((value) => includesQuery(value, query));
  if (attribute) return clip(attribute);
  return snippet(content.title, query) ?? snippet(content.summary, query) ?? snippet(bodyOf(content), query) ?? clip(content.title);
}

function contentLocation(account: CanvasAccount, contentId: string, boardId: string | undefined): { boardId: string; itemId: string } | null {
  const items = account.items
    .filter((item) => item.kind === 'content' && item.contentId === contentId && (!boardId || item.boardId === boardId))
    .sort((left, right) => left.createdAt === right.createdAt ? left.id.localeCompare(right.id) : left.createdAt < right.createdAt ? -1 : 1);
  const first = items[0];
  if (!first) return null;
  return { boardId: first.boardId, itemId: first.id };
}

function relationLocation(account: CanvasAccount, fromId: string, toId: string, boardId: string | undefined): { boardId: string } | null {
  const boards = account.boards.filter((board) => !boardId || board.id === boardId);
  for (const board of boards) {
    const onBoard = (contentId: string) => account.items.some((item) => item.boardId === board.id && item.kind === 'content' && item.contentId === contentId);
    if (onBoard(fromId) && onBoard(toId)) return { boardId: board.id };
  }
  return null;
}

function placedIds(account: CanvasAccount): Set<string> {
  return new Set(account.items.flatMap((item) => (item.kind === 'content' ? [item.contentId] : [])));
}

function attributeValues(content: Content): string[] {
  switch (content.template) {
    case 'person':
      return present(content.attributes.identity, content.attributes.note);
    case 'event':
      return present(content.attributes.when, content.attributes.where, content.attributes.summary);
    case 'place':
    case 'group':
      return present(content.attributes.note);
    case 'period':
      return present(content.attributes.start, content.attributes.end, content.attributes.note);
    default:
      return [];
  }
}

function present(...values: Array<string | undefined>): string[] {
  return values.filter((value): value is string => value !== undefined && value.length > 0);
}

function bodyOf(content: Content): string {
  if (content.kind === 'text') return content.payload.plain;
  if (content.kind === 'code') return content.payload.source;
  if (content.kind === 'formula') return content.payload.latex;
  return content.payload.caption;
}

function snippet(text: string, query: string): string | null {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return null;
  const index = text.toLocaleLowerCase().indexOf(needle);
  if (index < 0) return null;
  return clip(text.slice(Math.max(0, index - 24)));
}

function clip(text: string): string {
  return text.slice(0, CANVAS_EXCERPT_MAX);
}

export async function readAsset(db: Database, userId: string, assetId: string): Promise<{ mime: string; bytes: Buffer } | null> {
  const rows = await db.select().from(canvasAssets).where(and(eq(canvasAssets.id, assetId), eq(canvasAssets.userId, userId))).limit(1);
  const row = rows[0];
  if (!row) return null;
  if (row.builtinKey === 'inspiration') return { mime: row.mime, bytes: await readInspiration() };
  try {
    return { mime: row.mime, bytes: await readCanvasAsset(assetId) };
  } catch {
    return null;
  }
}

export function assetBody(id: string, mime: string, byteSize: number, createdAt: string) {
  return { asset: { id, mime, byteSize, createdAt } };
}

export async function createAsset(
  db: Database,
  userId: string,
  id: string,
  mime: ImageMime,
  bytes: Buffer,
  now: string,
): Promise<{ ok: true; status: 201; body: { asset: { id: string; mime: ImageMime; byteSize: number; createdAt: string } } } | CanvasFailure> {
  const issue = imageBytesIssue(mime, bytes);
  if (issue) return failIssue(issue);
  const written: string[] = [];
  try {
    const locked = await withUserLock(db, userId, async (tx) => {
      await lockAsset(tx, id);
      const owners = await findOwners(tx, [id]);
      const owner = owners.get(id);
      if (owner && owner !== userId) throw new CanvasRollback(notFound);
      if (owner === userId) throw new CanvasRollback(duplicateId);
      await writeOwnedAsset(id, bytes);
      written.push(id);
      await tx.insert(canvasAssets).values({
        id,
        userId,
        mime,
        byteSize: bytes.byteLength,
        storageKey: `canvas/${id}`,
        builtinKey: null,
        createdAt: parseStamp(now),
      });
      return {
        ok: true as const,
        status: 201 as const,
        body: parseResponse(assetResponseSchema, assetBody(id, mime, bytes.byteLength, now)),
      };
    });
    if (!locked.ok) await releaseFailedAssets(db, written);
    return locked;
  } catch (error) {
    await releaseFailedAssets(db, written);
    throw error;
  }
}

async function writeOwnedAsset(id: string, bytes: Buffer): Promise<void> {
  try {
    await writeCanvasAsset(id, bytes);
  } catch (error) {
    if (error instanceof AssetFileBusy) throw new CanvasRollback(duplicateId);
    throw error;
  }
}

/** 事务已经回滚。只删除仍然没有数据库主人的文件，不能删掉别人刚提交的资产。 */
async function releaseFailedAssets(db: Database, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const owners = await db.transaction(async (tx) => findOwners(tx, ids));
  await removeCanvasAssets(ids.filter((id) => !owners.has(id)));
}

export { stamp };
