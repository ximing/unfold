import type { BoardItem, ProjectedRelation, RelationAppearance } from '@unfold/dto';
import { isItemHidden } from '@unfold/canvas-core';
import type { Edge, Node } from '@xyflow/react';

export type CanvasNodeData = { itemId: string };
export type CanvasNode = Node<CanvasNodeData, 'content' | 'region' | 'boardRef'>;

export type RelationEdgeData = {
  relationId: string;
  label: string;
  appearance: RelationAppearance | null;
};

export type CanvasEdge = Edge<RelationEdgeData, 'relation' | 'tree'>;

/** 只放展示 id。React Flow 的节点对象不进入命令，也不发给后端。 */
export function buildFlow(items: readonly BoardItem[], projections: readonly ProjectedRelation[]): {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
} {
  const visible = items.filter((item) => !isItemHidden(item, items));
  const visibleIds = new Set(visible.map((item) => item.id));
  const nodes: CanvasNode[] = visible
    .map((item) => {
      const node: CanvasNode = {
        id: item.id,
        type: item.kind === 'region' ? 'region' : item.kind === 'board_ref' ? 'boardRef' : 'content',
        position: { ...item.position },
        data: { itemId: item.id },
        width: item.size.width,
        height: item.size.height,
        style: { width: item.size.width, height: item.size.height },
        zIndex: item.kind === 'region' ? 0 : 1,
        dragHandle: item.kind === 'region' ? '.region-drag' : '.node-drag',
      };
      if (item.regionId && visibleIds.has(item.regionId)) node.parentId = item.regionId;
      return node;
    })
    .sort((left, right) => Number(Boolean(left.parentId)) - Number(Boolean(right.parentId)));

  const edges: CanvasEdge[] = [];
  for (const item of visible) {
    if (item.kind === 'region' || !item.treeParentItemId || !visibleIds.has(item.treeParentItemId)) continue;
    edges.push({
      id: `tree:${item.treeParentItemId}:${item.id}`,
      source: item.treeParentItemId,
      target: item.id,
      type: 'tree',
      selectable: false,
      focusable: false,
      data: { relationId: '', label: '', appearance: null },
    });
  }
  for (const projection of projections) {
    if (!visibleIds.has(projection.fromItemId) || !visibleIds.has(projection.toItemId)) continue;
    edges.push({
      id: `rel:${projection.relationId}`,
      source: projection.fromItemId,
      target: projection.toItemId,
      type: 'relation',
      selectable: true,
      label: projection.label,
      data: {
        relationId: projection.relationId,
        label: projection.label,
        appearance: projection.appearance,
      },
    });
  }
  return { nodes, edges };
}

/**
 * 快照换成新节点时，按展示 id 留下客户端选择。
 * 拖动中的坐标也留下。宽高没变时留下测量，避免测量和高度互相追。
 * 选择不写入节点 data，也不发给后端。快照里没有的 id 不再选中。
 */
export function mergeFlowNodes(current: readonly CanvasNode[], next: readonly CanvasNode[]): CanvasNode[] {
  const previous = new Map(current.map((node) => [node.id, node]));
  return next.map((node) => {
    const old = previous.get(node.id);
    if (!old) return node;
    const selected = old.selected === true;
    const dragging = old.dragging === true;
    const keepMeasured = old.width === node.width && old.height === node.height && old.measured !== undefined;
    if (!selected && !dragging && !keepMeasured) return node;
    const merged: CanvasNode = { ...node };
    if (selected) merged.selected = true;
    if (dragging) {
      merged.dragging = true;
      merged.position = { x: old.position.x, y: old.position.y };
    }
    if (keepMeasured) merged.measured = old.measured;
    return merged;
  });
}

/** 快照里已经没有的展示不再保持选中。 */
export function keptSelection(selected: readonly string[], liveIds: ReadonlySet<string>): string[] {
  return selected.filter((id) => liveIds.has(id));
}

type DropNode = {
  id: string;
  position: { x: number; y: number };
  width?: number | null;
  height?: number | null;
  parentId?: string;
};

/** 脑图成员松手时的新父级。根、当前父级、自己和子孙都不是目标。 */
export function mindmapDropTarget(
  dragged: DropNode,
  nodes: readonly DropNode[],
  items: readonly BoardItem[],
): string | null {
  const item = items.find((entry) => entry.id === dragged.id);
  if (!item || item.kind !== 'content' || !item.regionId || item.treeParentItemId === null) return null;
  const region = items.find((entry) => entry.id === item.regionId);
  if (!region || region.kind !== 'region' || region.layout !== 'mindmap') return null;
  const width = dragged.width ?? item.size.width;
  const height = dragged.height ?? item.size.height;
  const centerX = dragged.position.x + width / 2;
  const centerY = dragged.position.y + height / 2;
  const blocked = descendantIds(items, item.id);
  blocked.add(item.id);
  blocked.add(item.treeParentItemId);
  const hit = nodes.find((node) => {
    if (blocked.has(node.id) || node.parentId !== item.regionId) return false;
    const other = items.find((entry) => entry.id === node.id);
    if (!other || other.kind !== 'content' || other.regionId !== item.regionId) return false;
    const boxWidth = node.width ?? other.size.width;
    const boxHeight = node.height ?? other.size.height;
    return centerX >= node.position.x
      && centerY >= node.position.y
      && centerX <= node.position.x + boxWidth
      && centerY <= node.position.y + boxHeight;
  });
  return hit?.id ?? null;
}

function descendantIds(items: readonly BoardItem[], rootId: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const item of items) {
    if (item.kind === 'region' || item.kind === 'board_ref' || !item.treeParentItemId) continue;
    const list = children.get(item.treeParentItemId) ?? [];
    list.push(item.id);
    children.set(item.treeParentItemId, list);
  }
  const found = new Set<string>();
  const pending = [...(children.get(rootId) ?? [])];
  while (pending.length > 0) {
    const id = pending.pop();
    if (!id || found.has(id)) continue;
    found.add(id);
    pending.push(...(children.get(id) ?? []));
  }
  return found;
}
