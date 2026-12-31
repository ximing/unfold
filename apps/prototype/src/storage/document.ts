import { z } from 'zod';
import type { CanvasDocument } from '../domain/model.js';

const coordinate = z.number().finite().min(-1_000_000).max(1_000_000);
const imageSource = z.string().max(12_000_000).refine((src) => src === '/inspiration.svg' || /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(src), '图片地址不受支持');
const dataSchema = z.object({
  contentId: z.string().min(1).max(200).optional(),
  title: z.string().max(500).optional(),
  view: z.enum(['compact', 'summary', 'full']).optional(),
  tone: z.enum(['paper', 'yellow', 'green']).optional(),
  layout: z.enum(['free', 'mindmap']).optional(),
  treeParentId: z.string().nullable().optional(), collapsed: z.boolean().optional(),
});
const contentSchema = z.object({
  id: z.string().min(1).max(200), kind: z.enum(['note', 'text', 'image', 'code']),
  title: z.string().max(500), body: z.string().max(200_000), src: imageSource.optional(),
  materialIds: z.array(z.string().min(1).max(200)).max(2000),
});
const nodeSchema = z.object({
  id: z.string().min(1).max(150), type: z.enum(['content', 'region']),
  position: z.object({ x: coordinate, y: coordinate }), parentId: z.string().optional(),
  data: dataSchema,
  style: z.object({ width: z.number().finite().min(80).max(100_000), height: z.number().finite().min(40).max(200_000) }),
});
const documentSchema = z.object({
  version: z.literal(2), contents: z.array(contentSchema).max(5000), title: z.string().min(1).max(200),
  nodes: z.array(nodeSchema).max(2000),
  edges: z.array(z.object({
    id: z.string().min(1).max(150).refine((id) => !id.startsWith('branch:')),
    source: z.string(), target: z.string(), label: z.string().max(500).optional(),
    sourceHandle: z.enum(['right', 'left']).nullish(), targetHandle: z.enum(['right', 'left']).nullish(),
    data: z.object({ kind: z.literal('relation') }),
  })).max(5000),
  viewport: z.object({ x: coordinate, y: coordinate, zoom: z.number().min(.15).max(3) }).optional(),
});

const legacyData = dataSchema.extend({
  kind: z.enum(['note', 'text', 'image', 'code', 'topic', 'region']),
  title: z.string().max(500), body: z.string().max(200_000), src: imageSource.optional(),
});
const legacySchema = documentSchema.omit({ contents: true }).extend({
  version: z.literal(1), nodes: z.array(nodeSchema.extend({ data: legacyData })).max(2000),
});
function upgrade(input: unknown): unknown {
  if (!input || typeof input !== 'object' || !('version' in input) || input.version !== 1) return input;
  const legacy = legacySchema.parse(input);
  for (const node of legacy.nodes) {
    if ((node.type === 'region') !== (node.data.kind === 'region')) throw new Error('内容类型与容器不匹配');
  }
  return {
    ...legacy, version: 2,
    contents: legacy.nodes.filter((n) => n.type === 'content').map((n) => ({
      id: `content:${n.id}`, kind: n.data.kind === 'topic' ? 'note' : n.data.kind,
      title: n.data.title, body: n.data.body, src: n.data.src, materialIds: [],
    })),
    nodes: legacy.nodes.map((n) => ({ ...n, data: n.type === 'region' ? {
      title: n.data.title, layout: n.data.layout, collapsed: n.data.collapsed,
    } : {
      contentId: `content:${n.id}`, view: n.data.kind === 'topic' ? 'compact' : 'full',
      tone: n.data.tone, treeParentId: n.data.treeParentId, collapsed: n.data.collapsed,
    } })),
  };
}

/** Validate before replacing a working document. Never repair broken relations silently. */
export function parseDocument(input: unknown): CanvasDocument {
  const doc = documentSchema.parse(upgrade(input));
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  if (byId.size !== doc.nodes.length || new Set(doc.edges.map((e) => e.id)).size !== doc.edges.length) throw new Error('文档存在重复标识');
  const contentIds = new Set(doc.contents.map((c) => c.id));
  if (contentIds.size !== doc.contents.length) throw new Error('内容存在重复标识');
  const records = new Map(doc.contents.map((c) => [c.id, c]));
  for (const content of doc.contents) {
    if (content.kind === 'image' && !content.src) throw new Error('图片缺少内容');
    if (new Set(content.materialIds).size !== content.materialIds.length) throw new Error('材料不能重复关联');
    if (content.materialIds.some((id) => !contentIds.has(id))) throw new Error('材料引用不存在');
  }
  const depths = new Map<string, number>(), visiting = new Set<string>();
  const visit = (id: string, stackDepth: number): number => {
    if (visiting.has(id) || stackDepth > 100) throw new Error('材料引用存在环或超过 100 层');
    const known = depths.get(id);
    if (known !== undefined) return known;
    visiting.add(id);
    const depth = 1 + Math.max(0, ...(records.get(id)?.materialIds.map((child) => visit(child, stackDepth + 1)) ?? []));
    if (depth > 100) throw new Error('材料引用超过 100 层');
    visiting.delete(id); depths.set(id, depth);
    return depth;
  };
  doc.contents.forEach((c) => visit(c.id, 0));
  for (const node of doc.nodes) {
    if (node.type === 'content' && !contentIds.has(node.data.contentId ?? '')) throw new Error('展示引用的内容不存在');
    if (node.type === 'region' && node.data.contentId) throw new Error('区域不能引用正文');
    if (node.type === 'region' && (!node.data.layout || node.parentId)) throw new Error('容器不能嵌套');
    if (node.type !== 'region' && node.data.layout) throw new Error('只有容器可以声明布局');
    const region = node.parentId ? byId.get(node.parentId) : undefined;
    if (node.parentId && region?.type !== 'region') throw new Error('内容归属的容器不存在');
    if (region?.data.layout === 'mindmap') {
      if (node.data.treeParentId === undefined) throw new Error('脑图分支缺少层级');
      let current = node;
      const seen = new Set<string>();
      while (current.data.treeParentId != null) {
        if (seen.has(current.id) || seen.size > 100) throw new Error('脑图层级存在环或超过 100 层');
        seen.add(current.id);
        const parent = byId.get(current.data.treeParentId);
        if (!parent || parent.parentId !== node.parentId) throw new Error('脑图父分支不在同一区域');
        current = parent;
      }
    } else if (node.data.treeParentId !== undefined) throw new Error('自由内容不能声明脑图父级');
  }
  for (const region of doc.nodes.filter((n) => n.data.layout === 'mindmap')) {
    if (doc.nodes.filter((n) => n.parentId === region.id && n.data.treeParentId === null).length !== 1) throw new Error('每个脑图区必须有一个中心主题');
  }
  for (const edge of doc.edges) {
    if (edge.source === edge.target || !byId.has(edge.source) || !byId.has(edge.target)) throw new Error('连线端点无效');
  }
  return {
    ...doc,
    nodes: [...doc.nodes.filter((n) => n.type === 'region'), ...doc.nodes.filter((n) => n.type !== 'region')].map((node) => ({
      ...node, dragHandle: node.type === 'region' ? '.region-drag' : '.node-drag', zIndex: node.type === 'region' ? -1 : 1,
    })),
  };
}

export function serializeDocument(document: CanvasDocument): string {
  return JSON.stringify(parseDocument(document), null, 2);
}
