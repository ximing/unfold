import type { CanvasDocument, CanvasNode, ContentKind, ContentRecord, DisplayMode } from './model.js';
import { contentNode, regionNode } from './model.js';
import { layoutMindmaps } from './mindmap.js';

export function emptyDocument(): CanvasDocument {
  return { version: 2, title: '一张新的思考画布', contents: [], nodes: [], edges: [] };
}
export function seedDocument(): CanvasDocument {
  const contents: ContentRecord[] = [];
  const make = (kind: ContentKind, position: { x: number; y: number }, title?: string, view?: DisplayMode) => {
    const bundle = contentNode(kind, position, title, view); contents.push(bundle.content); return bundle.node;
  };
  const data = (node: CanvasNode) => contents.find((c) => c.id === node.data.contentId)!;
  const heading = make('text', { x: 80, y: 55 });
  heading.id = 'heading'; data(heading).body = '让想法，自由展开。'; heading.style = { width: 650, height: 80 };
  const subtitle = make('text', { x: 83, y: 135 });
  subtitle.id = 'subtitle'; data(subtitle).body = '一张画布，多种表达。脑图只在你需要的地方生长。'; subtitle.style = { width: 740, height: 60 }; data(subtitle).title = '小字';
  const frame = regionNode('free', { x: 80, y: 260 });
  frame.id = 'materials'; frame.data.title = '先把材料放在眼前'; frame.style = { width: 350, height: 650 };
  const image = make('image', { x: 22, y: 80 });
  image.id = 'reference'; image.parentId = frame.id; data(image).title = '一张可以摊开材料的桌面'; data(image).src = '/inspiration.svg'; image.style = { width: 306, height: 270 };
  const note = make('note', { x: 22, y: 377 }, '一个真实的使用感受');
  note.id = 'feeling'; note.parentId = frame.id; data(note).body = '我想同时看见内容，\n而不只是内容的名字。\n\n先把想法留下，结构可以慢慢长出来。'; note.data.tone = 'yellow'; note.style = { width: 306, height: 240 };
  const mind = regionNode('mindmap', { x: 510, y: 235 }); mind.id = 'mind'; mind.data.title = '用一小块脑图，把问题展开';
  const root = make('note', { x: 0, y: 0 }, '我想怎样梳理思路？', 'compact'); root.id = 'root'; root.parentId = mind.id; root.data.treeParentId = null; root.data.tone = 'green';
  const titles = ['自由放下内容', '按需组织结构', '留下自己的理解'];
  const branches = titles.map((title, i) => { const node = make('note', { x: 0, y: 0 }, title, 'compact'); node.id = `topic-${i}`; node.parentId = mind.id; node.data.treeParentId = root.id; return node; });
  const leaf = make('note', { x: 0, y: 0 }, '脑图是一种局部组织', 'compact'); leaf.id = 'leaf'; leaf.parentId = mind.id; leaf.data.treeParentId = 'topic-1';
  const conclusion = make('note', { x: 550, y: 820 }, '画布是思考发生的地方'); conclusion.id = 'conclusion'; data(conclusion).body = '文字、图片和脑图可以放在一起。\n\n这段解释也能独立存在，或连到脑图中的某一个分支。'; conclusion.data.tone = 'green'; conclusion.style = { width: 370, height: 240 };
  const code = make('code', { x: 1030, y: 820 }, '另一个表达角度'); code.id = 'code'; data(code).body = '// 先接住内容，再组织\nconst thought = capture(idea);\ncanvas.place(thought);\n\n// 需要时，展开成脑图\nmindmap.organize(thought);'; code.style = { width: 380, height: 250 };
  return layoutMindmaps({ version: 2, title: '重新设计 Unfold', contents, nodes: [frame, mind, heading, subtitle, image, note, root, ...branches, leaf, conclusion, code], edges: [{ id: 'reference-relation', source: 'feeling', target: 'root', sourceHandle: 'right', targetHandle: 'left', label: '从真实问题出发', data: { kind: 'relation' } }, { id: 'conclusion-relation', source: 'topic-2', target: 'conclusion', sourceHandle: 'right', targetHandle: 'left', label: '慢慢形成判断', data: { kind: 'relation' } }] });
}
