import {
  boardCommandResultSchema,
  boardSchema,
  boardSnapshotSchema,
  contentDetailResponseSchema,
  contentResponseSchema,
  contentSchema,
  historyApplyResponseSchema,
  historyRecordSchema,
  knowledgeRelationSchema,
  type Board,
  type BoardItem,
  type BoardSnapshot,
  type Content,
  type HistoryRecord,
  type Tombstone,
} from '@unfold/dto';

export const TIME = '2026-11-24T00:00:00.000Z';

export function uuid(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

export function textContent(id: string, title: string, revision = 1): Content {
  return contentSchema.parse({
    id,
    title,
    summary: '',
    kind: 'text',
    payload: { doc: { type: 'doc', content: [{ type: 'paragraph' }] }, plain: '' },
    template: null,
    attributes: {},
    revision,
    createdAt: TIME,
    updatedAt: TIME,
  });
}

export function boardRecord(id: string, title = '画布', revision = 1): Board {
  return boardSchema.parse({
    id,
    title,
    revision,
    appearance: { background: 'warm' },
    createdAt: TIME,
    updatedAt: TIME,
  });
}

export function contentItem(input: {
  id: string;
  boardId: string;
  contentId: string;
  x?: number;
  y?: number;
  display?: 'compact' | 'summary' | 'full';
  style?: 'card' | 'sticky' | 'free_text' | null;
  regionId?: string | null;
  treeParentItemId?: string | null;
  collapsed?: boolean;
  createdAt?: string;
}): BoardItem {
  return {
    id: input.id,
    boardId: input.boardId,
    kind: 'content',
    contentId: input.contentId,
    regionId: input.regionId ?? null,
    treeParentItemId: input.treeParentItemId ?? null,
    order: 0,
    position: { x: input.x ?? 40, y: input.y ?? 40 },
    size: { width: 240, height: 140 },
    display: input.display ?? 'summary',
    style: input.style === undefined ? 'card' : input.style,
    collapsed: input.collapsed ?? false,
    createdAt: input.createdAt ?? TIME,
  };
}

export function regionItem(input: {
  id: string;
  boardId: string;
  title?: string;
  collapsed?: boolean;
  layout?: 'free' | 'mindmap';
}): BoardItem {
  return {
    id: input.id,
    boardId: input.boardId,
    kind: 'region',
    layout: input.layout ?? 'mindmap',
    title: input.title ?? '脑图',
    regionId: null,
    treeParentItemId: null,
    order: 0,
    position: { x: 20, y: 20 },
    size: { width: 480, height: 280 },
    collapsed: input.collapsed ?? false,
    createdAt: TIME,
  };
}

export function relation(id: string, fromContentId: string, toContentId: string) {
  return knowledgeRelationSchema.parse({
    id,
    fromContentId,
    toContentId,
    label: '相关',
    description: '',
    revision: 1,
    createdAt: TIME,
    updatedAt: TIME,
  });
}

export function emptyPatch() {
  return {
    upsertBoards: [],
    deleteBoardIds: [],
    upsertItems: [],
    deleteItemIds: [],
    upsertContents: [],
    deleteContentIds: [],
    upsertRelations: [],
    deleteRelationIds: [],
    upsertRelationViews: [],
    deleteRelationViewIds: [],
    upsertMaterials: [],
    deleteMaterials: [],
  };
}

export function snapshot(input: {
  board: Board;
  items: BoardItem[];
  contents: Content[];
  relations?: ReturnType<typeof relation>[];
}): BoardSnapshot {
  return boardSnapshotSchema.parse({
    board: input.board,
    items: input.items,
    contents: input.contents,
    relations: input.relations ?? [],
    relationViews: [],
    materials: [],
    projections: [],
  });
}

export function historyRecord(id: string, boardId: string): HistoryRecord {
  return historyRecordSchema.parse({
    id,
    at: TIME,
    label: '移动',
    forward: {
      type: 'move_resize',
      items: [{ id: uuid(9), position: { x: 10, y: 20 }, size: { width: 80, height: 40 } }],
    },
    inverse: {
      type: 'move_resize',
      items: [{ id: uuid(9), position: { x: 0, y: 0 }, size: { width: 80, height: 40 } }],
    },
    resources: [{ kind: 'board', id: boardId, before: 1, after: 2 }],
    patch: emptyPatch(),
  });
}

export function commandResult(input: {
  snapshot: BoardSnapshot;
  mutationId: string;
  historyId: string;
  tombstone?: Tombstone | null;
  replayed?: boolean;
}) {
  return boardCommandResultSchema.parse({
    boardId: input.snapshot.board.id,
    revision: input.snapshot.board.revision,
    mutationId: input.mutationId,
    replayed: input.replayed ?? false,
    patch: emptyPatch(),
    snapshot: input.snapshot,
    history: historyRecord(input.historyId, input.snapshot.board.id),
    tombstone: input.tombstone ?? null,
  });
}

export function contentSaved(content: Content, boardId: string, historyId = uuid(70)) {
  return contentResponseSchema.parse({
    content,
    history: historyRecord(historyId, boardId),
    tombstone: null,
    affectedBoardIds: [boardId],
  });
}

export function contentDetail(content: Content) {
  return contentDetailResponseSchema.parse({ content, materials: [] });
}

export function historyApplied(boardId: string, historyId: string, tombstone: Tombstone | null = null) {
  return historyApplyResponseSchema.parse({
    history: historyRecord(historyId, boardId),
    tombstone,
    affectedBoardIds: [boardId],
  });
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function readBody(init?: RequestInit): Record<string, unknown> {
  if (typeof init?.body !== 'string') return {};
  return JSON.parse(init.body) as Record<string, unknown>;
}
