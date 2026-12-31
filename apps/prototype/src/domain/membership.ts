import type { CanvasDocument } from './model.js';
import { absolutePosition, size } from './model.js';
import { layoutMindmaps } from './mindmap.js';
import { dissolveRegion } from './operations.js';

export function joinMindmap(document: CanvasDocument, nodeId: string, parentId: string): CanvasDocument {
  const node = document.nodes.find((n) => n.id === nodeId);
  const parent = document.nodes.find((n) => n.id === parentId);
  const region = document.nodes.find((n) => n.id === parent?.parentId);
  if (!node || node.type !== 'content' || node.data.treeParentId !== undefined || !parent || region?.data.layout !== 'mindmap') return document;
  return layoutMindmaps({ ...document, nodes: document.nodes.map((n) => n.id === nodeId ? {
    ...n, parentId: region.id, data: { ...n.data, treeParentId: parent.id },
  } : n.id === region.id || n.id === parent.id ? { ...n, data: { ...n.data, collapsed: false } } : n) });
}
export function leaveMindmap(document: CanvasDocument, nodeId: string): CanvasDocument {
  const node = document.nodes.find((n) => n.id === nodeId);
  const region = document.nodes.find((n) => n.id === node?.parentId);
  if (!node || region?.data.layout !== 'mindmap') return document;
  if (node.data.treeParentId === null) return dissolveRegion(document, region.id);
  const data = { ...node.data }; delete data.treeParentId; delete data.collapsed;
  const world = absolutePosition(node, document.nodes);
  return layoutMindmaps({ ...document, nodes: document.nodes.map((n) => n.id === nodeId ? {
    ...n, data, parentId: undefined, hidden: false, position: { x: region.position.x + size(region).width + 70, y: world.y },
  } : n.data.treeParentId === nodeId ? { ...n, data: { ...n.data, treeParentId: node.data.treeParentId } } : n) });
}
