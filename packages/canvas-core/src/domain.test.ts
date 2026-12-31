import { describe, expect, it } from 'vitest';
import type { Board, BoardCommand, BoardItem, Content, ContentItem, HistoryEntry, RegionItem } from '@unfold/dto';
import { canvasMessages, domainOperationSchema } from '@unfold/dto';
import type { CanvasAccount } from './index.js';
import {
  accountPatch,
  applyBoardCommand,
  applyDomainOperation,
  canUndo,
  canonicalJson,
  chooseEndpoint,
  closeTombstone,
  commandRequestFingerprint,
  contentUsageOf,
  createIdConflict,
  diffPatch,
  httpStatusFor,
  matchTombstone,
  openTombstone,
  projectBoardRelations,
  pushHistory,
  validateBoard,
} from './index.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-11-24T00:00:00.000Z';
const now = '2026-11-24T01:00:00.000Z';
const later = '2026-11-24T02:00:00.000Z';

function text(n: number, title = '笔记'): Content {
  return {
    id: id(n),
    title,
    summary: '',
    kind: 'text',
    payload: { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: title }] }] }, plain: title },
    template: null,
    attributes: {},
    revision: 1,
    createdAt: at,
    updatedAt: at,
  };
}

function board(n: number): Board {
  return { id: id(n), title: '画布', revision: 1, appearance: { background: 'warm' }, createdAt: at, updatedAt: at };
}

function item(n: number, contentId: string, extra: Partial<ContentItem> = {}): ContentItem {
  return {
    id: id(n),
    boardId: id(1),
    kind: 'content',
    contentId,
    regionId: null,
    treeParentItemId: null,
    order: 0,
    position: { x: 100, y: 100 },
    size: { width: 80, height: 40 },
    display: 'full',
    style: null,
    collapsed: false,
    createdAt: at,
    ...extra,
  };
}

function mindRegion(n: number, position = { x: 100, y: 50 }): RegionItem {
  return {
    id: id(n),
    boardId: id(1),
    kind: 'region',
    layout: 'mindmap',
    title: '脑图',
    regionId: null,
    treeParentItemId: null,
    order: 0,
    position,
    size: { width: 360, height: 200 },
    collapsed: false,
    createdAt: at,
  };
}

function account(parts: Partial<CanvasAccount> = {}): CanvasAccount {
  return { contents: [], boards: [board(1)], items: [], relations: [], relationViews: [], materials: [], ...parts };
}

function shapes(items: BoardItem[]): string {
  return canonicalJson([...items].sort((left, right) => left.id.localeCompare(right.id)));
}

describe('projection and board checks', () => {
  it('projects one edge and prefers the earliest visible display', () => {
    const first = item(11, id(2), { createdAt: '2026-11-24T00:00:00.000Z', position: { x: 0, y: 0 } });
    const second = item(12, id(2), { createdAt: '2026-11-24T03:00:00.000Z', position: { x: 200, y: 0 } });
    const target = item(13, id(3), { position: { x: 400, y: 0 } });
    const state = account({
      contents: [text(2, '甲'), text(3, '乙')],
      items: [first, second, target],
      relations: [
        { id: id(14), fromContentId: id(2), toContentId: id(3), label: '引出', description: '', revision: 1, createdAt: at, updatedAt: at },
      ],
    });
    expect(projectBoardRelations(state, id(1))).toEqual([
      { relationId: id(14), fromContentId: id(2), toContentId: id(3), fromItemId: id(11), toItemId: id(13), label: '引出', appearance: null },
    ]);
    expect(chooseEndpoint(state.items, id(2), id(12))?.id).toBe(id(12));
    const hidden = { ...state, relationViews: [{ boardId: id(1), relationId: id(14), fromItemId: null, toItemId: null, hidden: true, appearance: null }] };
    expect(projectBoardRelations(hidden, id(1))).toEqual([]);
  });

  it('projects the same relation once on each board', () => {
    const state = account({
      boards: [board(1), { ...board(2), title: '另一张' }],
      contents: [text(2), text(3)],
      items: [item(11, id(2)), item(13, id(3)), item(21, id(2), { boardId: id(2) }), item(22, id(3), { boardId: id(2) })],
      relations: [{ id: id(14), fromContentId: id(2), toContentId: id(3), label: '', description: '', revision: 1, createdAt: at, updatedAt: at }],
    });
    expect(projectBoardRelations(state, id(1)).map((edge) => edge.fromItemId)).toEqual([id(11)]);
    expect(projectBoardRelations(state, id(2)).map((edge) => edge.fromItemId)).toEqual([id(21)]);
  });

  it('rejects duplicate roots, cross-board regions and a self board reference', () => {
    const frame = mindRegion(10);
    const other = { ...mindRegion(20), boardId: id(2) };
    const state = account({
      boards: [board(1), board(2)],
      contents: [text(2), text(3)],
      items: [
        frame,
        item(11, id(2), { regionId: id(10) }),
        item(12, id(3), { regionId: id(10) }),
        other,
        item(13, id(2), { regionId: id(20) }),
        {
          id: id(30),
          boardId: id(1),
          kind: 'board_ref',
          targetBoardId: id(1),
          regionId: null,
          treeParentItemId: null,
          order: 0,
          position: { x: 0, y: 0 },
          size: { width: 80, height: 40 },
          display: 'compact',
          style: null,
          collapsed: false,
          createdAt: at,
        },
      ],
    });
    const messages = validateBoard(state, id(1)).map((issue) => issue.message);
    expect(messages).toContain(canvasMessages.mindmapRoots);
    expect(messages).toContain(canvasMessages.crossBoard);
    expect(messages).toContain(canvasMessages.boardSelf);
  });
});

