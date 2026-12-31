import { CANVAS_MATERIAL_DEPTH_MAX, CANVAS_MATERIAL_DIRECT_MAX, canvasMessages } from '@unfold/dto';
import type { CoreIssue } from './types.js';

export type MaterialEdge = { ownerId: string; contentId: string };

export function inspectContentMaterials(
  edges: readonly MaterialEdge[],
  ownerId: string,
  materialIds: readonly string[],
): { ok: true } | { ok: false; issue: CoreIssue } {
  if (materialIds.length > CANVAS_MATERIAL_DIRECT_MAX) {
    return { ok: false, issue: { code: 'invalid', message: canvasMessages.materialTooMany } };
  }
  if (new Set(materialIds).size !== materialIds.length) {
    return { ok: false, issue: { code: 'invalid', message: canvasMessages.materialDuplicate } };
  }
  if (materialIds.includes(ownerId)) {
    return { ok: false, issue: { code: 'invalid', message: canvasMessages.materialSelf } };
  }
  const adjacency = new Map<string, string[]>();
  const add = (from: string, to: string) => {
    const list = adjacency.get(from);
    if (list) list.push(to);
    else adjacency.set(from, [to]);
  };
  for (const edge of edges) {
    if (edge.ownerId === ownerId) continue;
    add(edge.ownerId, edge.contentId);
  }
  for (const materialId of materialIds) add(ownerId, materialId);

  const color = new Map<string, number>();
  const memo = new Map<string, number>();
  const visit = (node: string): number | 'cycle' => {
    const state = color.get(node) ?? 0;
    if (state === 1) return 'cycle';
    if (state === 2) return memo.get(node) ?? 0;
    color.set(node, 1);
    let best = 0;
    for (const next of adjacency.get(node) ?? []) {
      const depth = visit(next);
      if (depth === 'cycle') return 'cycle';
      best = Math.max(best, depth + 1);
    }
    color.set(node, 2);
    memo.set(node, best);
    return best;
  };

  const nodes = new Set<string>([ownerId, ...materialIds]);
  for (const [from, targets] of adjacency) {
    nodes.add(from);
    for (const target of targets) nodes.add(target);
  }
  let maxDepth = 0;
  for (const node of nodes) {
    const depth = visit(node);
    if (depth === 'cycle') return { ok: false, issue: { code: 'invalid', message: canvasMessages.materialCycle } };
    maxDepth = Math.max(maxDepth, depth);
  }
  if (maxDepth > CANVAS_MATERIAL_DEPTH_MAX) {
    return { ok: false, issue: { code: 'invalid', message: canvasMessages.materialDepth } };
  }
  return { ok: true };
}
