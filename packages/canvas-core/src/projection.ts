import type { BoardItem, ProjectedRelation } from '@unfold/dto';
import { isItemHidden } from './mindmap.js';
import type { CanvasAccount } from './types.js';

export function projectBoardRelations(account: CanvasAccount, boardId: string): ProjectedRelation[] {
  const items = account.items.filter((item) => item.boardId === boardId);
  const placed = new Set(items.flatMap((item) => (item.kind === 'content' ? [item.contentId] : [])));
  const views = new Map(account.relationViews.filter((view) => view.boardId === boardId).map((view) => [view.relationId, view]));
  const projections: ProjectedRelation[] = [];
  for (const relation of account.relations) {
    if (!placed.has(relation.fromContentId) || !placed.has(relation.toContentId)) continue;
    const view = views.get(relation.id);
    if (view?.hidden) continue;
    const from = chooseEndpoint(items, relation.fromContentId, view?.fromItemId ?? null);
    const to = chooseEndpoint(items, relation.toContentId, view?.toItemId ?? null);
    if (!from || !to) continue;
    projections.push({
      relationId: relation.id,
      fromContentId: relation.fromContentId,
      toContentId: relation.toContentId,
      fromItemId: from.id,
      toItemId: to.id,
      label: relation.label,
      appearance: view?.appearance ?? null,
    });
  }
  return projections;
}

export function chooseEndpoint(items: readonly BoardItem[], contentId: string, explicitId: string | null): BoardItem | null {
  const visible = items
    .filter((item) => item.kind === 'content' && item.contentId === contentId && !isItemHidden(item, items))
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
  if (explicitId) {
    const explicit = items.find((item) => item.id === explicitId && item.kind === 'content' && item.contentId === contentId);
    if (explicit && !isItemHidden(explicit, items)) return explicit;
  }
  return visible[0] ?? null;
}

export function endpointMatches(items: readonly BoardItem[], itemId: string | null, contentId: string): boolean {
  if (itemId === null) return true;
  const item = items.find((candidate) => candidate.id === itemId);
  return item?.kind === 'content' && item.contentId === contentId;
}