describe('commands and undo', () => {
  it('round-trips a move without storing a snapshot', () => {
    const state = account({ contents: [text(2)], items: [item(11, id(2), { position: { x: 10, y: 20 } })] });
    const moved = applyBoardCommand(
      state,
      id(1),
      { type: 'move_resize', items: [{ id: id(11), position: { x: 30, y: 40 }, size: { width: 80, height: 40 } }] },
      { now, expectedBoardRevision: 1 },
    );
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.inverse).not.toHaveProperty('snapshot');
    expect(moved.inverse.type).toBe('move_resize');
    expect(moved.resources).toContainEqual({ kind: 'board', id: id(1), before: 1, after: 2 });
    if (moved.inverse.type !== 'move_resize') return;
    const undone = applyBoardCommand(moved.account, id(1), moved.inverse, { now: later, expectedBoardRevision: 2 });
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(shapes(undone.account.items)).toBe(shapes(state.items));
  });

  it('keeps global coordinates when a free group dissolves', () => {
    const state = account({
      contents: [text(2), text(3)],
      items: [item(11, id(2), { position: { x: 100, y: 100 } }), item(12, id(3), { position: { x: 300, y: 100 } })],
    });
    const grouped = applyBoardCommand(
      state,
      id(1),
      { type: 'group', regionId: id(20), layout: 'free', title: '一组', itemIds: [id(11), id(12)], rootItemId: null },
      { now, expectedBoardRevision: 1 },
    );
    expect(grouped.ok).toBe(true);
    if (!grouped.ok) return;
    const dissolved = applyBoardCommand(grouped.account, id(1), { type: 'dissolve_region', regionId: id(20) }, { now: later, expectedBoardRevision: 2 });
    expect(dissolved.ok).toBe(true);
    if (!dissolved.ok) return;
    expect(dissolved.account.items.find((entry) => entry.id === id(11))?.position).toEqual({ x: 100, y: 100 });
    expect(dissolved.account.items.find((entry) => entry.id === id(12))?.position).toEqual({ x: 300, y: 100 });
    expect(dissolved.account.items.some((entry) => entry.kind === 'region')).toBe(false);
    expect(grouped.inverse.type).toBe('revert_items');
    if (grouped.inverse.type !== 'revert_items') return;
    const undone = applyBoardCommand(grouped.account, id(1), grouped.inverse, { now: later, expectedBoardRevision: 2 });
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(shapes(undone.account.items)).toBe(shapes(state.items));
  });

  it('undoes a new mindmap topic with resource revisions, not another content payload', () => {
    const state = account({
      contents: [text(2, '根'), text(8, '旁观内容标题')],
      items: [mindRegion(10, { x: 0, y: 0 }), item(11, id(2), { regionId: id(10), size: { width: 100, height: 40 }, position: { x: 30, y: 82 } })],
    });
    const added = applyBoardCommand(
      state,
      id(1),
      {
        type: 'add_mindmap_item',
        regionId: id(10),
        mode: 'child',
        anchorItemId: id(11),
        content: {
          id: id(30),
          title: '新主题',
          summary: '',
          kind: 'text',
          payload: { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '新' }] }] } },
          template: null,
          attributes: {},
        },
        itemId: id(31),
        size: { width: 80, height: 40 },
        display: 'full',
        style: null,
      },
      { now, expectedBoardRevision: 1 },
    );
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.inverse.type).toBe('revert_created_content');
    expect(JSON.stringify(added.inverse)).not.toContain('旁观内容标题');
    expect(added.inverse).not.toHaveProperty('snapshot');
    expect(added.resources).toContainEqual({ kind: 'content', id: id(30), before: null, after: 1 });
    if (added.inverse.type !== 'revert_created_content') return;
    const undone = applyBoardCommand(added.account, id(1), added.inverse, { now: later, expectedBoardRevision: 2 });
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.account.contents.some((content) => content.id === id(30))).toBe(false);
    expect(undone.account.items.find((entry) => entry.id === id(11))?.position).toEqual({ x: 30, y: 82 });
    const linked = applyDomainOperation(
      added.account,
      { type: 'create_relation', id: id(32), fromContentId: id(30), toContentId: id(8), label: '引出', description: '' },
      { now: later },
    );
    expect(linked.ok).toBe(true);
    if (!linked.ok) return;
    const blocked = applyBoardCommand(linked.account, id(1), added.inverse, { now: later, expectedBoardRevision: 2 });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.issues[0]?.message).toBe(canvasMessages.usageChanged);
  });

  it('dissolves a mindmap when its root content is deleted and restores that structure', () => {
    const frame = mindRegion(10);
    const root = item(11, id(2), { regionId: id(10), position: { x: 30, y: 82 }, size: { width: 100, height: 40 } });
    const child = item(12, id(3), { regionId: id(10), treeParentItemId: id(11), position: { x: 194, y: 82 }, order: 0 });
    const state = account({ contents: [text(2, '根'), text(3, '子主题专用')], items: [frame, root, child] });
    const deleted = applyDomainOperation(
      state,
      { type: 'delete_content', contentId: id(2), expectedRevision: 1, fingerprint: contentUsageOf(state, id(2)).fingerprint },
      { now },
    );
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.account.contents.map((content) => content.title)).toEqual(['子主题专用']);
    expect(deleted.account.items.map((entry) => entry.id)).toEqual([id(12)]);
    expect(deleted.account.items[0]?.position).toEqual({ x: 294, y: 132 });
    expect(deleted.resources).toContainEqual({ kind: 'content', id: id(2), before: 1, after: null });
    expect(deleted.resources).toContainEqual({ kind: 'board', id: id(1), before: 1, after: 2 });
    expect(JSON.stringify(deleted.inverse)).not.toContain('snapshot');
    const restored = applyDomainOperation(deleted.account, deleted.inverse, { now: later });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.account.items.find((entry) => entry.id === id(12))?.position).toEqual({ x: 194, y: 82 });
    expect(restored.account.items.some((entry) => entry.id === id(10))).toBe(true);
    expect(restored.account.contents.some((content) => content.id === id(2))).toBe(true);
    const entry: HistoryEntry = {
      id: id(90),
      at,
      label: deleted.label,
      forward: { type: 'delete_content', contentId: id(2), expectedRevision: 1, fingerprint: contentUsageOf(state, id(2)).fingerprint },
      inverse: deleted.inverse,
      resources: deleted.resources,
    };
    expect(canUndo(deleted.account, entry)).toBe(true);
    const moved = applyBoardCommand(
      deleted.account,
      id(1),
      { type: 'move_resize', items: [{ id: id(12), position: { x: 1, y: 1 }, size: { width: 80, height: 40 } }] },
      { now: later, expectedBoardRevision: 2 },
    );
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(canUndo(moved.account, entry)).toBe(false);
  });

  it('promotes mindmap children when a middle content is deleted', () => {
    const state = account({
      contents: [text(2, '根'), text(4, '中'), text(3, '叶')],
      items: [
        mindRegion(10, { x: 0, y: 0 }),
        item(11, id(2), { regionId: id(10), size: { width: 80, height: 40 } }),
        item(13, id(4), { regionId: id(10), treeParentItemId: id(11), order: 0 }),
        item(12, id(3), { regionId: id(10), treeParentItemId: id(13), order: 0 }),
      ],
    });
    const deleted = applyDomainOperation(
      state,
      { type: 'delete_content', contentId: id(4), expectedRevision: 1, fingerprint: contentUsageOf(state, id(4)).fingerprint },
      { now },
    );
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    const leaf = deleted.account.items.find((entry) => entry.id === id(12));
    expect(leaf?.treeParentItemId).toBe(id(11));
    expect(leaf?.regionId).toBe(id(10));
    expect(leaf?.position.x).toBe(174);
    expect(deleted.account.contents.some((content) => content.id === id(3))).toBe(true);
    expect(deleted.account.items.some((entry) => entry.id === id(10))).toBe(true);
  });

  it('patches shared content without rewriting another board', () => {
    const state = account({
      boards: [board(1), board(2)],
      contents: [text(2, '共享')],
      items: [item(11, id(2)), item(21, id(2), { boardId: id(2), position: { x: 8, y: 8 } })],
    });
    const patched = applyDomainOperation(state, { type: 'patch_content', contentId: id(2), expectedRevision: 1, title: '新标题' }, { now });
    expect(patched.ok).toBe(true);
    if (!patched.ok) return;
    expect(patched.snapshot).toBeNull();
    expect(patched.patch.upsertItems).toEqual([]);
    expect(patched.patch.deleteItemIds).toEqual([]);
    expect(shapes(patched.account.items)).toBe(shapes(state.items));
    expect(patched.account.contents[0]?.title).toBe('新标题');
    expect(patched.account.boards.every((entry) => entry.revision === 1)).toBe(true);
  });

  it('rejects a root sibling, a mindmap cycle, and removing a root display keeps the content', () => {
    const state = account({
      contents: [text(2), text(3)],
      items: [mindRegion(10, { x: 0, y: 0 }), item(11, id(2), { regionId: id(10) }), item(12, id(3), { regionId: id(10), treeParentItemId: id(11) })],
    });
    const sibling = applyBoardCommand(
      state,
      id(1),
      {
        type: 'add_mindmap_item',
        regionId: id(10),
        mode: 'sibling',
        anchorItemId: id(11),
        content: {
          id: id(30),
          title: '同级',
          summary: '',
          kind: 'text',
          payload: { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '同级' }] }] } },
          template: null,
          attributes: {},
        },
        itemId: id(31),
        size: { width: 80, height: 40 },
        display: 'full',
        style: null,
      },
      { now, expectedBoardRevision: 1 },
    );
    expect(sibling.ok).toBe(false);
    if (!sibling.ok) expect(sibling.issues[0]?.message).toBe(canvasMessages.rootSibling);
    const rooted = applyBoardCommand(state, id(1), { type: 'reparent_mindmap', itemId: id(11), parentItemId: id(12) }, { now, expectedBoardRevision: 1 });
    expect(rooted.ok).toBe(false);
    if (!rooted.ok) expect(rooted.issues[0]?.message).toBe(canvasMessages.rootFixed);
    const nested = account({
      contents: [text(2), text(3), text(4)],
      items: [
        mindRegion(10, { x: 0, y: 0 }),
        item(11, id(2), { regionId: id(10) }),
        item(12, id(3), { regionId: id(10), treeParentItemId: id(11) }),
        item(14, id(4), { regionId: id(10), treeParentItemId: id(12) }),
      ],
    });
    const cycled = applyBoardCommand(nested, id(1), { type: 'reparent_mindmap', itemId: id(12), parentItemId: id(14) }, { now, expectedBoardRevision: 1 });
    expect(cycled.ok).toBe(false);
    if (!cycled.ok) expect(cycled.issues[0]?.message).toBe(canvasMessages.mindmapCycle);
    const removed = applyBoardCommand(state, id(1), { type: 'remove_items', itemIds: [id(11)] }, { now, expectedBoardRevision: 1 });
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.account.items).toEqual([]);
    expect(removed.account.contents).toHaveLength(2);
  });
});

