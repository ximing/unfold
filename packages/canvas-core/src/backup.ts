import type { BoardItem, CanvasBackup, Content, MaterialLink } from '@unfold/dto';
import { CANVAS_BACKUP_MAX_BYTES, canvasBackupSchema, canvasMessages } from '@unfold/dto';
import { imageBytesIssue } from './assets.js';
import { decodeBase64 } from './json.js';
import { inspectContentMaterials } from './materials.js';
import { richAssetIds } from './plain.js';
import type { CanvasAccount, CoreIssue } from './types.js';
import { validateBoard } from './validate.js';

export type IdKind = 'content' | 'board' | 'item' | 'relation' | 'asset';
export type IdAllocator = (kind: IdKind, oldId: string) => string;

export function backupFileIssue(byteLength: number): CoreIssue | null {
  if (byteLength > CANVAS_BACKUP_MAX_BYTES) return { code: 'payload_too_large', message: canvasMessages.backupTooBig };
  return null;
}

/** 先整份校验，再交给服务端做文件写入。这里不读磁盘。 */
export function validateBackup(input: unknown): { ok: true; backup: CanvasBackup } | { ok: false; issues: CoreIssue[] } {
  const parsed = canvasBackupSchema.safeParse(input);
  if (!parsed.success) return failure(canvasMessages.invalidBody);
  const backup = parsed.data;
  const issues = referenceIssues(backup);
  if (issues.length) return { ok: false, issues };
  return { ok: true, backup };
}

/** 重新分配内容、画布、展示、关系、资产的 id。调用方提供新 id，核心不访问随机源。 */
export function remapBackup(backup: CanvasBackup, allocate: IdAllocator): CanvasBackup {
  const ids = stableAllocator(allocate);
  const asset = (id: string) => ids('asset', id);
  const content = (id: string) => ids('content', id);
  const board = (id: string) => ids('board', id);
  const item = (id: string) => ids('item', id);
  const relation = (id: string) => ids('relation', id);
  return {
    ...backup,
    contents: backup.contents.map((entry) => ({
      ...entry,
      id: content(entry.id),
      payload: remapPayload(entry, asset),
    }) as Content),
    materials: backup.materials.map((link) => ({
      ...link,
      ownerId: link.ownerKind === 'content' ? content(link.ownerId) : relation(link.ownerId),
      contentId: content(link.contentId),
    })),
    boards: backup.boards.map((entry) => ({ ...entry, id: board(entry.id) })),
    items: backup.items.map((entry) => remapItem(entry, { board, item, content })),
    relations: backup.relations.map((entry) => ({
      ...entry,
      id: relation(entry.id),
      fromContentId: content(entry.fromContentId),
      toContentId: content(entry.toContentId),
    })),
    relationViews: backup.relationViews.map((view) => ({
      ...view,
      boardId: board(view.boardId),
      relationId: relation(view.relationId),
      fromItemId: view.fromItemId === null ? null : item(view.fromItemId),
      toItemId: view.toItemId === null ? null : item(view.toItemId),
    })),
    assets: backup.assets.map((entry) => ({ ...entry, id: asset(entry.id) })),
  };
}

export function stableAllocator(allocate: IdAllocator): IdAllocator {
  const seen = new Map<string, string>();
  return (kind, oldId) => {
    const key = `${kind}\n${oldId}`;
    const hit = seen.get(key);
    if (hit) return hit;
    const next = allocate(kind, oldId);
    seen.set(key, next);
    return next;
  };
}

