import type { Edge, Node, Viewport, XYPosition } from '@xyflow/react';

export type ContentKind = 'note' | 'text' | 'image' | 'code';
export type DisplayMode = 'compact' | 'summary' | 'full';
export type ContentRecord = {
  id: string;
  kind: ContentKind;
  title: string;
  body: string;
  src?: string;
  materialIds: string[];
};
export type CanvasData = {
  contentId?: string;
  title?: string;
  view?: DisplayMode;
  tone?: 'paper' | 'yellow' | 'green';
  layout?: 'free' | 'mindmap';
  treeParentId?: string | null;
  collapsed?: boolean;
};
export type CanvasNode = Node<CanvasData, 'content' | 'region'>;
export type CanvasEdge = Edge<{ kind: 'relation' }>;
export type CanvasDocument = {
  version: 2;
  title: string;
  contents: ContentRecord[];
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  viewport?: Viewport;
};
export type ContentBundle = { node: CanvasNode; content: ContentRecord };

export const newId = () => crypto.randomUUID();
export function size(node: CanvasNode): { width: number; height: number } {
  return { width: Number(node.style?.width) || node.width || 280, height: Number(node.style?.height) || node.height || 200 };
}
export function absolutePosition(node: CanvasNode, nodes: CanvasNode[]): XYPosition {
  const parent = nodes.find((n) => n.id === node.parentId);
  return parent ? { x: node.position.x + parent.position.x, y: node.position.y + parent.position.y } : { ...node.position };
}
export function contentOf(document: CanvasDocument, node: CanvasNode): ContentRecord | undefined {
  return document.contents.find((content) => content.id === node.data.contentId);
}
export function contentNode(kind: ContentKind, position: XYPosition, title?: string, view: DisplayMode = 'full'): ContentBundle {
  const content: ContentRecord = {
    id: newId(), kind, title: title ?? (kind === 'code' ? '一段代码' : '新的想法'), materialIds: [],
    body: kind === 'text' ? '写下一个还没想清楚的想法。' : kind === 'code' ? '// 从一个想法开始\nconst idea = "";' : '双击正文，直接写下你的想法。',
  };
  const dimensions = view === 'compact' ? [220, 92] : kind === 'text' ? [430, 100] : [300, 240];
  return { content, node: {
    id: newId(), type: 'content', position, dragHandle: '.node-drag',
    style: { width: dimensions[0], height: dimensions[1] }, data: { contentId: content.id, view, tone: 'paper' },
  } };
}
export function regionNode(layout: 'free' | 'mindmap', position: XYPosition): CanvasNode {
  return {
    id: newId(), type: 'region', position, dragHandle: '.region-drag', zIndex: -1,
    style: { width: 520, height: 350 },
    data: { layout, title: layout === 'mindmap' ? '一块新的脑图区' : '相关的材料' },
  };
}