describe('delete board', () => {
  it('clears references, keeps contents, and restores by resource revision', () => {
    const ref = {
      id: id(30),
      boardId: id(2),
      kind: 'board_ref' as const,
      targetBoardId: id(1),
      regionId: null,
      treeParentItemId: null,
      order: 0,
      position: { x: 12, y: 24 },
      size: { width: 80, height: 40 },
      display: 'compact' as const,
      style: null,
      collapsed: false,
      createdAt: at,
    };
    const state = account({
      boards: [board(1), board(2)],
      contents: [text(2, '留下')],
      items: [item(11, id(2)), item(21, id(2), { boardId: id(2), position: { x: 4, y: 6 } }), ref],
    });
    const stale = applyDomainOperation(state, { type: 'delete_board', boardId: id(1), expectedRevision: 4 }, { now });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.issues[0]?.message).toBe(canvasMessages.boardRevision);
    const deleted = applyDomainOperation(state, { type: 'delete_board', boardId: id(1), expectedRevision: 1 }, { now });
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.snapshot).toBeNull();
    expect(deleted.inverse).not.toHaveProperty('snapshot');
    expect(deleted.account.contents.map((content) => content.id)).toEqual([id(2)]);
    expect(deleted.account.boards.map((entry) => entry.id)).toEqual([id(2)]);
    expect(deleted.account.boards[0]?.revision).toBe(2);
    expect(deleted.account.items.map((entry) => entry.id)).toEqual([id(21)]);
    expect(deleted.patch.deleteBoardIds).toEqual([id(1)]);
    expect(deleted.resources).toEqual([
      { kind: 'board', id: id(1), before: 1, after: null },
      { kind: 'board', id: id(2), before: 1, after: 2 },
    ]);
    expect(canUndo(deleted.account, { id: id(90), at: now, label: deleted.label, forward: { type: 'delete_board', boardId: id(1), expectedRevision: 1 }, inverse: deleted.inverse, resources: deleted.resources })).toBe(true);
    const restored = applyDomainOperation(deleted.account, deleted.inverse, { now: later });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.account.boards.find((entry) => entry.id === id(1))?.revision).toBe(2);
    expect(restored.account.boards.find((entry) => entry.id === id(2))?.revision).toBe(3);
    expect(restored.account.items.find((entry) => entry.id === id(30))).toMatchObject({ position: { x: 12, y: 24 }, targetBoardId: id(1) });
    expect(restored.account.items.find((entry) => entry.id === id(11))?.boardId).toBe(id(1));
    expect(shapes(restored.account.items)).toBe(shapes(state.items));
    const moved = applyBoardCommand(
      restored.account,
      id(2),
      { type: 'move_resize', items: [{ id: id(21), position: { x: 1, y: 1 }, size: { width: 80, height: 40 } }] },
      { now: later, expectedBoardRevision: 3 },
    );
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(canUndo(moved.account, { id: id(91), at: now, label: restored.label, forward: deleted.inverse, inverse: restored.inverse, resources: restored.resources })).toBe(false);
  });

  it('lifts a mindmap when its root is a reference to the deleted board', () => {
    const region = { ...mindRegion(10, { x: 100, y: 50 }), boardId: id(2) };
    const state = account({
      boards: [board(1), board(2)],
      contents: [text(3, '叶')],
      items: [
        region,
        {
          id: id(11),
          boardId: id(2),
          kind: 'board_ref' as const,
          targetBoardId: id(1),
          regionId: id(10),
          treeParentItemId: null,
          order: 0,
          position: { x: 30, y: 82 },
          size: { width: 100, height: 40 },
          display: 'compact' as const,
          style: null,
          collapsed: false,
          createdAt: at,
        },
        item(12, id(3), { boardId: id(2), regionId: id(10), treeParentItemId: id(11), position: { x: 194, y: 82 }, size: { width: 80, height: 40 } }),
      ],
    });
    const deleted = applyDomainOperation(state, { type: 'delete_board', boardId: id(1), expectedRevision: 1 }, { now });
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    const leaf = deleted.account.items.find((entry) => entry.id === id(12));
    expect(leaf).toMatchObject({ regionId: null, treeParentItemId: null, position: { x: 294, y: 132 } });
    expect(deleted.account.items.some((entry) => entry.id === id(10) || entry.id === id(11))).toBe(false);
    expect(deleted.account.contents.map((content) => content.id)).toEqual([id(3)]);
    const restored = applyDomainOperation(deleted.account, deleted.inverse, { now: later });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(shapes(restored.account.items)).toBe(shapes(state.items));
    expect(restored.resources).toContainEqual({ kind: 'board', id: id(1), before: null, after: 2 });
    expect(restored.resources).toContainEqual({ kind: 'board', id: id(2), before: 2, after: 3 });
  });
});