function referenceIssues(backup: CanvasBackup): CoreIssue[] {
  const issues: CoreIssue[] = [];
  issues.push(...uniqueIssues([
    ...backup.contents.map((item) => item.id),
    ...backup.boards.map((item) => item.id),
    ...backup.items.map((item) => item.id),
    ...backup.relations.map((item) => item.id),
    ...backup.assets.map((item) => item.id),
  ]));
  const assetIds = new Set(backup.assets.map((asset) => asset.id));
  for (const asset of backup.assets) {
    if (asset.source !== 'embedded') continue;
    const bytes = decodeBase64(asset.dataBase64);
    if (!bytes || bytes.byteLength !== asset.byteSize) {
      issues.push({ code: 'invalid', message: canvasMessages.invalidBody });
      continue;
    }
    const magic = imageBytesIssue(asset.mime, bytes);
    if (magic) issues.push(magic);
  }
  const contentIds = new Set(backup.contents.map((content) => content.id));
  const relationIds = new Set(backup.relations.map((relation) => relation.id));
  for (const content of backup.contents) {
    const referenced = content.kind === 'image' ? [content.payload.assetId] : content.kind === 'text' ? richAssetIds(content.payload.doc) : [];
    if (referenced.some((id) => !assetIds.has(id))) issues.push({ code: 'invalid', message: canvasMessages.dangling });
  }
  for (const link of backup.materials) {
    if (!contentIds.has(link.contentId)) issues.push({ code: 'invalid', message: canvasMessages.dangling });
    if (link.ownerKind === 'content' && !contentIds.has(link.ownerId)) issues.push({ code: 'invalid', message: canvasMessages.dangling });
    if (link.ownerKind === 'relation' && !relationIds.has(link.ownerId)) issues.push({ code: 'invalid', message: canvasMessages.dangling });
  }
  const account = accountFrom(backup);
  for (const board of backup.boards) issues.push(...validateBoard(account, board.id));
  for (const view of backup.relationViews) {
    if (!backup.boards.some((board) => board.id === view.boardId) || !relationIds.has(view.relationId)) {
      issues.push({ code: 'invalid', message: canvasMessages.dangling });
    }
  }
  const edges = backup.materials.filter((link) => link.ownerKind === 'content').map((link) => ({ ownerId: link.ownerId, contentId: link.contentId }));
  const owners = new Set(edges.map((edge) => edge.ownerId));
  for (const ownerId of owners) {
    const materialIds = edges.filter((edge) => edge.ownerId === ownerId).sort((left, right) => materialOrder(backup.materials, ownerId, left.contentId) - materialOrder(backup.materials, ownerId, right.contentId)).map((edge) => edge.contentId);
    const checked = inspectContentMaterials(edges, ownerId, materialIds);
    if (!checked.ok) issues.push(checked.issue);
  }
  return issues;
}

function materialOrder(links: MaterialLink[], ownerId: string, contentId: string): number {
  return links.find((link) => link.ownerKind === 'content' && link.ownerId === ownerId && link.contentId === contentId)?.order ?? 0;
}

function accountFrom(backup: CanvasBackup): CanvasAccount {
  return {
    contents: backup.contents,
    boards: backup.boards,
    items: backup.items,
    relations: backup.relations,
    relationViews: backup.relationViews,
    materials: backup.materials,
  };
}

function uniqueIssues(ids: string[]): CoreIssue[] {
  return new Set(ids).size === ids.length ? [] : [{ code: 'conflict', message: canvasMessages.duplicateId }];
}

function remapPayload(content: CanvasBackup['contents'][number], asset: (id: string) => string): CanvasBackup['contents'][number]['payload'] {
  if (content.kind === 'image') return { ...content.payload, assetId: asset(content.payload.assetId) };
  if (content.kind !== 'text') return content.payload;
  return { ...content.payload, doc: remapDoc(content.payload.doc, asset) };
}

function remapDoc(doc: CanvasBackup['contents'][number] extends infer C ? C extends { payload: { doc: infer D } } ? D : never : never, asset: (id: string) => string) {
  const walk = (node: { type?: string; attrs?: { src?: string }; content?: unknown[] }): void => {
    if (node.type === 'image' && node.attrs && typeof node.attrs.src === 'string') node.attrs.src = asset(node.attrs.src);
    for (const child of node.content ?? []) {
      if (child && typeof child === 'object') walk(child as { type?: string; attrs?: { src?: string }; content?: unknown[] });
    }
  };
  const copy = JSON.parse(JSON.stringify(doc)) as { type?: string; attrs?: { src?: string }; content?: unknown[] };
  walk(copy);
  return copy as typeof doc;
}

function remapItem(
  entry: BoardItem,
  ids: { board: (id: string) => string; item: (id: string) => string; content: (id: string) => string },
): BoardItem {
  if (entry.kind === 'content') {
    return { ...entry, id: ids.item(entry.id), boardId: ids.board(entry.boardId), regionId: mapNullable(entry.regionId, ids.item), treeParentItemId: mapNullable(entry.treeParentItemId, ids.item), contentId: ids.content(entry.contentId) };
  }
  if (entry.kind === 'board_ref') {
    return { ...entry, id: ids.item(entry.id), boardId: ids.board(entry.boardId), regionId: mapNullable(entry.regionId, ids.item), treeParentItemId: mapNullable(entry.treeParentItemId, ids.item), targetBoardId: ids.board(entry.targetBoardId) };
  }
  return { ...entry, id: ids.item(entry.id), boardId: ids.board(entry.boardId) };
}

function mapNullable(id: string | null, map: (value: string) => string): string | null {
  return id === null ? null : map(id);
}

function failure(message: string): { ok: false; issues: CoreIssue[] } {
  return { ok: false, issues: [{ code: 'invalid', message }] };
}
