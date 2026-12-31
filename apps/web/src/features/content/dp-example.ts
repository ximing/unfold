import type { CanvasBackup, RichDoc } from '@unfold/dto';
import { deriveRichPlain } from '@unfold/canvas-core';

const at = '2026-11-24T00:00:00.000Z';

function id(n: number): string {
  return `10000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

const boardId = id(1);
const regionId = id(2);
const rootId = id(3);
const rootItem = id(4);
const codeId = id(5);
const codeItem = id(6);
const formulaId = id(7);
const formulaItem = id(8);
const imageId = id(9);
const imageItem = id(10);
const assetId = id(11);
const noteId = id(12);
const relationId = id(13);

const doc: RichDoc = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '从状态开始' }] },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: '把大问题分成重叠的子问题，保存已经求出的结果。', marks: [{ type: 'bold' }] },
      ],
    },
    {
      type: 'bulletList',
      content: [
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '先定义 dp[i]' }] }] },
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '再检查转移只依赖已经求出的状态' }] }] },
      ],
    },
    { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: '不是所有递归都适合动态规划。' }] }] },
    {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'n' }] }] },
            { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: '方法数' }] }] },
          ],
        },
        {
          type: 'tableRow',
          content: [
            { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '1' }] }] },
            { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '1' }] }] },
          ],
        },
      ],
    },
    { type: 'codeBlock', attrs: { language: 'ts' }, content: [{ type: 'text', text: 'const ways = previous + current;' }] },
    { type: 'blockMath', attrs: { latex: 'dp_i=dp_{i-1}+dp_{i-2}' } },
    { type: 'mermaid', attrs: { source: 'graph LR\n  a[i-1] --> c[i]\n  b[i-2] --> c' } },
  ],
};

const codeSource = `function climbStairs(n: number) {
  let previous = 1;
  let current = 1;
  for (let i = 2; i <= n; i++) {
    [previous, current] = [current, previous + current];
  }
  return current;
}`;

function stamp() {
  return { revision: 1, createdAt: at, updatedAt: at, template: null, attributes: {} };
}

/** 动态规划正式备份。只在用户确认后导入，会新建画布，不覆盖已有内容。 */
export function dynamicProgrammingExample(): CanvasBackup {
  return {
    format: 'unfold-canvas',
    version: 1,
    exportedAt: at,
    contents: [
      {
        id: rootId,
        title: '动态规划',
        summary: '重叠子问题，保存已经求出的结果。',
        kind: 'text',
        payload: { doc, plain: deriveRichPlain(doc) },
        ...stamp(),
      },
      {
        id: codeId,
        title: '爬楼梯',
        summary: '用两个变量滚动更新。',
        kind: 'code',
        payload: { language: 'typescript', source: codeSource },
        ...stamp(),
      },
      {
        id: formulaId,
        title: '转移方程',
        summary: '最后一步来自前一级或前两级。',
        kind: 'formula',
        payload: { latex: 'dp(i)=dp(i-1)+dp(i-2)' },
        ...stamp(),
      },
      {
        id: imageId,
        title: '把推导摊开',
        summary: '',
        kind: 'image',
        payload: { assetId, caption: '先列出几个小规模结果，再找状态之间的联系。' },
        ...stamp(),
      },
      {
        id: noteId,
        title: '为什么可以只保留两个变量',
        summary: '第 i 项只依赖前两项。',
        kind: 'text',
        payload: {
          doc: {
            type: 'doc',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: '计算第 i 项时，只依赖前两项。' }] },
              { type: 'paragraph', content: [{ type: 'text', text: '因此可以用两个变量滚动更新，把额外空间降到常数。' }] },
            ],
          },
          plain: '计算第 i 项时，只依赖前两项。\n因此可以用两个变量滚动更新，把额外空间降到常数。',
        },
        ...stamp(),
      },
    ],
    materials: [
      { ownerKind: 'content', ownerId: rootId, contentId: noteId, order: 0 },
      { ownerKind: 'content', ownerId: rootId, contentId: codeId, order: 1 },
      { ownerKind: 'content', ownerId: rootId, contentId: imageId, order: 2 },
    ],
    boards: [
      {
        id: boardId,
        title: '动态规划 · 把理解展开',
        revision: 1,
        appearance: { background: 'warm' },
        createdAt: at,
        updatedAt: at,
      },
    ],
    items: [
      {
        id: regionId,
        boardId,
        createdAt: at,
        kind: 'region',
        layout: 'mindmap',
        title: '动态规划',
        regionId: null,
        treeParentItemId: null,
        order: 0,
        position: { x: 80, y: 80 },
        size: { width: 920, height: 460 },
        collapsed: false,
      },
      {
        id: rootItem,
        boardId,
        createdAt: at,
        kind: 'content',
        contentId: rootId,
        regionId,
        treeParentItemId: null,
        order: 0,
        position: { x: 30, y: 82 },
        size: { width: 280, height: 180 },
        display: 'summary',
        style: 'card',
        collapsed: false,
      },
      {
        id: codeItem,
        boardId,
        createdAt: at,
        kind: 'content',
        contentId: codeId,
        regionId,
        treeParentItemId: rootItem,
        order: 0,
        position: { x: 374, y: 40 },
        size: { width: 320, height: 160 },
        display: 'compact',
        style: null,
        collapsed: false,
      },
      {
        id: formulaItem,
        boardId,
        createdAt: at,
        kind: 'content',
        contentId: formulaId,
        regionId,
        treeParentItemId: rootItem,
        order: 1,
        position: { x: 374, y: 220 },
        size: { width: 280, height: 120 },
        display: 'full',
        style: null,
        collapsed: false,
      },
      {
        id: imageItem,
        boardId,
        createdAt: at,
        kind: 'content',
        contentId: imageId,
        regionId,
        treeParentItemId: rootItem,
        order: 2,
        position: { x: 374, y: 360 },
        size: { width: 240, height: 160 },
        display: 'summary',
        style: null,
        collapsed: false,
      },
    ],
    relations: [
      {
        id: relationId,
        fromContentId: rootId,
        toContentId: codeId,
        label: '实现为',
        description: '状态转移可以写成只保留前两项的循环。',
        revision: 1,
        createdAt: at,
        updatedAt: at,
      },
    ],
    relationViews: [],
    assets: [{ source: 'builtin', id: assetId, builtinKey: 'inspiration', mime: 'image/svg+xml', byteSize: 0 }],
  };
}
