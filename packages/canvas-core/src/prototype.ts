import type { BackupAsset, BoardItem, CanvasBackup, Content, KnowledgeRelation, MaterialLink } from '@unfold/dto';
import { canvasMessages, defaultBoardAppearance } from '@unfold/dto';
import { imageBytesIssue, parseDataImage } from './assets.js';
import type { IdAllocator } from './backup.js';
import { stableAllocator, validateBackup } from './backup.js';
import { encodeBase64 } from './json.js';
import { deriveRichPlain } from './plain.js';
import type { CoreIssue } from './types.js';

const DEFAULT_WIDTH = 280;
const DEFAULT_HEIGHT = 200;

/**
 * 原型 v2 文档转正式备份。
 * note/text 变成 RichDoc，code 的语言固定为 text，`/inspiration.svg` 映射内置资产。
 * 同一份内容出现在关系两端时整份拒绝。视野和 tone 不进入正式模型。
 * 缺省宽高沿用原型 size()：280×200。
 */
export function adaptPrototypeV2(
  document: unknown,
  allocate: IdAllocator,
  now: string,
): { ok: true; backup: CanvasBackup } | { ok: false; issues: CoreIssue[] } {
  if (!isRecord(document) || document.version !== 2) return failure(canvasMessages.invalidBody);
  if ('userId' in document) return failure(canvasMessages.invalidBody);
  if (typeof document.title !== 'string' || !Array.isArray(document.contents) || !Array.isArray(document.nodes) || !Array.isArray(document.edges)) {
    return failure(canvasMessages.invalidBody);
  }
  const ids = stableAllocator(allocate);
  const issues: CoreIssue[] = [];
  const assets: BackupAsset[] = [];
  const contents: Content[] = [];
  const contentId = new Map<string, string>();
  for (const raw of document.contents) {
    const built = adaptContent(raw, ids, now, assets);
    if ('issue' in built) issues.push(built.issue);
    else {
      contents.push(built.content);
      contentId.set(built.oldId, built.content.id);
    }
  }
  const nodes = document.nodes.flatMap((node) => (isRecord(node) && typeof node.id === 'string' ? [node] : []));
  if (nodes.length !== document.nodes.length) issues.push({ code: 'invalid', message: canvasMessages.dangling });
  const regions = new Set(nodes.filter((node) => node.type === 'region').map((node) => node.id as string));
  const items: BoardItem[] = [];
  const orders = new Map<string, number>();
  for (const node of nodes) {
    const built = adaptNode(node, ids, now, contentId, regions, orders);
    if ('issue' in built) issues.push(built.issue);
    else items.push(built);
  }
  const relations: KnowledgeRelation[] = [];
  const seenRelations = new Set<string>();
  for (const raw of document.edges) {
    const built = adaptEdge(raw, ids, now, nodes, contentId, seenRelations);
    if ('issue' in built) issues.push(built.issue);
    else relations.push(built);
  }
  const materials: MaterialLink[] = [];
  for (const raw of document.contents) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !Array.isArray(raw.materialIds)) continue;
    const ownerId = contentId.get(raw.id);
    if (!ownerId) continue;
    raw.materialIds.forEach((material, order) => {
      if (typeof material !== 'string' || !contentId.has(material)) {
        issues.push({ code: 'invalid', message: canvasMessages.dangling });
        return;
      }
      const target = contentId.get(material);
      if (!target) return;
      if (target === ownerId) issues.push({ code: 'invalid', message: canvasMessages.materialSelf });
      materials.push({ ownerKind: 'content', ownerId, contentId: target, order });
    });
  }
  if (issues.length) return { ok: false, issues };
  const boardId = ids('board', 'document');
  return validateBackup({
    format: 'unfold-canvas',
    version: 1,
    exportedAt: now,
    contents,
    materials,
    boards: [
      {
        id: boardId,
        title: document.title.trim(),
        revision: 1,
        appearance: defaultBoardAppearance,
        createdAt: now,
        updatedAt: now,
      },
    ],
    items: items.map((item) => ({ ...item, boardId })),
    relations,
    relationViews: [],
    assets,
  });
}

