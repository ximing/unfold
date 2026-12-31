import type { CanvasDocument, CanvasNode, ContentKind, ContentRecord, DisplayMode } from './model.js';
import { absolutePosition, contentNode, contentOf, newId, size } from './model.js';
import { layoutMindmaps } from './mindmap.js';

export function editRecord(document: CanvasDocument, contentId: string, patch: Partial<Pick<ContentRecord, 'title' | 'body'>>): CanvasDocument {
  return { ...document, contents: document.contents.map((content) => content.id === contentId ? { ...content, ...patch } : content) };
}
export function setDisplay(document: CanvasDocument, nodeId: string, view: DisplayMode): CanvasDocument {
  const dimensions = view === 'compact' ? [220, 92] : view === 'summary' ? [300, 190] : [350, 320];
  return layoutMindmaps({ ...document, nodes: document.nodes.map((node) => node.id === nodeId && node.type === 'content' ? {
    ...node, data: { ...node.data, view }, width: undefined, height: undefined, measured: undefined,
    style: { width: dimensions[0], height: dimensions[1] },
  } : node) });
}
export function canAttach(document: CanvasDocument, ownerId: string, materialId: string): boolean {
  const owner = document.contents.find((c) => c.id === ownerId);
  if (!owner || owner.materialIds.includes(materialId) || !document.contents.some((c) => c.id === materialId)) return false;
  const seen = new Set<string>();
  const reachesOwner = (id: string): boolean => {
    if (id === ownerId) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return document.contents.find((c) => c.id === id)?.materialIds.some(reachesOwner) ?? false;
  };
  return !reachesOwner(materialId);
}
export function attachMaterial(document: CanvasDocument, ownerId: string, materialId: string): CanvasDocument {
  if (!canAttach(document, ownerId, materialId)) return document;
  return { ...document, contents: document.contents.map((c) => c.id === ownerId ? { ...c, materialIds: [...c.materialIds, materialId] } : c) };
}
export function detachMaterial(document: CanvasDocument, ownerId: string, materialId: string): CanvasDocument {
  return { ...document, contents: document.contents.map((c) => c.id === ownerId ? { ...c, materialIds: c.materialIds.filter((id) => id !== materialId) } : c) };
}
export function addMaterial(document: CanvasDocument, ownerId: string, kind: Extract<ContentKind, 'note' | 'code'>): CanvasDocument {
  if (!document.contents.some((c) => c.id === ownerId)) return document;
  const { content } = contentNode(kind, { x: 0, y: 0 }, kind === 'code' ? '一段补充代码' : '一份补充笔记');
  content.body = kind === 'code' ? '// 在这里补充实现' : '';
  return attachMaterial({ ...document, contents: [...document.contents, content] }, ownerId, content.id);
}
export function placeMaterial(document: CanvasDocument, ownerNodeId: string, materialId: string): CanvasDocument {
  const owner = document.nodes.find((n) => n.id === ownerNodeId);
  const material = document.contents.find((c) => c.id === materialId);
  if (!owner || !material || !contentOf(document, owner)?.materialIds.includes(materialId)) return document;
  if (document.nodes.some((n) => n.data.contentId === materialId && !n.hidden)) return document;
  const world = absolutePosition(owner, document.nodes);
  const region = document.nodes.find((n) => n.id === owner.parentId);
  const right = Math.max(world.x + size(owner).width, region ? region.position.x + size(region).width : 0) + 70;
  const left = (region ? region.position.x : world.x) - 420;
  const y = world.y;
  const overlaps = (x: number) => document.nodes.filter((n) => {
    if (n.hidden || n.type === 'region') return false;
    const p = absolutePosition(n, document.nodes), s = size(n);
    return x < p.x + s.width + 20 && x + 350 + 20 > p.x && y < p.y + s.height + 20 && y + 320 + 20 > p.y;
  });
  // Keep the material beside its topic; try the other side before creating a new column.
  let x = overlaps(right).length && !overlaps(left).length ? left : right;
  let occupied = overlaps(x);
  while (occupied.length) {
    x = Math.max(...occupied.map((n) => absolutePosition(n, document.nodes).x + size(n).width)) + 70;
    occupied = overlaps(x);
  }
  const node: CanvasNode = {
    id: newId(), type: 'content', position: { x, y }, dragHandle: '.node-drag',
    style: { width: 350, height: 320 }, data: { contentId: materialId, view: 'full', tone: 'paper' },
  };
  return { ...document, nodes: [...document.nodes, node] };
}
