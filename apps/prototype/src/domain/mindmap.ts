import type { Edge } from '@xyflow/react';
import type { CanvasDocument, CanvasNode } from './model.js';
import { contentNode, size } from './model.js';

export function descendants(nodes: CanvasNode[], id: string): Set<string> {
  const result = new Set<string>();
  const visit = (parent: string) => {
    for (const node of nodes) {
      if (node.data.treeParentId === parent && !result.has(node.id)) {
        result.add(node.id); visit(node.id);
      }
    }
  };
  visit(id);
  return result;
}

export function layoutMindmaps(document: CanvasDocument): CanvasDocument {
  const updates = new Map<string, CanvasNode>();
  for (const region of document.nodes.filter((node) => node.data.layout === 'mindmap')) {
    const members = document.nodes.filter((node) => node.parentId === region.id);
    const root = members.find((node) => node.data.treeParentId == null);
    if (!root) continue;
    const children = (id: string) => members.filter((node) => node.data.treeParentId === id);
    const heights = new Map<string, number>();
    const widths: number[] = [];
    function measure(node: CanvasNode, depth: number): number {
      const own = size(node);
      widths[depth] = Math.max(widths[depth] ?? 0, own.width);
      const cs = node.data.collapsed ? [] : children(node.id);
      const height = Math.max(own.height, cs.reduce((sum, child) => sum + measure(child, depth + 1), 0) + Math.max(0, cs.length - 1) * 26);
      heights.set(node.id, height);
      return height;
    }
    const totalHeight = measure(root, 0);
    const left = (depth: number) => 30 + widths.slice(0, depth).reduce((sum, width) => sum + width + 64, 0);
    function place(node: CanvasNode, depth: number, top: number, hidden: boolean) {
      const height = heights.get(node.id) ?? size(node).height;
      updates.set(node.id, { ...node, hidden, position: { x: left(depth), y: top + (height - size(node).height) / 2 } });
      let cursor = top;
      for (const child of children(node.id)) {
        place(child, depth + 1, cursor, hidden || !!node.data.collapsed);
        cursor += (heights.get(child.id) ?? size(child).height) + 26;
      }
    }
    place(root, 0, 82, !!region.data.collapsed);
    updates.set(region.id, {
      ...region, width: undefined, height: undefined, measured: undefined,
      style: { width: region.data.collapsed ? 340 : Math.max(360, widths.reduce((sum, width) => sum + width + 64, 0)), height: region.data.collapsed ? 116 : totalHeight + 120 },
    });
  }
  return { ...document, nodes: document.nodes.map((node) => updates.get(node.id) ?? node) };
}

export function branchEdges(nodes: CanvasNode[]): Edge[] {
  return nodes.flatMap((node) => {
    const parent = nodes.find((p) => p.id === node.data.treeParentId);
    if (!parent || node.hidden || parent.hidden) return [];
    return [{ id: `branch:${node.id}`, source: parent.id, target: node.id, sourceHandle: 'right', targetHandle: 'left', type: 'smoothstep', selectable: false, deletable: false, focusable: false, style: { stroke: '#9bad88', strokeWidth: 1.7 }, zIndex: 0 }];
  });
}

export function addBranch(document: CanvasDocument, selectedId: string, sibling: boolean): CanvasDocument {
  const source = document.nodes.find((node) => node.id === selectedId);
  if (!source?.parentId || !document.nodes.some((n) => n.id === source.parentId && n.data.layout === 'mindmap')) return document;
  const parentId = sibling ? source.data.treeParentId : source.id;
  if (parentId == null) return document;
  const { node: child, content } = contentNode('note', { x: 0, y: 0 }, '新的主题', 'compact');
  content.body = '';
  child.parentId = source.parentId;
  child.data.treeParentId = parentId;
  child.selected = true;
  const nodes: CanvasNode[] = document.nodes.map((node) => ({ ...node, selected: false, data: node.id === parentId || node.id === source.parentId ? { ...node.data, collapsed: false } : node.data }));
  const index = sibling ? nodes.findIndex((node) => node.id === source.id) + 1 : nodes.length;
  nodes.splice(index, 0, child);
  return layoutMindmaps({ ...document, contents: [...document.contents, content], nodes });
}

export function reparentBranch(document: CanvasDocument, id: string, parentId: string): CanvasDocument {
  const node = document.nodes.find((n) => n.id === id);
  const parent = document.nodes.find((n) => n.id === parentId);
  if (!node || !parent || node.data.treeParentId == null || node.parentId !== parent.parentId || id === parentId || descendants(document.nodes, id).has(parentId)) return layoutMindmaps(document);
  return layoutMindmaps({ ...document, nodes: document.nodes.map((n) => n.id === id ? { ...n, data: { ...n.data, treeParentId: parentId } } : n.id === parentId ? { ...n, data: { ...n.data, collapsed: false } } : n) });
}