function adaptContent(
  raw: unknown,
  ids: IdAllocator,
  now: string,
  assets: BackupAsset[],
): { oldId: string; content: Content } | { issue: CoreIssue } {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.title !== 'string' || typeof raw.body !== 'string') {
    return { issue: { code: 'invalid', message: canvasMessages.invalidBody } };
  }
  const id = ids('content', raw.id);
  const shared = { id, title: raw.title.trim(), summary: '', template: null, attributes: {}, revision: 1, createdAt: now, updatedAt: now };
  if (raw.kind === 'note' || raw.kind === 'text') {
    const doc = paragraphs(raw.body);
    return { oldId: raw.id, content: { ...shared, kind: 'text', payload: { doc, plain: deriveRichPlain(doc) } } };
  }
  if (raw.kind === 'code') {
    return { oldId: raw.id, content: { ...shared, kind: 'code', payload: { language: 'text', source: raw.body } } };
  }
  if (raw.kind === 'image') {
    if (typeof raw.src !== 'string') return { issue: { code: 'invalid', message: canvasMessages.imageUrl } };
    const asset = assetFor(raw.src, raw.id, ids, assets);
    if ('issue' in asset) return asset;
    return { oldId: raw.id, content: { ...shared, kind: 'image', payload: { assetId: asset.id, caption: raw.body.trim() } } };
  }
  return { issue: { code: 'invalid', message: canvasMessages.invalidBody } };
}

function assetFor(src: string, contentId: string, ids: IdAllocator, assets: BackupAsset[]): { id: string } | { issue: CoreIssue } {
  if (src === '/inspiration.svg') {
    const id = ids('asset', 'inspiration');
    if (!assets.some((asset) => asset.id === id)) {
      assets.push({ source: 'builtin', id, builtinKey: 'inspiration', mime: 'image/svg+xml', byteSize: 0 });
    }
    return { id };
  }
  const parsed = parseDataImage(src);
  if ('code' in parsed) return { issue: parsed };
  const issue = imageBytesIssue(parsed.mime, parsed.bytes);
  if (issue) return { issue };
  const id = ids('asset', `${contentId}:${src.slice(0, 64)}`);
  if (!assets.some((asset) => asset.id === id)) {
    const mime = parsed.mime as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
    assets.push({ source: 'embedded', id, mime, byteSize: parsed.bytes.byteLength, dataBase64: encodeBase64(parsed.bytes) });
  }
  return { id };
}

function adaptNode(
  node: Record<string, unknown>,
  ids: IdAllocator,
  now: string,
  contentId: Map<string, string>,
  regions: Set<string>,
  orders: Map<string, number>,
): BoardItem | { issue: CoreIssue } {
  if (typeof node.id !== 'string') return { issue: { code: 'invalid', message: canvasMessages.dangling } };
  const data = isRecord(node.data) ? node.data : {};
  const position = point(node.position);
  const size = nodeSize(node);
  if (!position || !size) return { issue: { code: 'invalid', message: canvasMessages.invalidBody } };
  const parentId = typeof node.parentId === 'string' ? node.parentId : null;
  if (node.type === 'region') {
    if (parentId) return { issue: { code: 'invalid', message: canvasMessages.nestedRegion } };
    const layout = data.layout === 'mindmap' ? 'mindmap' : data.layout === 'free' || data.layout === undefined ? 'free' : null;
    if (!layout || typeof data.title !== 'string') return { issue: { code: 'invalid', message: canvasMessages.invalidBody } };
    return {
      id: ids('item', node.id),
      boardId: ids('board', 'document'),
      createdAt: now,
      kind: 'region',
      layout,
      title: data.title.trim(),
      regionId: null,
      treeParentItemId: null,
      order: 0,
      position,
      size,
      collapsed: data.collapsed === true,
    };
  }
  if (node.type !== 'content') return { issue: { code: 'invalid', message: canvasMessages.invalidBody } };
  if (typeof data.contentId !== 'string' || !contentId.has(data.contentId)) {
    return { issue: { code: 'invalid', message: canvasMessages.dangling } };
  }
  if (parentId && !regions.has(parentId)) return { issue: { code: 'invalid', message: canvasMessages.dangling } };
  const treeParent = data.treeParentId === null || data.treeParentId === undefined ? null : data.treeParentId;
  if (treeParent !== null && typeof treeParent !== 'string') return { issue: { code: 'invalid', message: canvasMessages.dangling } };
  if (!parentId && treeParent) return { issue: { code: 'invalid', message: canvasMessages.crossBoard } };
  const display = data.view === undefined ? 'full' : data.view;
  if (display !== 'compact' && display !== 'summary' && display !== 'full') {
    return { issue: { code: 'invalid', message: canvasMessages.invalidBody } };
  }
  const orderKey = `${parentId ?? ''}:${treeParent ?? ''}`;
  const order = orders.get(orderKey) ?? 0;
  orders.set(orderKey, order + 1);
  return {
    id: ids('item', node.id),
    boardId: ids('board', 'document'),
    createdAt: now,
    kind: 'content',
    contentId: contentId.get(data.contentId) ?? '',
    regionId: parentId ? ids('item', parentId) : null,
    treeParentItemId: treeParent ? ids('item', treeParent) : null,
    order,
    position,
    size,
    display,
    style: null,
    collapsed: data.collapsed === true,
  };
}

