import { describe, expect, it } from 'vitest';
import { learningDocument } from './learning-seed.js';
import { contentOf } from './model.js';
import { addMaterial, attachMaterial, detachMaterial, editRecord, placeMaterial, setDisplay } from './content.js';
import { deleteNodes, duplicateNode, updateContent } from './operations.js';
import { joinMindmap, leaveMindmap } from './membership.js';
import { parseDocument, serializeDocument } from '../storage/document.js';

const get = (doc: ReturnType<typeof learningDocument>, id: string) => doc.nodes.find((n) => n.id === id)!;

describe('内容与展示分离', () => {
  it('材料展开引用原内容，两处编辑同步，重复展开不会复制', () => {
    const doc = learningDocument();
    const placed = placeMaterial(doc, 'dp-root', 'dp-space-note');
    const node = placed.nodes.find((n) => n.data.contentId === 'dp-space-note')!;
    expect(placed.contents).toEqual(doc.contents);
    expect(node.parentId).toBeUndefined();
    expect(node.position.x).toBeLessThan(get(doc, 'dp-map').position.x);
    expect(node.position.y).toBe(get(doc, 'dp-root').position.y + get(doc, 'dp-map').position.y);
    const edited = updateContent(placed, node.id, { body: '画布上的修改' });
    expect(edited.contents.find((c) => c.id === 'dp-space-note')?.body).toBe('画布上的修改');
    const fromPanel = editRecord(edited, 'dp-space-note', { body: '材料面板里的修改' });
    expect(contentOf(fromPanel, node)?.body).toBe('材料面板里的修改');
    expect(placeMaterial(fromPanel, 'dp-root', 'dp-space-note')).toBe(fromPanel);
  });
  it('共享正文时仍能独立切换展示，独立副本不再同步正文', () => {
    const doc = learningDocument();
    const root = get(doc, 'dp-root');
    doc.nodes.push({ ...structuredClone(root), id: 'second-view', parentId: undefined, data: { contentId: root.data.contentId, view: 'compact' } });
    const expanded = setDisplay(doc, 'dp-root', 'full');
    expect(get(expanded, 'second-view').data.view).toBe('compact');
    const edited = updateContent(expanded, 'second-view', { title: '共享的新标题' });
    expect(contentOf(edited, get(edited, 'dp-root'))?.title).toBe('共享的新标题');
    const copied = duplicateNode(edited, 'dp-root');
    const copy = copied.nodes.find((n) => n.selected)!;
    expect(copy.data.contentId).not.toBe(root.data.contentId);
    const changedCopy = updateContent(copied, copy.id, { body: '独立正文' });
    expect(contentOf(changedCopy, root)?.body).toBe(contentOf(doc, root)?.body);
    expect(contentOf(changedCopy, copy)?.body).toBe('独立正文');
    expect(contentOf(changedCopy, copy)?.materialIds).toEqual(contentOf(doc, root)?.materialIds);
  });
  it('删除展示和解除关联不删除共享内容，导出后仍然可访问', () => {
    let doc = placeMaterial(learningDocument(), 'dp-root', 'dp-space-note');
    const exposed = doc.nodes.find((n) => n.data.contentId === 'dp-space-note')!;
    doc = deleteNodes(doc, [exposed.id]);
    expect(doc.contents.some((c) => c.id === 'dp-space-note')).toBe(true);
    expect(contentOf(doc, get(doc, 'dp-root'))?.materialIds).toContain('dp-space-note');
    doc = placeMaterial(doc, 'dp-root', 'dp-space-note');
    doc = detachMaterial(doc, 'content:dp-root', 'dp-space-note');
    const restored = parseDocument(JSON.parse(serializeDocument(doc)));
    expect(restored.nodes.some((n) => n.data.contentId === 'dp-space-note')).toBe(true);
    expect(restored.contents.find((c) => c.id === 'content:dp-root')?.materialIds).not.toContain('dp-space-note');
  });
  it('添加独立材料并阻止自己或间接循环引用', () => {
    const doc = learningDocument();
    const added = addMaterial(doc, 'content:dp-root', 'code');
    expect(added.contents).toHaveLength(doc.contents.length + 1);
    expect(added.nodes).toHaveLength(doc.nodes.length);
    expect(attachMaterial(doc, 'content:dp-root', 'content:dp-root')).toBe(doc);
    expect(attachMaterial(doc, 'dp-space-note', 'content:dp-root')).toBe(doc);
  });
});

