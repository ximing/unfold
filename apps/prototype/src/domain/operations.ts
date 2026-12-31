import type { XYPosition } from '@xyflow/react';
import type { CanvasDocument, CanvasNode, ContentRecord } from './model.js';
import { absolutePosition, contentNode, newId, regionNode, size } from './model.js';
import { descendants, layoutMindmaps } from './mindmap.js';

export function createMindmap(document: CanvasDocument, position: XYPosition): CanvasDocument {
  const region = regionNode('mindmap', position);
  const { node: root, content } = contentNode('note', { x: 0, y: 0 }, '我想弄清楚什么？', 'compact');
  content.body = '';
  root.parentId = region.id; root.data.treeParentId = null; root.selected = true;
  return layoutMindmaps({ ...document, contents: [...document.contents, content], nodes: [...document.nodes.map((n) => ({ ...n, selected: false })), region, root] });
}

export function groupNodes(document: CanvasDocument, ids: string[], layout: 'free' | 'mindmap'): CanvasDocument {
  const members = document.nodes.filter((node) => ids.includes(node.id) && !node.parentId && node.type !== 'region');
  if (!members.length) return document;
  const x = Math.min(...members.map((n) => n.position.x)) - 28;
  const y = Math.min(...members.map((n) => n.position.y)) - 76;
  const region = regionNode(layout, { x, y });
  region.style = {
    width: Math.max(...members.map((n) => n.position.x + size(n).width)) - x + 28,
    height: Math.max(...members.map((n) => n.position.y + size(n).height)) - y + 28,
  };
  region.selected = true;
  const root = members[0].id;
  return layoutMindmaps({ ...document, nodes: [region, ...document.nodes.map((node) => members.includes(node) ? {
    ...node, parentId: region.id, selected: false,
    position: { x: node.position.x - x, y: node.position.y - y },
    data: layout === 'mindmap' ? { ...node.data, treeParentId: node.id === root ? null : root } : node.data,
  } : { ...node, selected: false })] });
}

export function dissolveRegion(document: CanvasDocument, id: string): CanvasDocument {
  return {
    ...document,
    nodes: document.nodes.filter((n) => n.id !== id).map((node) => {
      if (node.parentId !== id) return node;
      const data = { ...node.data }; delete data.treeParentId; delete data.collapsed;
      return { ...node, parentId: undefined, hidden: false, selected: true, position: absolutePosition(node, document.nodes), data };
    }),
    edges: document.edges.filter((edge) => edge.source !== id && edge.target !== id),
  };
}

export function detachFromGroup(document: CanvasDocument, id: string): CanvasDocument {
  const node = document.nodes.find((n) => n.id === id);
  if (!node?.parentId || document.nodes.find((n) => n.id === node.parentId)?.data.layout !== 'free') return document;
  return { ...document, nodes: document.nodes.map((n) => n.id === id ? { ...n, parentId: undefined, position: absolutePosition(n, document.nodes) } : n) };
}

export function deleteNodes(document: CanvasDocument, ids: string[]): CanvasDocument {
  const removed = new Set(ids);
  for (const id of ids) {
    const node = document.nodes.find((n) => n.id === id);
    if (node?.data.treeParentId === null && node.parentId) removed.add(node.parentId);
    for (const child of descendants(document.nodes, id)) removed.add(child);
  }
  for (const node of document.nodes) if (node.parentId && removed.has(node.parentId)) removed.add(node.id);
  return layoutMindmaps({ ...document, nodes: document.nodes.filter((n) => !removed.has(n.id)), edges: document.edges.filter((e) => !removed.has(e.source) && !removed.has(e.target)) });
}

export function duplicateNode(document: CanvasDocument, id: string): CanvasDocument {
  const original = document.nodes.find((n) => n.id === id);
  const content = document.contents.find((c) => c.id === original?.data.contentId);
  if (!original || !content) return document;
  const position = absolutePosition(original, document.nodes);
  const independent = { ...structuredClone(content), id: newId(), title: `${content.title} · 副本` };
  const data = { ...original.data, contentId: independent.id }; delete data.treeParentId; delete data.collapsed;
  const copy: CanvasNode = { ...structuredClone(original), id: newId(), data, selected: true, hidden: false, parentId: undefined, position: { x: position.x + size(original).width + 60, y: position.y } };
  return { ...document, contents: [...document.contents, independent], nodes: [...document.nodes.map((n) => ({ ...n, selected: false })), copy] };
}

export function updateContent(document: CanvasDocument, id: string, patch: Partial<CanvasNode['data']> & Partial<Pick<ContentRecord, 'title' | 'body'>>): CanvasDocument {
  const node = document.nodes.find((n) => n.id === id);
  if (!node) return document;
  const { title, body, ...presentation } = patch;
  const contents = document.contents.map((c) => c.id === node.data.contentId ? { ...c, ...(title !== undefined ? { title } : {}), ...(body !== undefined ? { body } : {}) } : c);
  return layoutMindmaps({ ...document, contents, nodes: document.nodes.map((n) => n.id === id ? { ...n, data: { ...n.data, ...presentation, ...(n.type === 'region' && title !== undefined ? { title } : {}) } } : n) });
}