function adaptEdge(
  raw: unknown,
  ids: IdAllocator,
  now: string,
  nodes: Record<string, unknown>[],
  contentId: Map<string, string>,
  seen: Set<string>,
): KnowledgeRelation | { issue: CoreIssue } {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.source !== 'string' || typeof raw.target !== 'string') {
    return { issue: { code: 'invalid', message: canvasMessages.invalidBody } };
  }
  if (isRecord(raw.data) && raw.data.kind !== undefined && raw.data.kind !== 'relation') {
    return { issue: { code: 'invalid', message: canvasMessages.invalidBody } };
  }
  const from = contentOfNode(nodes, raw.source, contentId);
  const to = contentOfNode(nodes, raw.target, contentId);
  if (!from || !to) return { issue: { code: 'invalid', message: canvasMessages.dangling } };
  if (from === to) return { issue: { code: 'invalid', message: canvasMessages.prototypeSelf } };
  const label = typeof raw.label === 'string' ? raw.label.trim() : '';
  const key = `${from}\n${to}\n${label}`;
  if (seen.has(key)) return { issue: { code: 'conflict', message: canvasMessages.duplicateRelation } };
  seen.add(key);
  return { id: ids('relation', raw.id), fromContentId: from, toContentId: to, label, description: '', revision: 1, createdAt: now, updatedAt: now };
}

function contentOfNode(nodes: Record<string, unknown>[], nodeId: string, contentId: Map<string, string>): string | null {
  const node = nodes.find((item) => item.id === nodeId);
  if (!node || !isRecord(node.data) || typeof node.data.contentId !== 'string') return null;
  return contentId.get(node.data.contentId) ?? null;
}

function paragraphs(body: string) {
  return {
    type: 'doc' as const,
    content: body.split('\n').map((line) => ({
      type: 'paragraph' as const,
      content: line ? [{ type: 'text' as const, text: line }] : [],
    })),
  };
}

function point(value: unknown): { x: number; y: number } | null {
  if (!isRecord(value) || typeof value.x !== 'number' || typeof value.y !== 'number') return null;
  if (!Number.isFinite(value.x) || !Number.isFinite(value.y)) return null;
  return { x: value.x, y: value.y };
}

function nodeSize(node: Record<string, unknown>): { width: number; height: number } | null {
  const style = isRecord(node.style) ? node.style : {};
  const width = numberOf(style.width) ?? numberOf(node.width) ?? DEFAULT_WIDTH;
  const height = numberOf(style.height) ?? numberOf(node.height) ?? DEFAULT_HEIGHT;
  if (width < 80 || height < 40 || width > 100_000 || height > 200_000) return null;
  return { width, height };
}

function numberOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function failure(message: string): { ok: false; issues: CoreIssue[] } {
  return { ok: false, issues: [{ code: 'invalid', message }] };
}
