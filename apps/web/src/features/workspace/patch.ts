import type { BoardItem, BoardPatch, BoardSnapshot, Content, MaterialSummary, ProjectedRelation } from '@unfold/dto';
import { projectBoardRelations } from '@unfold/canvas-core';
import type { CanvasAccount } from '@unfold/canvas-core';

function byId<T extends { id: string }>(items: readonly T[], incoming: readonly T[]): T[] {
  const next = new Map(items.map((item) => [item.id, item]));
  for (const item of incoming) next.set(item.id, item);
  return [...next.values()];
}

function summaryOf(content: Content, link: MaterialSummary | { ownerKind: MaterialSummary['ownerKind']; ownerId: string; contentId: string; order: number }): MaterialSummary {
  return {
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
  };
}

/** 用核心投影重算连线。同一内容多次引用时每条关系只留一条。 */
export function projectionsOf(snapshot: Pick<BoardSnapshot, 'board' | 'items' | 'contents' | 'relations' | 'relationViews'>): ProjectedRelation[] {
  const account: CanvasAccount = {
    boards: [snapshot.board],
    items: snapshot.items,
    contents: snapshot.contents,
    relations: snapshot.relations,
    relationViews: snapshot.relationViews,
    materials: [],
  };
  return projectBoardRelations(account, snapshot.board.id);
}

export function applyPatch(snapshot: BoardSnapshot, patch: BoardPatch): BoardSnapshot | null {
  if (patch.deleteBoardIds.includes(snapshot.board.id)) return null;
  let board = snapshot.board;
  if (patch.board?.id === board.id) board = patch.board;
  const listed = patch.upsertBoards.find((item) => item.id === board.id);
  if (listed) board = listed;
  const removedItems = new Set(patch.deleteItemIds);
  const items = byId(
    snapshot.items.filter((item) => !removedItems.has(item.id) && item.boardId === board.id),
    patch.upsertItems.filter((item) => item.boardId === board.id),
  );
  const contents = byId(
    snapshot.contents.filter((item) => !patch.deleteContentIds.includes(item.id)),
    patch.upsertContents,
  );
  const relations = byId(
    snapshot.relations.filter((item) => !patch.deleteRelationIds.includes(item.id)),
    patch.upsertRelations,
  );
  const removedViews = new Set(patch.deleteRelationViewIds.map((view) => `${view.boardId}:${view.relationId}`));
  const relationViews = snapshot.relationViews.filter((view) => !removedViews.has(`${view.boardId}:${view.relationId}`));
  for (const view of patch.upsertRelationViews) {
    if (view.boardId !== board.id) continue;
    const index = relationViews.findIndex((item) => item.relationId === view.relationId);
    if (index >= 0) relationViews[index] = view;
    else relationViews.push(view);
  }
  const materials = snapshot.materials.filter(
    (link) =>
      !patch.deleteMaterials.some(
        (gone) => gone.ownerKind === link.ownerKind && gone.ownerId === link.ownerId && gone.contentId === link.contentId,
      ),
  );
  for (const link of patch.upsertMaterials) {
    const index = materials.findIndex(
      (item) => item.ownerKind === link.ownerKind && item.ownerId === link.ownerId && item.contentId === link.contentId,
    );
    const content = contents.find((item) => item.id === link.contentId);
    if (!content) {
      if (index >= 0) materials.splice(index, 1);
      continue;
    }
    const summary = summaryOf(content, link);
    if (index >= 0) materials[index] = summary;
    else materials.push(summary);
  }
  const next = { board, items, contents, relations, relationViews, materials, projections: [] as ProjectedRelation[] };
  next.projections = projectionsOf(next);
  return next;
}

export function replaceItem(items: readonly BoardItem[], item: BoardItem): BoardItem[] {
  return items.map((current) => (current.id === item.id ? item : current));
}
