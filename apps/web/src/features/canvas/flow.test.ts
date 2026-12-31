import { describe, expect, it } from 'vitest';
import { projectionsOf } from '../workspace/patch.js';
import {
  boardRecord,
  contentItem,
  regionItem,
  relation,
  snapshot,
  textContent,
  uuid,
} from '../workspace/test-fixture.js';
import { buildFlow, keptSelection, mergeFlowNodes, mindmapDropTarget, type CanvasNode } from './flow.js';

describe('buildFlow', () => {
  it('折叠的脑图子节点不进画布，节点数据只有展示 id', () => {
    const boardId = uuid(1);
    const regionId = uuid(2);
    const hiddenId = uuid(3);
    const visibleId = uuid(4);
    const items = [
      regionItem({ id: regionId, boardId, collapsed: true }),
      contentItem({
        id: hiddenId,
        boardId,
        contentId: uuid(5),
        regionId,
        treeParentItemId: regionId,
      }),
      contentItem({ id: visibleId, boardId, contentId: uuid(6), x: 200 }),
    ];
    const flow = buildFlow(items, []);
    expect(flow.nodes.map((node) => node.id)).not.toContain(hiddenId);
    expect(flow.nodes.map((node) => node.id)).toContain(visibleId);
    expect(flow.nodes.every((node) => Object.keys(node.data).join() === 'itemId')).toBe(true);
    expect(flow.edges.some((edge) => edge.target === hiddenId)).toBe(false);
  });

  it('同一内容放两次也只投影一条关系', () => {
    const boardId = uuid(1);
    const contentA = uuid(2);
    const contentB = uuid(3);
    const first = contentItem({ id: uuid(4), boardId, contentId: contentA, createdAt: '2026-11-24T00:00:00.000Z' });
    const second = contentItem({ id: uuid(5), boardId, contentId: contentA, x: 300, createdAt: '2026-11-24T00:00:01.000Z' });
    const other = contentItem({ id: uuid(6), boardId, contentId: contentB, x: 520 });
    const picture = snapshot({
      board: boardRecord(boardId),
      items: [first, second, other],
      contents: [textContent(contentA, '甲'), textContent(contentB, '乙')],
      relations: [relation(uuid(7), contentA, contentB)],
    });
    const projected = projectionsOf(picture);
    expect(projected).toHaveLength(1);
    const flow = buildFlow(picture.items, projected);
    expect(flow.edges.filter((edge) => edge.type === 'relation')).toHaveLength(1);
    expect(flow.nodes).toHaveLength(3);
    expect(flow.edges[0]?.data).toMatchObject({ relationId: uuid(7) });
  });
});

describe('mindmapDropTarget', () => {
  const boardId = uuid(1);
  const regionId = uuid(2);
  const rootId = uuid(3);
  const childId = uuid(4);
  const siblingId = uuid(5);
  const leafId = uuid(6);

  function items() {
    return [
      regionItem({ id: regionId, boardId }),
      contentItem({ id: rootId, boardId, contentId: uuid(7), regionId, x: 30, y: 80 }),
      contentItem({ id: childId, boardId, contentId: uuid(8), regionId, treeParentItemId: rootId, x: 300, y: 80 }),
      contentItem({ id: siblingId, boardId, contentId: uuid(9), regionId, treeParentItemId: rootId, x: 300, y: 260 }),
      contentItem({ id: leafId, boardId, contentId: uuid(10), regionId, treeParentItemId: childId, x: 560, y: 80 }),
    ];
  }

  function node(id: string, x: number, y: number) {
    return { id, position: { x, y }, width: 240, height: 140, parentId: regionId };
  }

  it('把非根成员的中心落在同级上时返回新父级', () => {
    const dragged = node(childId, 300, 260);
    const nodes = [node(rootId, 30, 80), dragged, node(siblingId, 300, 260), node(leafId, 560, 80)];
    expect(mindmapDropTarget(dragged, nodes, items())).toBe(siblingId);
  });

  it('根、当前父级、子孙和区域外都不改父级', () => {
    const members = items();
    const nodes = [node(rootId, 30, 80), node(childId, 300, 80), node(siblingId, 300, 260), node(leafId, 560, 80)];
    expect(mindmapDropTarget(node(rootId, 300, 260), nodes, members)).toBeNull();
    expect(mindmapDropTarget(node(childId, 30, 80), nodes, members)).toBeNull();
    expect(mindmapDropTarget(node(childId, 560, 80), nodes, members)).toBeNull();
    expect(mindmapDropTarget({ ...node(childId, 900, 900), parentId: undefined }, nodes, members)).toBeNull();
  });
});

function flowNode(id: string, overrides: Partial<CanvasNode> = {}): CanvasNode {
  return {
    id,
    type: 'content',
    position: { x: 10, y: 20 },
    data: { itemId: id },
    width: 240,
    height: 140,
    ...overrides,
  };
}

describe('mergeFlowNodes', () => {
  it('按 id 保留选中和未改尺寸的测量，丢掉已经不在的节点', () => {
    const current = [
      flowNode('a', { selected: true, measured: { width: 240, height: 180 } }),
      flowNode('b', { selected: true, measured: { width: 240, height: 140 } }),
      flowNode('gone', { selected: true }),
    ];
    const next = [
      flowNode('a', { position: { x: 12, y: 22 } }),
      flowNode('c'),
      flowNode('b', { width: 260, height: 140 }),
    ];
    const merged = mergeFlowNodes(current, next);
    expect(merged.map((node) => node.id)).toEqual(['a', 'c', 'b']);
    expect(merged[0]).toMatchObject({
      selected: true,
      position: { x: 12, y: 22 },
      measured: { width: 240, height: 180 },
    });
    expect(merged[0]?.data).toEqual({ itemId: 'a' });
    expect(merged[1]?.selected).toBeUndefined();
    expect(merged[2]?.selected).toBe(true);
    expect(merged[2]?.measured).toBeUndefined();
    expect(current[0]?.position).toEqual({ x: 10, y: 20 });
  });

  it('拖动中保留本地坐标，松手后用服务端坐标', () => {
    const current = [flowNode('a', { selected: true, dragging: true, position: { x: 50, y: 60 } })];
    const next = [flowNode('a', { position: { x: 1, y: 2 } })];
    const dragging = mergeFlowNodes(current, next);
    expect(dragging[0]).toMatchObject({ selected: true, dragging: true, position: { x: 50, y: 60 } });
    const dropped = mergeFlowNodes([{ ...current[0]!, dragging: false }], next);
    expect(dropped[0]?.position).toEqual({ x: 1, y: 2 });
    expect(dropped[0]?.selected).toBe(true);
    expect(dropped[0]?.dragging).toBeUndefined();
  });

  it('删除后的选择不再留下', () => {
    expect(keptSelection(['a', 'gone', 'b'], new Set(['b', 'a']))).toEqual(['a', 'b']);
    expect(keptSelection(['gone'], new Set(['a']))).toEqual([]);
    expect(keptSelection([], new Set(['a']))).toEqual([]);
  });
});
