import type { BoardItem, RegionItem } from '@unfold/dto';
import { canvasMessages } from '@unfold/dto';
import type { CoreIssue } from './types.js';

/** 原型单根向右布局。成员坐标相对区域。 */
export const MINDMAP_LAYOUT = {
  paddingLeft: 30,
  levelGap: 64,
  siblingGap: 26,
  rootTop: 82,
  regionExtraHeight: 120,
  minRegionWidth: 360,
  collapsedWidth: 340,
  collapsedHeight: 116,
  detachGap: 70,
} as const;

export function childItems(members: readonly BoardItem[], parentId: string | null): BoardItem[] {
  return members
    .filter((member) => member.treeParentItemId === parentId)
    .sort((left, right) => left.order - right.order || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

export function descendantIds(members: readonly BoardItem[], id: string): string[] {
  const result: string[] = [];
  const visit = (parentId: string) => {
    for (const member of members) {
      if (member.treeParentItemId === parentId) {
        result.push(member.id);
        visit(member.id);
      }
    }
  };
  visit(id);
  return result;
}

export function mindmapIssues(region: RegionItem, members: readonly BoardItem[]): CoreIssue[] {
  if (region.layout !== 'mindmap') {
    const linked = members.filter((member) => member.treeParentItemId !== null || member.collapsed);
    return linked.length ? [{ code: 'invalid', message: canvasMessages.mindmapRootMissing }] : [];
  }
  const roots = members.filter((member) => member.treeParentItemId === null);
  if (roots.length === 0) return [{ code: 'invalid', message: canvasMessages.mindmapRootMissing }];
  if (roots.length > 1) return [{ code: 'invalid', message: canvasMessages.mindmapRoots }];
  const ids = new Set(members.map((member) => member.id));
  for (const member of members) {
    if (member.kind === 'region') return [{ code: 'invalid', message: canvasMessages.nestedRegion }];
    if (member.treeParentItemId !== null && !ids.has(member.treeParentItemId)) {
      return [{ code: 'invalid', message: canvasMessages.dangling }];
    }
  }
  if (hasCycle(members)) return [{ code: 'invalid', message: canvasMessages.mindmapCycle }];
  return [];
}

export function layoutMindmap(region: RegionItem, members: readonly BoardItem[]): { region: RegionItem; members: BoardItem[] } | null {
  if (mindmapIssues(region, members).length) return null;
  const root = members.find((member) => member.treeParentItemId === null);
  if (!root) return null;
  const heights = new Map<string, number>();
  const widths: number[] = [];
  const measure = (node: BoardItem, depth: number): number => {
    widths[depth] = Math.max(widths[depth] ?? 0, node.size.width);
    const visible = node.collapsed ? [] : childItems(members, node.id);
    const stacked = visible.reduce((sum, child) => sum + measure(child, depth + 1), 0) + Math.max(0, visible.length - 1) * MINDMAP_LAYOUT.siblingGap;
    const height = Math.max(node.size.height, stacked);
    heights.set(node.id, height);
    return height;
  };
  const totalHeight = measure(root, 0);
  const left = (depth: number) =>
    MINDMAP_LAYOUT.paddingLeft + widths.slice(0, depth).reduce((sum, width) => sum + width + MINDMAP_LAYOUT.levelGap, 0);
  const placed = new Map<string, BoardItem>();
  const place = (node: BoardItem, depth: number, top: number) => {
    const height = heights.get(node.id) ?? node.size.height;
    placed.set(node.id, {
      ...node,
      position: { x: left(depth), y: top + (height - node.size.height) / 2 },
    });
    let cursor = top;
    for (const child of childItems(members, node.id)) {
      place(child, depth + 1, cursor);
      cursor += (heights.get(child.id) ?? child.size.height) + MINDMAP_LAYOUT.siblingGap;
    }
  };
  place(root, 0, MINDMAP_LAYOUT.rootTop);
  const widthSum = widths.reduce((sum, width) => sum + width + MINDMAP_LAYOUT.levelGap, 0);
  return {
    region: {
      ...region,
      size: {
        width: region.collapsed ? MINDMAP_LAYOUT.collapsedWidth : Math.max(MINDMAP_LAYOUT.minRegionWidth, widthSum),
        height: region.collapsed ? MINDMAP_LAYOUT.collapsedHeight : totalHeight + MINDMAP_LAYOUT.regionExtraHeight,
      },
    },
    members: members.map((member) => placed.get(member.id) ?? member),
  };
}

export function isItemHidden(item: BoardItem, items: readonly BoardItem[]): boolean {
  if (item.kind === 'region' || item.regionId === null) return false;
  const region = items.find((candidate) => candidate.id === item.regionId);
  if (!region || region.kind !== 'region') return false;
  if (region.collapsed) return true;
  if (region.layout !== 'mindmap') return false;
  const seen = new Set<string>();
  let parentId = item.treeParentItemId;
  while (parentId) {
    if (seen.has(parentId)) return true;
    seen.add(parentId);
    const parent = items.find((candidate) => candidate.id === parentId);
    if (!parent) return false;
    if (parent.collapsed) return true;
    parentId = parent.kind === 'region' ? null : parent.treeParentItemId;
  }
  return false;
}

function hasCycle(members: readonly BoardItem[]): boolean {
  const color = new Map<string, number>();
  const visit = (id: string): boolean => {
    const state = color.get(id) ?? 0;
    if (state === 1) return true;
    if (state === 2) return false;
    color.set(id, 1);
    for (const member of members) {
      if (member.treeParentItemId === id && visit(member.id)) return true;
    }
    color.set(id, 2);
    return false;
  };
  return members.some((member) => visit(member.id));
}
