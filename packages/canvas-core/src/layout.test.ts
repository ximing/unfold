import { describe, expect, it } from 'vitest';
import type { ContentItem, RegionItem } from '@unfold/dto';
import { absolutePosition, decodeCursor, layoutMindmap, paginate, relativePosition } from './index.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-11-24T00:00:00.000Z';

function region(): RegionItem {
  return {
    id: id(9),
    boardId: id(1),
    kind: 'region',
    layout: 'mindmap',
    title: '脑图',
    regionId: null,
    treeParentItemId: null,
    order: 0,
    position: { x: 0, y: 0 },
    size: { width: 80, height: 40 },
    collapsed: false,
    createdAt: at,
  };
}

function member(n: number, width: number, height: number, parent: string | null, order = 0): ContentItem {
  return {
    id: id(n),
    boardId: id(1),
    kind: 'content',
    contentId: id(n),
    regionId: id(9),
    treeParentItemId: parent,
    order,
    position: { x: 0, y: 0 },
    size: { width, height },
    display: 'full',
    style: null,
    collapsed: false,
    createdAt: at,
  };
}

describe('mindmap layout', () => {
  it('places one child to the right of a single root', () => {
    const laid = layoutMindmap(region(), [member(2, 100, 40, null), member(3, 80, 40, id(2))]);
    const root = laid?.members.find((item) => item.id === id(2));
    const child = laid?.members.find((item) => item.id === id(3));
    expect(root?.position).toEqual({ x: 30, y: 82 });
    expect(child?.position.x).toBe(194);
    expect(child?.position.y).toBe(82);
    expect(laid?.region.size).toEqual({ width: 360, height: 160 });
  });

  it('stacks two children and centers the root', () => {
    const laid = layoutMindmap(region(), [member(2, 100, 40, null), member(3, 80, 50, id(2), 0), member(4, 90, 40, id(2), 1)]);
    expect(laid?.members.find((item) => item.id === id(2))?.position.y).toBe(120);
    expect(laid?.members.find((item) => item.id === id(3))?.position.y).toBe(82);
    expect(laid?.members.find((item) => item.id === id(4))?.position.y).toBe(158);
    expect(laid?.region.size).toEqual({ width: 360, height: 236 });
  });
});

describe('coordinates and pages', () => {
  it('converts region coordinates both ways', () => {
    const frame = { ...region(), position: { x: 100, y: 50 } };
    const item = { ...member(3, 80, 40, null), position: { x: 10, y: 20 } };
    expect(absolutePosition(item, [frame, item])).toEqual({ x: 110, y: 70 });
    expect(relativePosition({ x: 110, y: 70 }, frame.position)).toEqual({ x: 10, y: 20 });
  });

  it('pages by sort then id descending', () => {
    const rows = [
      { sort: '1', id: 'b' },
      { sort: '2', id: 'a' },
      { sort: '2', id: 'c' },
    ];
    const first = paginate(rows, 2, null, (item) => item);
    expect(first?.items.map((item) => item.id)).toEqual(['c', 'a']);
    const second = paginate(rows, 2, first?.nextCursor ?? null, (item) => item);
    expect(second?.items.map((item) => item.id)).toEqual(['b']);
    expect(second?.nextCursor).toBeNull();
    expect(decodeCursor('not-a-cursor')).toBeNull();
  });
});