describe('history bookkeeping', () => {
  it('caps history and compares command fingerprints independent of key order', () => {
    const move = { type: 'move_resize' as const, items: [{ id: id(6), position: { x: 0, y: 0 }, size: { width: 80, height: 40 } }] };
    const entries = Array.from({ length: 41 }, (_, index) => ({
      id: id(100 + index),
      at,
      label: '移动',
      forward: move,
      inverse: move,
      resources: [{ kind: 'board' as const, id: id(1), before: 1, after: 2 }],
    }));
    const kept = entries.reduce<HistoryEntry[]>((list, entry) => pushHistory(list, entry), []);
    expect(kept).toHaveLength(40);
    expect(kept[0]?.id).toBe(id(101));
    const request = { expectedRevision: 1, mutationId: id(7), command: move };
    expect(commandRequestFingerprint(request)).toBe(commandRequestFingerprint({ command: request.command, mutationId: request.mutationId, expectedRevision: 1 }));
    expect(httpStatusFor({ code: 'not_found', message: canvasMessages.notFound })).toEqual({ status: 404, code: 'not_found' });
    expect(httpStatusFor({ code: 'conflict', message: canvasMessages.boardRevision })).toEqual({ status: 409, code: 'conflict' });
    expect(httpStatusFor({ code: 'payload_too_large', message: canvasMessages.backupTooBig }).status).toBe(413);
    expect(httpStatusFor({ code: 'invalid', message: canvasMessages.richTooBig })).toEqual({ status: 400, code: 'invalid_body' });
    expect(httpStatusFor({ code: 'payload_too_large', message: canvasMessages.relationCap })).toEqual({ status: 400, code: 'invalid_body' });
  });
});

function recorded(
  n: number,
  label: string,
  forward: HistoryEntry['forward'],
  inverse: HistoryEntry['inverse'],
  resources: HistoryEntry['resources'],
): HistoryEntry {
  return { id: id(n), at, label, forward, inverse, resources };
}

