import type { CanvasDocument, ContentKind, DisplayMode } from './model.js';
import { contentNode, regionNode } from './model.js';
import { layoutMindmaps } from './mindmap.js';

export function learningDocument(): CanvasDocument {
  const document: CanvasDocument = { version: 2, title: '动态规划 · 把理解展开', contents: [], nodes: [], edges: [] };
  const make = (id: string, kind: ContentKind, title: string, body: string, x: number, y: number, view: DisplayMode = 'full') => {
    const { node, content } = contentNode(kind, { x, y }, title, view);
    node.id = id; content.id = `content:${id}`; node.data.contentId = content.id; content.body = body;
    document.nodes.push(node); document.contents.push(content); return { node, content };
  };
  const heading = make('dp-heading', 'text', '标题', '让知识，长出不同的样子。', 60, 25);
  heading.node.style = { width: 950, height: 75 };
  const subtitle = make('dp-subtitle', 'text', '小字', '同一份内容，可以是脑图主题，也可以展开成代码、图片和笔记。', 63, 110);
  subtitle.node.style = { width: 1000, height: 65 };
  const region = regionNode('mindmap', { x: 60, y: 245 }); region.id = 'dp-map'; region.data.title = '动态规划 / 先理解，再展开';
  document.nodes.unshift(region);
  const root = make('dp-root', 'note', '动态规划', '把大问题分成重叠的子问题，保存已经求出的结果。\n\n不是所有递归都适合动态规划：先确认状态定义，再检查转移是否只依赖已经求出的状态。', 0, 0, 'summary');
  root.node.parentId = region.id; root.node.data.treeParentId = null; root.node.data.tone = 'green'; root.node.style = { width: 290, height: 195 };
  const explanation = make('dp-understanding', 'note', '从「状态」开始想', 'dp[i] 表示走到第 i 级台阶的方法数。\n\n最后一步只能来自 i−1 或 i−2，因此把这两种情况相加。', 0, 0, 'summary');
  const code = make('dp-code', 'code', '爬楼梯 · 迭代实现', 'function climbStairs(n: number) {\n  let previous = 1;\n  let current = 1;\n  for (let i = 2; i <= n; i++) {\n    [previous, current] =\n      [current, previous + current];\n  }\n  return current;\n}', 0, 0, 'compact');
  const picture = make('dp-image', 'image', '把推导过程摊开', '先在纸上列出几个小规模结果，再寻找状态之间的联系。', 0, 0, 'summary');
  picture.content.src = '/inspiration.svg';
  for (const bundle of [explanation, code, picture]) { bundle.node.parentId = region.id; bundle.node.data.treeParentId = root.node.id; bundle.node.style = { width: 300, height: bundle === code ? 92 : 190 }; }
  const material = contentNode('note', { x: 0, y: 0 }, '为什么可以只保留两个变量？').content;
  material.id = 'dp-space-note'; material.body = '计算第 i 项时，只依赖前两项。\n\n因此可以用两个变量滚动更新，把额外空间降到 O(1)。\n\n如果需要恢复完整路径，就要额外保存选择信息，不能只保留最终数值。';
  document.contents.push(material); root.content.materialIds = [material.id, code.content.id, picture.content.id];
  const prompt = make('dp-guide', 'note', '从这里开始试', '① 选中左边的「动态规划」\n在「主题 / 摘要 / 正文」间切换。\n\n② 打开「内容与材料」\n把补充笔记放到旁边，修改任意一处。\n\n③ 选中代码或图片分支\n展开正文，或移出脑图。', 880, 250);
  prompt.node.data.tone = 'yellow'; prompt.node.style = { width: 370, height: 350 };
  const free = make('dp-question', 'note', '还想弄清楚：边界条件', 'n = 0 和 n = 1 时应该返回什么？\n\n可以选中这份笔记，用「加入脑图」把它放到动态规划下面。', 880, 650, 'summary');
  free.node.style = { width: 370, height: 205 };
  return layoutMindmaps(document);
}
