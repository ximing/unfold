import type { Board, BoardItem, BoardRelationView, Content, KnowledgeRelation, MaterialLink, Tombstone } from '@unfold/dto';
import {
  boardItemSchema,
  boardRelationViewSchema,
  boardSchema,
  contentSchema,
  knowledgeRelationSchema,
  materialLinkSchema,
  tombstoneSchema,
} from '@unfold/dto';
import { richAssetIds } from '@unfold/canvas-core';
import type {
  canvasAssets,
  canvasBoardItems,
  canvasBoards,
  canvasContents,
  canvasMaterialLinks,
  canvasRelationViews,
  canvasRelations,
  canvasTombstones,
} from '../db/schema.js';
import { parseStamp, stamp } from './clock.js';

type ContentRow = typeof canvasContents.$inferSelect;
type BoardRow = typeof canvasBoards.$inferSelect;
type ItemRow = typeof canvasBoardItems.$inferSelect;
type RelationRow = typeof canvasRelations.$inferSelect;
type ViewRow = typeof canvasRelationViews.$inferSelect;
type MaterialRow = typeof canvasMaterialLinks.$inferSelect;
type TombstoneRow = typeof canvasTombstones.$inferSelect;
type AssetRow = typeof canvasAssets.$inferSelect;

function parsed<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(`${label} row is invalid`);
  return result.data;
}

export function contentFromRow(row: ContentRow): Content {
  return parsed(contentSchema, {
    id: row.id,
    title: row.title,
    summary: row.summary,
    kind: row.kind,
    payload: row.payload,
    template: row.template,
    attributes: row.attributes,
    revision: row.revision,
    createdAt: stamp(row.createdAt),
    updatedAt: stamp(row.updatedAt),
  }, 'content');
}

export function boardFromRow(row: BoardRow): Board {
  return parsed(boardSchema, {
    id: row.id,
    title: row.title,
    revision: row.revision,
    appearance: row.appearance,
    createdAt: stamp(row.createdAt),
    updatedAt: stamp(row.updatedAt),
  }, 'board');
}

export function itemFromRow(row: ItemRow): BoardItem {
  const shared = {
    id: row.id,
    boardId: row.boardId,
    order: row.sortOrder,
    position: { x: row.x, y: row.y },
    size: { width: row.w, height: row.h },
    collapsed: row.collapsed,
    createdAt: stamp(row.createdAt),
  };
  if (row.kind === 'region') {
    return parsed(boardItemSchema, {
      ...shared,
      kind: 'region',
      layout: row.layout,
      title: row.title,
      regionId: null,
      treeParentItemId: null,
    }, 'item');
  }
  if (row.kind === 'board_ref') {
    return parsed(boardItemSchema, {
      ...shared,
      kind: 'board_ref',
      targetBoardId: row.targetBoardId,
      regionId: row.regionId,
      treeParentItemId: row.treeParentItemId,
      display: 'compact',
      style: null,
    }, 'item');
  }
  return parsed(boardItemSchema, {
    ...shared,
    kind: 'content',
    contentId: row.contentId,
    regionId: row.regionId,
    treeParentItemId: row.treeParentItemId,
    display: row.display,
    style: row.style,
  }, 'item');
}

export function relationFromRow(row: RelationRow): KnowledgeRelation {
  return parsed(knowledgeRelationSchema, {
    id: row.id,
    fromContentId: row.fromContentId,
    toContentId: row.toContentId,
    label: row.label,
    description: row.description,
    revision: row.revision,
    createdAt: stamp(row.createdAt),
    updatedAt: stamp(row.updatedAt),
  }, 'relation');
}

export function viewFromRow(row: ViewRow): BoardRelationView {
  return parsed(boardRelationViewSchema, {
    boardId: row.boardId,
    relationId: row.relationId,
    fromItemId: row.fromItemId,
    toItemId: row.toItemId,
    hidden: row.hidden,
    appearance: row.appearance,
  }, 'relation view');
}

export function materialFromRow(row: MaterialRow): MaterialLink {
  return parsed(materialLinkSchema, {
    ownerKind: row.ownerKind,
    ownerId: row.ownerId,
    contentId: row.contentId,
    order: row.sortOrder,
  }, 'material');
}

export function tombstoneFromRow(row: TombstoneRow): Tombstone {
  return parsed(tombstoneSchema, {
    resourceKind: row.resourceKind,
    resourceId: row.resourceId,
    revision: row.revision,
    historyId: row.historyId,
    open: row.open,
  }, 'tombstone');
}

export function contentValues(userId: string, content: Content) {
  return {
    id: content.id,
    userId,
    kind: content.kind,
    title: content.title,
    summary: content.summary,
    payload: content.payload,
    plain: content.kind === 'text' ? content.payload.plain : '',
    template: content.template,
    attributes: content.attributes,
    revision: content.revision,
    createdAt: parseStamp(content.createdAt),
    updatedAt: parseStamp(content.updatedAt),
    deletedAt: null,
  };
}

export function boardValues(userId: string, board: Board) {
  return {
    id: board.id,
    userId,
    title: board.title,
    revision: board.revision,
    appearance: board.appearance,
    createdAt: parseStamp(board.createdAt),
    updatedAt: parseStamp(board.updatedAt),
    deletedAt: null,
  };
}

export function itemValues(userId: string, item: BoardItem) {
  return {
    id: item.id,
    boardId: item.boardId,
    userId,
    kind: item.kind,
    contentId: item.kind === 'content' ? item.contentId : null,
    targetBoardId: item.kind === 'board_ref' ? item.targetBoardId : null,
    regionId: item.kind === 'region' ? null : item.regionId,
    treeParentItemId: item.kind === 'region' ? null : item.treeParentItemId,
    sortOrder: item.order,
    x: item.position.x,
    y: item.position.y,
    w: item.size.width,
    h: item.size.height,
    display: item.kind === 'region' ? null : item.display,
    style: item.kind === 'content' ? item.style : null,
    layout: item.kind === 'region' ? item.layout : null,
    title: item.kind === 'region' ? item.title : null,
    collapsed: item.collapsed,
    createdAt: parseStamp(item.createdAt),
  };
}

export function relationValues(userId: string, relation: KnowledgeRelation) {
  return {
    id: relation.id,
    userId,
    fromContentId: relation.fromContentId,
    toContentId: relation.toContentId,
    label: relation.label,
    description: relation.description,
    revision: relation.revision,
    createdAt: parseStamp(relation.createdAt),
    updatedAt: parseStamp(relation.updatedAt),
    deletedAt: null,
  };
}

export function referencedAssetIds(content: Content): string[] {
  if (content.kind === 'image') return [content.payload.assetId];
  if (content.kind === 'text') return richAssetIds(content.payload.doc);
  return [];
}

export type { AssetRow };