describe('undo redo roundtrip', () => {
  it('names a relation view by board and relation together', () => {
    const kept = { boardId: id(2), relationId: id(9), fromItemId: null, toItemId: null, hidden: false, appearance: null };
    const dropped = { ...kept, boardId: id(1) };
    const before = account({ boards: [board(1), board(2)], relationViews: [dropped, kept] });
    const after = account({ boards: [board(1), board(2)], relationViews: [kept] });
    expect(accountPatch(before, after).deleteRelationViewIds).toEqual([{ boardId: id(1), relationId: id(9) }]);
    expect(diffPatch(before, after, id(1)).deleteRelationViewIds).toEqual([{ boardId: id(1), relationId: id(9) }]);
    expect(diffPatch(before, after, id(2)).deleteRelationViewIds).toEqual([]);
  });

  it('reopens a tombstone revision and rejects a stale credential', () => {
    const first = openTombstone(null, 'content', id(2), id(90));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.tombstone.revision).toBe(1);
    expect(matchTombstone(first.tombstone, id(90), 1)).toBeNull();
    const closed = closeTombstone(first.tombstone);
    expect(closed).toMatchObject({ open: false, revision: 2 });
    expect(matchTombstone(closed, id(90), 1)?.message).toBe(canvasMessages.tombstoneStale);
    expect(matchTombstone(null, id(90), 1)?.message).toBe(canvasMessages.tombstoneStale);
    const second = openTombstone(closed, 'content', id(2), id(91));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.tombstone).toMatchObject({ revision: 3, historyId: id(91), open: true });
    expect(matchTombstone(second.tombstone, id(91), 3)).toBeNull();
    expect(matchTombstone(second.tombstone, id(90), 1)?.message).toBe(canvasMessages.tombstoneStale);
    expect(openTombstone(second.tombstone, 'content', id(2), id(92)).ok).toBe(false);
    expect(createIdConflict(false, second.tombstone)).toBe(true);
    expect(createIdConflict(false, null)).toBe(false);
    expect(createIdConflict(true, null)).toBe(true);
  });

  it('redoes a created content at the original id and can undo that redo', () => {
    const state = account();
    const command: BoardCommand = {
      type: 'create_content_and_place',
      content: {
        id: id(30),
        title: '新笔记',
        summary: '',
        kind: 'text',
        payload: { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '新笔记' }] }] } },
        template: null,
        attributes: {},
      },
      item: {
        id: id(31),
        order: 0,
        position: { x: 40, y: 50 },
        size: { width: 80, height: 40 },
        kind: 'content',
        contentId: id(30),
        regionId: null,
        treeParentItemId: null,
        display: 'full',
        style: null,
        collapsed: false,
      },
    };
    const created = applyBoardCommand(state, id(1), command, { now, expectedBoardRevision: 1 });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.inverse.type).toBe('revert_created_content');
    if (created.inverse.type !== 'revert_created_content') return;
    expect(canUndo(created.account, recorded(90, created.label, command, created.inverse, created.resources))).toBe(true);
    const undone = applyBoardCommand(created.account, id(1), created.inverse, { now: later, expectedBoardRevision: 2 });
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.inverse.type).toBe('restore_deleted_content');
    if (undone.inverse.type !== 'restore_deleted_content') return;
    expect(undone.account.contents.some((content) => content.id === id(30))).toBe(false);
    expect(undone.inverse.content.id).toBe(id(30));
    expect(undone.inverse.content.revision).toBe(1);
    expect(undone.inverse).not.toHaveProperty('snapshot');
    expect(undone.resources).toContainEqual({ kind: 'content', id: id(30), before: 1, after: null });
    expect(undone.resources).toContainEqual({ kind: 'board', id: id(1), before: 2, after: 3 });
    expect(canUndo(undone.account, recorded(91, undone.label, created.inverse, undone.inverse, undone.resources))).toBe(true);
    const opened = openTombstone(null, 'content', id(30), id(91));
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(createIdConflict(false, opened.tombstone)).toBe(true);
    const recreated = applyBoardCommand(undone.account, id(1), command, { now: later, expectedBoardRevision: 3 });
    expect(recreated.ok).toBe(true);
    if (!recreated.ok) return;
    expect(canUndo(recreated.account, recorded(91, undone.label, created.inverse, undone.inverse, undone.resources))).toBe(false);
    const redone = applyDomainOperation(undone.account, undone.inverse, { now: later });
    expect(redone.ok).toBe(true);
    if (!redone.ok) return;
    expect(redone.inverse.type).toBe('delete_content');
    if (redone.inverse.type !== 'delete_content') return;
    expect(redone.snapshot).toBeNull();
    expect(redone.account.contents.find((content) => content.id === id(30))?.revision).toBe(2);
    expect(redone.account.boards[0]?.revision).toBe(4);
    expect(shapes(redone.account.items)).toBe(shapes(created.account.items));
    expect(redone.resources).toContainEqual({ kind: 'content', id: id(30), before: null, after: 2 });
    expect(redone.resources).toContainEqual({ kind: 'board', id: id(1), before: 3, after: 4 });
    expect(redone.inverse.expectedRevision).toBe(2);
    expect(redone.inverse.fingerprint).toBe(contentUsageOf(redone.account, id(30)).fingerprint);
    const redoEntry = recorded(92, redone.label, undone.inverse, redone.inverse, redone.resources);
    expect(canUndo(redone.account, redoEntry)).toBe(true);
    const bumped = applyBoardCommand(
      redone.account,
      id(1),
      { type: 'move_resize', items: [{ id: id(31), position: { x: 1, y: 1 }, size: { width: 80, height: 40 } }] },
      { now: later, expectedBoardRevision: 4 },
    );
    expect(bumped.ok).toBe(true);
    if (!bumped.ok) return;
    expect(canUndo(bumped.account, redoEntry)).toBe(false);
    const deleted = applyDomainOperation(redone.account, redone.inverse, { now: later });
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.inverse.type).toBe('restore_deleted_content');
    if (deleted.inverse.type !== 'restore_deleted_content') return;
    expect(deleted.account.contents.some((content) => content.id === id(30))).toBe(false);
    expect(deleted.inverse.content.id).toBe(id(30));
    expect(deleted.resources).toContainEqual({ kind: 'content', id: id(30), before: 2, after: null });
    expect(deleted.resources).toContainEqual({ kind: 'board', id: id(1), before: 4, after: 5 });
    expect(canUndo(deleted.account, recorded(93, deleted.label, redone.inverse, deleted.inverse, deleted.resources))).toBe(true);
    const again = applyDomainOperation(deleted.account, deleted.inverse, { now: later });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.inverse.type).toBe('delete_content');
    if (again.inverse.type !== 'delete_content') return;
    expect(again.account.contents.find((content) => content.id === id(30))?.revision).toBe(3);
    expect(again.inverse.expectedRevision).toBe(3);
    expect(canUndo(again.account, recorded(94, again.label, deleted.inverse, again.inverse, again.resources))).toBe(true);
  });

  it('restores a cross-board delete of content, relation and material, then deletes again', () => {
    const relation = {
      id: id(30),
      fromContentId: id(2),
      toContentId: id(4),
      label: '相关',
      description: '',
      revision: 1,
      createdAt: at,
      updatedAt: at,
    };
    const material = { ownerKind: 'content' as const, ownerId: id(2), contentId: id(3), order: 0 };
    const relationView = { boardId: id(1), relationId: id(30), fromItemId: id(11), toItemId: id(12), hidden: false, appearance: null };
    const state = account({
      boards: [board(1), board(2)],
      contents: [text(2, '主题'), text(3, '材料正文'), text(4, '另一端')],
      items: [item(11, id(2)), item(21, id(2), { boardId: id(2) }), item(12, id(4), { position: { x: 300, y: 100 } })],
      relations: [relation],
      relationViews: [relationView],
      materials: [material],
    });
    const deleted = applyDomainOperation(
      state,
      { type: 'delete_content', contentId: id(2), expectedRevision: 1, fingerprint: contentUsageOf(state, id(2)).fingerprint },
      { now },
    );
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.inverse.type).toBe('restore_deleted_content');
    if (deleted.inverse.type !== 'restore_deleted_content') return;
    expect(deleted.snapshot).toBeNull();
    expect(deleted.inverse).not.toHaveProperty('snapshot');
    expect(deleted.account.contents.map((content) => content.id).sort()).toEqual([id(3), id(4)]);
    expect(deleted.account.relations).toEqual([]);
    expect(deleted.account.materials).toEqual([]);
    expect(deleted.account.items.map((entry) => entry.id)).toEqual([id(12)]);
    expect(deleted.patch.deleteRelationViewIds).toEqual([{ boardId: id(1), relationId: id(30) }]);
    expect(deleted.account.boards.map((entry) => entry.revision)).toEqual([2, 2]);
    const restored = applyDomainOperation(deleted.account, deleted.inverse, { now: later });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.inverse.type).toBe('delete_content');
    if (restored.inverse.type !== 'delete_content') return;
    expect(restored.account.contents.find((content) => content.id === id(2))?.revision).toBe(2);
    expect(restored.account.relations.map((entry) => ({ id: entry.id, revision: entry.revision }))).toEqual([{ id: id(30), revision: 2 }]);
    expect(restored.account.materials).toEqual([material]);
    expect(restored.account.relationViews).toEqual([relationView]);
    expect(shapes(restored.account.items)).toBe(shapes(state.items));
    expect(restored.account.boards.map((entry) => entry.revision)).toEqual([3, 3]);
    expect(restored.resources).toContainEqual({ kind: 'content', id: id(2), before: null, after: 2 });
    expect(restored.resources).toContainEqual({ kind: 'relation', id: id(30), before: null, after: 2 });
    expect(restored.inverse.fingerprint).toBe(contentUsageOf(restored.account, id(2)).fingerprint);
    const forged = applyDomainOperation(
      restored.account,
      { type: 'delete_content', contentId: id(2), expectedRevision: 2, fingerprint: '{"boards":[]}' },
      { now: later },
    );
    expect(forged.ok).toBe(false);
    if (!forged.ok) expect(forged.issues[0]?.message).toBe(canvasMessages.usageChanged);
    const deletedAgain = applyDomainOperation(restored.account, restored.inverse, { now: later });
    expect(deletedAgain.ok).toBe(true);
    if (!deletedAgain.ok) return;
    expect(deletedAgain.inverse.type).toBe('restore_deleted_content');
    if (deletedAgain.inverse.type !== 'restore_deleted_content') return;
    expect(deletedAgain.account.relations).toEqual([]);
    expect(deletedAgain.account.materials).toEqual([]);
    expect(deletedAgain.account.boards.map((entry) => entry.revision)).toEqual([4, 4]);
    expect(deletedAgain.inverse.content.id).toBe(id(2));
    const restoredAgain = applyDomainOperation(deletedAgain.account, deletedAgain.inverse, { now: later });
    expect(restoredAgain.ok).toBe(true);
    if (!restoredAgain.ok) return;
    expect(restoredAgain.account.contents.find((content) => content.id === id(2))?.revision).toBe(3);
    expect(restoredAgain.account.relations[0]?.revision).toBe(3);
    expect(restoredAgain.account.materials).toEqual([material]);
    expect(restoredAgain.account.boards.map((entry) => entry.revision)).toEqual([5, 5]);
    expect(shapes(restoredAgain.account.items)).toBe(shapes(state.items));
  });

  it('deletes and restores a board reference twice at the original ids', () => {
    const ref = {
      id: id(30),
      boardId: id(2),
      kind: 'board_ref' as const,
      targetBoardId: id(1),
      regionId: null,
      treeParentItemId: null,
      order: 0,
      position: { x: 12, y: 24 },
      size: { width: 80, height: 40 },
      display: 'compact' as const,
      style: null,
      collapsed: false,
      createdAt: at,
    };
    const state = account({
      boards: [board(1), board(2)],
      contents: [text(2, '留下')],
      items: [item(11, id(2)), item(21, id(2), { boardId: id(2), position: { x: 4, y: 6 } }), ref],
    });
    const deleted = applyDomainOperation(state, { type: 'delete_board', boardId: id(1), expectedRevision: 1 }, { now });
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.inverse.type).toBe('restore_deleted_board');
    if (deleted.inverse.type !== 'restore_deleted_board') return;
    expect(deleted.account.boards.map((entry) => entry.id)).toEqual([id(2)]);
    expect(deleted.account.boards[0]?.revision).toBe(2);
    expect(deleted.account.items.map((entry) => entry.id)).toEqual([id(21)]);
    const opened = openTombstone(null, 'board', id(1), id(90));
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(createIdConflict(deleted.account.boards.some((entry) => entry.id === id(1)), opened.tombstone)).toBe(true);
    const restored = applyDomainOperation(deleted.account, deleted.inverse, { now: later });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.inverse.type).toBe('delete_board');
    if (restored.inverse.type !== 'delete_board') return;
    expect(restored.account.boards.find((entry) => entry.id === id(1))?.revision).toBe(2);
    expect(restored.account.boards.find((entry) => entry.id === id(2))?.revision).toBe(3);
    expect(shapes(restored.account.items)).toBe(shapes(state.items));
    expect(restored.resources).toContainEqual({ kind: 'board', id: id(1), before: null, after: 2 });
    expect(restored.resources).toContainEqual({ kind: 'board', id: id(2), before: 2, after: 3 });
    expect(restored.inverse.expectedRevision).toBe(2);
    const deletedAgain = applyDomainOperation(restored.account, restored.inverse, { now: later });
    expect(deletedAgain.ok).toBe(true);
    if (!deletedAgain.ok) return;
    expect(deletedAgain.inverse.type).toBe('restore_deleted_board');
    if (deletedAgain.inverse.type !== 'restore_deleted_board') return;
    expect(deletedAgain.account.boards.map((entry) => entry.id)).toEqual([id(2)]);
    expect(deletedAgain.account.boards[0]?.revision).toBe(4);
    expect(deletedAgain.account.items.map((entry) => entry.id)).toEqual([id(21)]);
    expect(deletedAgain.resources).toContainEqual({ kind: 'board', id: id(1), before: 2, after: null });
    expect(deletedAgain.resources).toContainEqual({ kind: 'board', id: id(2), before: 3, after: 4 });
    const restoredAgain = applyDomainOperation(deletedAgain.account, deletedAgain.inverse, { now: later });
    expect(restoredAgain.ok).toBe(true);
    if (!restoredAgain.ok) return;
    expect(restoredAgain.account.boards.find((entry) => entry.id === id(1))?.revision).toBe(3);
    expect(restoredAgain.account.boards.find((entry) => entry.id === id(2))?.revision).toBe(5);
    expect(restoredAgain.account.items.find((entry) => entry.id === id(30))).toMatchObject({ position: { x: 12, y: 24 }, targetBoardId: id(1) });
    expect(shapes(restoredAgain.account.items)).toBe(shapes(state.items));
    expect(restoredAgain.resources).toContainEqual({ kind: 'board', id: id(1), before: null, after: 3 });
    expect(restoredAgain.resources).toContainEqual({ kind: 'board', id: id(2), before: 4, after: 5 });
    expect(restoredAgain.inverse).not.toHaveProperty('snapshot');
  });
});

