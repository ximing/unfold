import { describe, expect, it } from 'vitest';
import { seedDocument } from './seed.js';
import { absolutePosition, contentOf } from './model.js';
import { addBranch, branchEdges, descendants, reparentBranch } from './mindmap.js';
import { deleteNodes, dissolveRegion, groupNodes, updateContent } from './operations.js';
import { parseDocument, serializeDocument } from '../storage/document.js';

describe('局部脑图区', () => {
  it('添加子主题与同级时只改变所在树，普通关系保持独立', () => {
    const doc = seedDocument();
    const child = addBranch(doc, 'topic-1', false);
    const added = child.nodes.find((n) => n.selected)!;
    expect(added.parentId).toBe('mind');
    expect(added.data.treeParentId).toBe('topic-1');
    expect(child.edges).toEqual(doc.edges);
    const sibling = addBranch(child, added.id, true);
    expect(sibling.nodes.find((n) => n.selected)?.data.treeParentId).toBe('topic-1');
    expect(branchEdges(sibling.nodes)).toHaveLength(branchEdges(doc.nodes).length + 2);
  });
  it('折叠只隐藏后代，展开后恢复；容器整体折叠不丢失内容', () => {
    const doc = seedDocument();
    const collapsed = updateContent(doc, 'topic-1', { collapsed: true });
    expect(collapsed.nodes.find((n) => n.id === 'leaf')?.hidden).toBe(true);
    expect(collapsed.nodes.find((n) => n.id === 'topic-0')?.hidden).toBe(false);
    expect(branchEdges(collapsed.nodes).some((e) => e.target === 'leaf')).toBe(false);
    const reopened = updateContent(collapsed, 'topic-1', { collapsed: false });
    expect(reopened.nodes.find((n) => n.id === 'leaf')?.hidden).toBe(false);
    const all = updateContent(reopened, 'mind', { collapsed: true });
    expect(all.nodes.filter((n) => n.parentId === 'mind').every((n) => n.hidden)).toBe(true);
    expect(all.nodes).toHaveLength(doc.nodes.length);
  });
  it('不能把父分支放到后代下面，也不能移动中心主题的层级', () => {
    const doc = seedDocument();
    expect(reparentBranch(doc, 'topic-1', 'leaf').nodes.find((n) => n.id === 'topic-1')?.data.treeParentId).toBe('root');
    expect(reparentBranch(doc, 'root', 'leaf').nodes.find((n) => n.id === 'root')?.data.treeParentId).toBeNull();
    const moved = reparentBranch(doc, 'leaf', 'topic-0');
    expect(moved.nodes.find((n) => n.id === 'leaf')?.data.treeParentId).toBe('topic-0');
    expect(descendants(moved.nodes, 'topic-1').size).toBe(0);
  });
  it('删除分支时清理后代及其关系，删除根时一起移除空脑图区', () => {
    const doc = seedDocument();
    const deleted = deleteNodes(doc, ['topic-1']);
    expect(deleted.nodes.some((n) => n.id === 'leaf' || n.id === 'topic-1')).toBe(false);
    expect(deleted.nodes.some((n) => n.id === 'topic-0')).toBe(true);
    const removedMap = deleteNodes(doc, ['root']);
    expect(removedMap.nodes.some((n) => n.id === 'mind' || n.parentId === 'mind')).toBe(false);
    expect(removedMap.edges).toHaveLength(0);
    expect(() => parseDocument(removedMap)).not.toThrow();
  });
});

describe('空间分组与文档', () => {
  it('分组、整体移动、解散维持成员世界坐标，保留内容', () => {
    const doc = seedDocument();
    const grouped = groupNodes(doc, ['conclusion', 'code'], 'free');
    const region = grouped.nodes.find((n) => n.selected)!;
    const inside = grouped.nodes.find((n) => n.id === 'code')!;
    expect(absolutePosition(inside, grouped.nodes)).toEqual(doc.nodes.find((n) => n.id === 'code')?.position);
    region.position = { x: region.position.x + 100, y: region.position.y + 50 };
    const world = absolutePosition(inside, grouped.nodes);
    const free = dissolveRegion(grouped, region.id);
    expect(free.nodes.find((n) => n.id === 'code')?.position).toEqual(world);
    expect(free.nodes.find((n) => n.id === 'code')?.parentId).toBeUndefined();
  });
  it('自由内容转为脑图后可以解散，保留正文和普通关系', () => {
    const doc = seedDocument();
    const organized = groupNodes(doc, ['conclusion', 'code'], 'mindmap');
    const region = organized.nodes.find((n) => n.selected)!;
    const detached = dissolveRegion(organized, region.id);
    expect(contentOf(detached, detached.nodes.find((n) => n.id === 'code')!)?.body).toBe(contentOf(doc, doc.nodes.find((n) => n.id === 'code')!)?.body);
    expect(detached.nodes.find((n) => n.id === 'code')?.data.treeParentId).toBeUndefined();
    expect(detached.edges).toEqual(doc.edges);
  });
  it('导出和导入往返去掉临时选择状态，保留内容与图片', () => {
    const doc = seedDocument(); doc.nodes[0].selected = true;
    const loaded = parseDocument(JSON.parse(serializeDocument(doc)));
    expect(loaded.nodes).toHaveLength(doc.nodes.length);
    expect(loaded.nodes[0].selected).toBeUndefined();
    expect(contentOf(loaded, loaded.nodes.find((n) => n.id === 'reference')!)?.src).toBe('/inspiration.svg');
  });
  it.each(['cycle', 'missing-parent', 'duplicate-id', 'missing-edge', 'unsafe-image', 'multiple-roots'])('拒绝损坏文档：%s', (kind) => {
    const doc = seedDocument();
    if (kind === 'cycle') doc.nodes.find((n) => n.id === 'topic-1')!.data.treeParentId = 'leaf';
    if (kind === 'missing-parent') doc.nodes.find((n) => n.id === 'leaf')!.parentId = 'missing';
    if (kind === 'duplicate-id') doc.nodes[0].id = doc.nodes[1].id;
    if (kind === 'missing-edge') doc.edges[0].target = 'missing';
    if (kind === 'unsafe-image') contentOf(doc, doc.nodes.find((n) => n.id === 'reference')!)!.src = 'javascript:alert(1)';
    if (kind === 'multiple-roots') doc.nodes.find((n) => n.id === 'leaf')!.data.treeParentId = null;
    expect(() => parseDocument(doc)).toThrow();
  });
});
