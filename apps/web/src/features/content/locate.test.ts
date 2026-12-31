import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CanvasSearchHit } from '@unfold/dto';
import { hitAction, requestLocate } from './locate.js';

const board = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const item = '00000000-0000-4000-8000-000000000003';
const content = '00000000-0000-4000-8000-000000000004';

function hit(patch: Partial<CanvasSearchHit> & Pick<CanvasSearchHit, 'kind' | 'id'>): CanvasSearchHit {
  return { title: '命中', excerpt: '', boardId: null, itemId: null, ...patch };
}

describe('hitAction', () => {
  it('当前画布的正文、公式或代码落到展示', () => {
    expect(hitAction(hit({ kind: 'content', id: content, itemId: item, boardId: board }), board)).toEqual({
      type: 'item',
      itemId: item,
    });
  });

  it('关系在当前画布打开，在别的画布则带着关系过去', () => {
    expect(hitAction(hit({ kind: 'relation', id: content, boardId: board }), board)).toEqual({
      type: 'relation',
      relationId: content,
    });
    expect(hitAction(hit({ kind: 'relation', id: content, boardId: other, itemId: item }), board)).toEqual({
      type: 'board',
      boardId: other,
      itemId: item,
      relationId: content,
    });
  });

  it('没有展示的内容留在未放置', () => {
    expect(hitAction(hit({ kind: 'content', id: content }), board)).toEqual({ type: 'unplaced', contentId: content });
  });

  it('画布命中直接打开那一块', () => {
    expect(hitAction(hit({ kind: 'board', id: other }), board)).toEqual({
      type: 'board',
      boardId: other,
      itemId: null,
      relationId: null,
    });
  });
});

describe('requestLocate', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('再次点击同一项也会带上新的序号', () => {
    const seqs: number[] = [];
    vi.stubGlobal('window', {
      dispatchEvent: (event: Event) => {
        seqs.push((event as CustomEvent<{ seq: number }>).detail.seq);
        return true;
      },
    });
    requestLocate({ itemId: item });
    requestLocate({ itemId: item });
    expect(seqs).toHaveLength(2);
    expect(seqs[1]).toBe((seqs[0] ?? 0) + 1);
  });
});