describe('ordinary patch undo', () => {
  const doc = { type: 'doc' as const, content: [{ type: 'paragraph' as const, content: [{ type: 'text' as const, text: '笔记' }] }] };

  it('undoes a content patch only while canUndo and expectedRevision still match', () => {
    const state = account({ contents: [text(2)] });
    const operation = { type: 'patch_content' as const, contentId: id(2), expectedRevision: 1, title: '新标题' };
    const patched = applyDomainOperation(state, operation, { now });
    expect(patched.ok).toBe(true);
    if (!patched.ok) return;
    expect(patched.inverse.type).toBe('patch_content');
    if (patched.inverse.type !== 'patch_content') return;
    expect(patched.inverse).toEqual({ type: 'patch_content', contentId: id(2), expectedRevision: 2, title: '笔记' });
    expect(domainOperationSchema.parse(patched.inverse).type).toBe('patch_content');
    const entry = recorded(80, patched.label, operation, patched.inverse, patched.resources);
    expect(canUndo(patched.account, entry)).toBe(true);
    const stale = applyDomainOperation(patched.account, { ...patched.inverse, expectedRevision: 1 }, { now: later });
    expect(stale.ok).toBe(false);
    if (stale.ok) return;
    expect(stale.issues[0]?.code).toBe('conflict');
    expect(patched.account.contents[0]?.revision).toBe(2);
    const undone = applyDomainOperation(patched.account, patched.inverse, { now: later });
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.account.contents[0]).toMatchObject({ title: '笔记', revision: 3 });
    const again = applyDomainOperation(patched.account, { type: 'patch_content', contentId: id(2), expectedRevision: 2, summary: '又改' }, { now: later });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(canUndo(again.account, entry)).toBe(false);
    const late = applyDomainOperation(again.account, patched.inverse, { now: later });
    expect(late.ok).toBe(false);
  });

  it('undoes a relation patch with the same revision checks', () => {
    const state = account({
      contents: [text(2), text(3)],
      relations: [{ id: id(5), fromContentId: id(2), toContentId: id(3), label: '引出', description: '', revision: 1, createdAt: at, updatedAt: at }],
    });
    const patched = applyDomainOperation(state, { type: 'patch_relation', relationId: id(5), expectedRevision: 1, label: '改成' }, { now });
    expect(patched.ok).toBe(true);
    if (!patched.ok) return;
    expect(patched.inverse.type).toBe('patch_relation');
    if (patched.inverse.type !== 'patch_relation') return;
    expect(patched.inverse).toEqual({ type: 'patch_relation', relationId: id(5), expectedRevision: 2, label: '引出' });
    const entry = recorded(81, patched.label, { type: 'patch_relation', relationId: id(5), expectedRevision: 1, label: '改成' }, patched.inverse, patched.resources);
    expect(canUndo(patched.account, entry)).toBe(true);
    expect(applyDomainOperation(patched.account, { ...patched.inverse, expectedRevision: 1 }, { now: later }).ok).toBe(false);
    const undone = applyDomainOperation(patched.account, patched.inverse, { now: later });
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.account.relations[0]).toMatchObject({ label: '引出', revision: 3 });
    const moved = applyDomainOperation(patched.account, { type: 'patch_relation', relationId: id(5), expectedRevision: 2, description: '补充' }, { now: later });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(canUndo(moved.account, entry)).toBe(false);
  });

  it('creates a board and undoes a board patch by the previous title and appearance', () => {
    const created = applyDomainOperation(account({ boards: [] }), { type: 'create_board', id: id(8), title: '新画布' }, { now });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.inverse.type).toBe('delete_board');
    if (created.inverse.type !== 'delete_board') return;
    expect(created.account.boards[0]).toMatchObject({ title: '新画布', revision: 1, appearance: { background: 'warm' } });
    expect(created.inverse).toEqual({ type: 'delete_board', boardId: id(8), expectedRevision: 1 });
    expect(created.resources).toEqual([{ kind: 'board', id: id(8), before: null, after: 1 }]);
    const createEntry = recorded(82, created.label, { type: 'create_board', id: id(8), title: '新画布' }, created.inverse, created.resources);
    expect(canUndo(created.account, createEntry)).toBe(true);
    expect(applyDomainOperation(created.account, { ...created.inverse, expectedRevision: 2 }, { now: later }).ok).toBe(false);
    const titleOnly = applyDomainOperation(created.account, { type: 'patch_board', boardId: id(8), expectedRevision: 1, title: '改名' }, { now: later });
    expect(titleOnly.ok).toBe(true);
    if (!titleOnly.ok) return;
    expect(titleOnly.inverse.type).toBe('patch_board');
    if (titleOnly.inverse.type !== 'patch_board') return;
    expect(titleOnly.inverse).toEqual({ type: 'patch_board', boardId: id(8), expectedRevision: 2, title: '新画布' });
    expect(titleOnly.inverse).not.toHaveProperty('appearance');
    expect(canUndo(titleOnly.account, createEntry)).toBe(false);
    const patched = applyDomainOperation(
      created.account,
      { type: 'patch_board', boardId: id(8), expectedRevision: 1, title: '改名', appearance: { background: 'plain' } },
      { now: later },
    );
    expect(patched.ok).toBe(true);
    if (!patched.ok) return;
    expect(patched.inverse.type).toBe('patch_board');
    if (patched.inverse.type !== 'patch_board') return;
    expect(domainOperationSchema.parse(patched.inverse)).toEqual({
      type: 'patch_board',
      boardId: id(8),
      expectedRevision: 2,
      title: '新画布',
      appearance: { background: 'warm' },
    });
    const entry = recorded(83, patched.label, { type: 'patch_board', boardId: id(8), expectedRevision: 1, title: '改名', appearance: { background: 'plain' } }, patched.inverse, patched.resources);
    expect(canUndo(patched.account, entry)).toBe(true);
    expect(applyDomainOperation(patched.account, { ...patched.inverse, expectedRevision: 1 }, { now: later }).ok).toBe(false);
    const undone = applyDomainOperation(patched.account, patched.inverse, { now: later });
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.account.boards[0]).toMatchObject({ title: '新画布', appearance: { background: 'warm' }, revision: 3 });
    const removed = applyDomainOperation(created.account, created.inverse, { now: later });
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.account.boards).toEqual([]);
    expect(canUndo(removed.account, createEntry)).toBe(false);
  });

  it('undoes new content and material order with the revision the inverse names', () => {
    const created = applyDomainOperation(
      account({ boards: [] }),
      {
        type: 'create_content',
        content: { id: id(2), title: '笔记', summary: '', kind: 'text', payload: { doc }, template: null, attributes: {} },
      },
      { now },
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.inverse.type).toBe('delete_content');
    if (created.inverse.type !== 'delete_content') return;
    expect(created.account.contents[0]?.payload).toMatchObject({ plain: '笔记' });
    expect(created.inverse.expectedRevision).toBe(1);
    expect(created.inverse.fingerprint).toBe(contentUsageOf(created.account, id(2)).fingerprint);
    expect(domainOperationSchema.parse(created.inverse).type).toBe('delete_content');
    const entry = recorded(84, created.label, { type: 'create_content', content: { id: id(2), title: '笔记', summary: '', kind: 'text', payload: { doc }, template: null, attributes: {} } }, created.inverse, created.resources);
    expect(canUndo(created.account, entry)).toBe(true);
    expect(applyDomainOperation(created.account, { ...created.inverse, expectedRevision: 4 }, { now: later }).ok).toBe(false);
    const duplicate = applyDomainOperation(created.account, { type: 'create_content', content: { id: id(2), title: '笔记', summary: '', kind: 'text', payload: { doc }, template: null, attributes: {} } }, { now: later });
    expect(duplicate.ok).toBe(false);
    const removed = applyDomainOperation(created.account, created.inverse, { now: later });
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.account.contents).toEqual([]);

    const library = account({ contents: [text(2), text(3)] });
    const linked = applyDomainOperation(library, { type: 'put_content_materials', contentId: id(2), expectedRevision: 1, materialIds: [id(3)] }, { now });
    expect(linked.ok).toBe(true);
    if (!linked.ok) return;
    expect(linked.inverse.type).toBe('put_content_materials');
    if (linked.inverse.type !== 'put_content_materials') return;
    expect(linked.inverse).toEqual({ type: 'put_content_materials', contentId: id(2), expectedRevision: 2, materialIds: [] });
    const materialEntry = recorded(85, linked.label, { type: 'put_content_materials', contentId: id(2), expectedRevision: 1, materialIds: [id(3)] }, linked.inverse, linked.resources);
    expect(canUndo(linked.account, materialEntry)).toBe(true);
    expect(applyDomainOperation(linked.account, { ...linked.inverse, expectedRevision: 1 }, { now: later }).ok).toBe(false);
    const unlinked = applyDomainOperation(linked.account, linked.inverse, { now: later });
    expect(unlinked.ok).toBe(true);
    if (!unlinked.ok) return;
    expect(unlinked.account.materials).toEqual([]);
    expect(unlinked.account.contents.find((item) => item.id === id(2))?.revision).toBe(3);
    const bumped = applyDomainOperation(linked.account, { type: 'patch_content', contentId: id(2), expectedRevision: 2, title: '改过' }, { now: later });
    expect(bumped.ok).toBe(true);
    if (!bumped.ok) return;
    expect(canUndo(bumped.account, materialEntry)).toBe(false);
  });
});
