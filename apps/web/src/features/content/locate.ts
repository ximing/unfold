import type { CanvasSearchHit } from '@unfold/dto';

export type HitAction =
  | { type: 'item'; itemId: string }
  | { type: 'relation'; relationId: string }
  | { type: 'board'; boardId: string; itemId: string | null; relationId: string | null }
  | { type: 'unplaced'; contentId: string };

let locateSeq = 0;

export function requestLocate(detail: { itemId?: string; relationId?: string; boardId?: string }): void {
  locateSeq += 1;
  window.dispatchEvent(new CustomEvent('unfold-locate', { detail: { ...detail, seq: locateSeq } }));
}

/** 搜索命中落到展示、关系、另一块画布，或还没放置的内容。 */
export function hitAction(hit: CanvasSearchHit, boardId: string): HitAction {
  if (hit.kind === 'board') return { type: 'board', boardId: hit.id, itemId: null, relationId: null };
  if (hit.kind === 'relation') {
    if (hit.boardId && hit.boardId !== boardId) {
      return { type: 'board', boardId: hit.boardId, itemId: hit.itemId, relationId: hit.id };
    }
    return { type: 'relation', relationId: hit.id };
  }
  if (hit.itemId && (!hit.boardId || hit.boardId === boardId)) return { type: 'item', itemId: hit.itemId };
  if (hit.itemId && hit.boardId) return { type: 'board', boardId: hit.boardId, itemId: hit.itemId, relationId: null };
  return { type: 'unplaced', contentId: hit.id };
}
