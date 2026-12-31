import type { BoardPatch, BoardSnapshot, MaterialSummary } from '@unfold/dto';
import { CANVAS_RELATION_PROJECTION_MAX, canvasMessages } from '@unfold/dto';
import { canonicalJson } from './json.js';
import { projectBoardRelations } from './projection.js';
import type { CanvasAccount, CoreIssue } from './types.js';

export function boardSnapshot(account: CanvasAccount, boardId: string): { ok: true; snapshot: BoardSnapshot } | { ok: false; issues: CoreIssue[] } {
  const board = account.boards.find((item) => item.id === boardId);
  if (!board) return { ok: false, issues: [{ code: 'not_found', message: canvasMessages.notFound }] };
  const items = account.items.filter((item) => item.boardId === boardId);
  const contentIds = new Set(items.flatMap((item) => (item.kind === 'content' ? [item.contentId] : [])));
  const relations = account.relations.filter((relation) => contentIds.has(relation.fromContentId) && contentIds.has(relation.toContentId));
  if (relations.length > CANVAS_RELATION_PROJECTION_MAX) {
    return { ok: false, issues: [{ code: 'payload_too_large', message: canvasMessages.relationCap }] };
  }
  const relationIds = new Set(relations.map((relation) => relation.id));
  const contents = account.contents.filter((content) => contentIds.has(content.id)).sort((left, right) => left.id.localeCompare(right.id));
  const materials = [...materialSummaries(account, contentIds, relationIds)];
  return {
    ok: true,
    snapshot: {
      board,
      items,
      contents,
      relations,
      relationViews: account.relationViews.filter((view) => view.boardId === boardId && relationIds.has(view.relationId)),
      materials,
      projections: projectBoardRelations(account, boardId),
    },
  };
}

export function accountPatch(before: CanvasAccount, after: CanvasAccount): BoardPatch {
  const previousViews = new Map(before.relationViews.map((view) => [`${view.boardId}:${view.relationId}`, view]));
  const nextViewKeys = new Set(after.relationViews.map((view) => `${view.boardId}:${view.relationId}`));
  return {
    ...diffBoards(before, after),
    ...diffById(before.items, after.items, 'upsertItems', 'deleteItemIds'),
    ...diffById(before.contents, after.contents, 'upsertContents', 'deleteContentIds'),
    ...diffById(before.relations, after.relations, 'upsertRelations', 'deleteRelationIds'),
    upsertRelationViews: after.relationViews.filter((view) => canonicalJson(previousViews.get(`${view.boardId}:${view.relationId}`)) !== canonicalJson(view)),
    deleteRelationViewIds: before.relationViews
      .filter((view) => !nextViewKeys.has(`${view.boardId}:${view.relationId}`))
      .map((view) => ({ boardId: view.boardId, relationId: view.relationId })),
    ...diffMaterials(before, after),
  };
}

export function diffPatch(before: CanvasAccount, after: CanvasAccount, boardId: string): BoardPatch {
  const beforeBoard = before.boards.find((board) => board.id === boardId);
  const afterBoard = after.boards.find((board) => board.id === boardId);
  return {
    board: afterBoard && canonicalJson(beforeBoard) !== canonicalJson(afterBoard) ? afterBoard : undefined,
    upsertBoards: [],
    deleteBoardIds: [],
    ...diffById(
      before.items.filter((item) => item.boardId === boardId),
      after.items.filter((item) => item.boardId === boardId),
      'upsertItems',
      'deleteItemIds',
    ),
    ...diffById(before.contents, after.contents, 'upsertContents', 'deleteContentIds'),
    ...diffById(before.relations, after.relations, 'upsertRelations', 'deleteRelationIds'),
    ...diffViews(before, after, boardId),
    ...diffMaterials(before, after),
  };
}

function materialSummaries(account: CanvasAccount, contentIds: Set<string>, relationIds: Set<string>): MaterialSummary[] {
  return account.materials
    .filter((link) => (link.ownerKind === 'content' && contentIds.has(link.ownerId)) || (link.ownerKind === 'relation' && relationIds.has(link.ownerId)))
    .flatMap((link) => {
      const content = account.contents.find((item) => item.id === link.contentId);
      if (!content) return [];
      return [
        {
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
        },
      ];
    });
}

function diffBoards(before: CanvasAccount, after: CanvasAccount) {
  const beforeById = new Map(before.boards.map((board) => [board.id, board]));
  const afterIds = new Set(after.boards.map((board) => board.id));
  return {
    upsertBoards: after.boards.filter((board) => canonicalJson(beforeById.get(board.id)) !== canonicalJson(board)),
    deleteBoardIds: before.boards.filter((board) => !afterIds.has(board.id)).map((board) => board.id),
  };
}

function diffById<T extends { id: string }, U extends string, D extends string>(
  before: readonly T[],
  after: readonly T[],
  upsertKey: U,
  deleteKey: D,
): Record<U, T[]> & Record<D, string[]> {
  const beforeById = new Map(before.map((item) => [item.id, item]));
  const afterIds = new Set(after.map((item) => item.id));
  return {
    [upsertKey]: after.filter((item) => canonicalJson(beforeById.get(item.id)) !== canonicalJson(item)),
    [deleteKey]: before.filter((item) => !afterIds.has(item.id)).map((item) => item.id),
  } as Record<U, T[]> & Record<D, string[]>;
}

function diffViews(before: CanvasAccount, after: CanvasAccount, boardId: string) {
  const previous = before.relationViews.filter((view) => view.boardId === boardId);
  const next = after.relationViews.filter((view) => view.boardId === boardId);
  const previousById = new Map(previous.map((view) => [view.relationId, view]));
  const nextIds = new Set(next.map((view) => view.relationId));
  return {
    upsertRelationViews: next.filter((view) => canonicalJson(previousById.get(view.relationId)) !== canonicalJson(view)),
    deleteRelationViewIds: previous
      .filter((view) => !nextIds.has(view.relationId))
      .map((view) => ({ boardId: view.boardId, relationId: view.relationId })),
  };
}

function diffMaterials(before: CanvasAccount, after: CanvasAccount) {
  const key = (link: CanvasAccount['materials'][number]) => `${link.ownerKind}:${link.ownerId}:${link.contentId}`;
  const previous = new Map(before.materials.map((link) => [key(link), link]));
  const nextKeys = new Set(after.materials.map(key));
  return {
    upsertMaterials: after.materials.filter((link) => canonicalJson(previous.get(key(link))) !== canonicalJson(link)),
    deleteMaterials: before.materials
      .filter((link) => !nextKeys.has(key(link)))
      .map((link) => ({ ownerKind: link.ownerKind, ownerId: link.ownerId, contentId: link.contentId })),
  };
}