describe('混合内容脑图', () => {
  it.each(['dp-code', 'dp-image', 'dp-understanding'])('移出并重新加入 %s 保留内容、标识、展示与普通关系', (id) => {
    const doc = learningDocument();
    doc.edges.push({ id: 'r', source: id, target: 'dp-question', data: { kind: 'relation' } });
    const before = get(doc, id);
    const outside = leaveMindmap(doc, id);
    expect(get(outside, id).parentId).toBeUndefined();
    expect(get(outside, id).data.treeParentId).toBeUndefined();
    expect(get(outside, id).data.contentId).toBe(before.data.contentId);
    expect(contentOf(outside, get(outside, id))).toEqual(contentOf(doc, before));
    const back = joinMindmap(outside, id, 'dp-root');
    expect(get(back, id).data.treeParentId).toBe('dp-root');
    expect(get(back, id).data.view).toBe(before.data.view);
    expect(back.edges).toEqual(doc.edges);
    expect(() => parseDocument(back)).not.toThrow();
  });
  it('移出父主题时子主题提升，移出根时解散区域', () => {
    const doc = joinMindmap(learningDocument(), 'dp-question', 'dp-understanding');
    const outside = leaveMindmap(doc, 'dp-understanding');
    expect(get(outside, 'dp-question').data.treeParentId).toBe('dp-root');
    expect(() => parseDocument(outside)).not.toThrow();
    const dissolved = leaveMindmap(outside, 'dp-root');
    expect(dissolved.nodes.some((n) => n.id === 'dp-map')).toBe(false);
    expect(dissolved.contents).toEqual(doc.contents);
    expect(() => parseDocument(dissolved)).not.toThrow();
  });
});

describe('内容契约与升级', () => {
  it('旧原型主题升级为有正文的笔记，图片、层级和关系保留', () => {
    const old = {
      version: 1, title: '旧原型', nodes: [
        { id: 'map', type: 'region', position: { x: 0, y: 0 }, style: { width: 600, height: 400 }, data: { kind: 'region', title: '脑图', body: '', layout: 'mindmap' } },
        { id: 'root', type: 'content', parentId: 'map', position: { x: 30, y: 100 }, style: { width: 220, height: 92 }, data: { kind: 'topic', title: '旧主题', body: '不能丢失的正文', treeParentId: null } },
        { id: 'image', type: 'content', parentId: 'map', position: { x: 310, y: 100 }, style: { width: 260, height: 220 }, data: { kind: 'image', title: '旧图片', body: '', src: '/inspiration.svg', treeParentId: 'root' } },
      ], edges: [{ id: 'edge', source: 'root', target: 'image', label: '参考', data: { kind: 'relation' } }],
    };
    const upgraded = parseDocument(old);
    expect(upgraded.version).toBe(2);
    expect(get(upgraded, 'root').data.view).toBe('compact');
    expect(contentOf(upgraded, get(upgraded, 'root'))?.body).toBe('不能丢失的正文');
    expect(contentOf(upgraded, get(upgraded, 'image'))?.src).toBe('/inspiration.svg');
    expect(upgraded.edges).toEqual(old.edges);
    expect(() => parseDocument(JSON.parse(serializeDocument(upgraded)))).not.toThrow();
  });
  it('材料深度校验不依赖内容数组顺序', () => {
    const doc = learningDocument();
    doc.contents.push(...Array.from({ length: 102 }, (_, index) => ({ id: `chain-${index}`, kind: 'note' as const, title: '', body: '', materialIds: index === 0 ? [] : [`chain-${index - 1}`] })));
    expect(() => parseDocument(doc)).toThrow('100 层');
  });
  it.each(['missing-content', 'missing-material', 'duplicate-content', 'cycle'])('拒绝损坏引用：%s', (issue) => {
    const doc = learningDocument();
    if (issue === 'missing-content') get(doc, 'dp-root').data.contentId = 'missing';
    if (issue === 'missing-material') doc.contents[0].materialIds.push('missing');
    if (issue === 'duplicate-content') doc.contents.push(doc.contents[0]);
    if (issue === 'cycle') doc.contents.find((c) => c.id === 'dp-space-note')!.materialIds.push('content:dp-root');
    expect(() => parseDocument(doc)).toThrow();
  });
});
