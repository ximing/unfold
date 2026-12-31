import {
  contentSummarySchema,
  historyRecordSchema,
  knowledgeRelationSchema,
  relationResponseSchema,
  type ContentSummary,
  type Tombstone,
} from '@unfold/dto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasApi } from './api.js';
import { ContentService } from './content.service.js';
import {
  TIME,
  boardRecord,
  commandResult,
  contentDetail,
  contentItem,
  contentSaved,
  emptyPatch,
  historyApplied,
  historyRecord,
  json,
  readBody,
  relation,
  snapshot,
  textContent,
  uuid,
} from './test-fixture.js';
import { writeViewport } from './viewport.js';
import { WorkspaceService } from './workspace.service.js';

const boardA = uuid(1);
const boardB = uuid(2);

function memoryStorage() {
  const memory = new Map<string, string>();
  const keys = () => [...memory.keys()];
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => { memory.set(key, value); },
    removeItem: (key: string) => { memory.delete(key); },
    key: (index: number) => keys()[index] ?? null,
    get length() { return memory.size; },
  });
  return memory;
}

function pair(fetchImpl: typeof fetch) {
  const api = new CanvasApi('test-client', fetchImpl);
  const contents = new ContentService(api);
  const workspace = new WorkspaceService(api, () => () => undefined, 'test-client');
  workspace.attach('ada', contents);
  return { contents, workspace };
}

function picture(id: string, title: string, revision = 1) {
  const contentId = uuid(id === boardA ? 11 : 12);
  return snapshot({
    board: boardRecord(id, title, revision),
    items: [contentItem({ id: uuid(id === boardA ? 21 : 22), boardId: id, contentId })],
    contents: [textContent(contentId, title, revision)],
  });
}

type Gate = {
  url: string;
  body: Record<string, unknown>;
  resolve: (response: Response) => void;
};

function gateAt(gates: Gate[], index: number): Promise<Gate> {
  return vi.waitFor(() => {
    const found = gates[index];
    if (!found) throw new Error(`第 ${index + 1} 个请求还没发出`);
    return found;
  });
}

describe('CanvasApi', () => {
  it('把 fetch 的 this 留在全局对象上', async () => {
    const fetchImpl = vi.fn(function (this: unknown) {
      expect(this).toBe(globalThis);
      return Promise.resolve(json({ items: [], nextCursor: null }));
    });
    const api = new CanvasApi('test-client', fetchImpl);
    const result = await api.listBoards();
    expect(result.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

describe('WorkspaceService', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('容器作为第一个参数时仍能读取画布列表', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/contents/')) return json({ error: { code: 'not_found', message: '没有这项内容' } }, 404);
      return json({ items: [], nextCursor: null });
    });
    vi.stubGlobal('fetch', fetchImpl);
    const contents = new ContentService({} as CanvasApi);
    const workspace = new WorkspaceService({} as CanvasApi, () => () => undefined, 'test-client');
    workspace.attach('ada', contents);
    await contents.refresh(uuid(90));
    await workspace.loadBoards();
    expect(workspace.listPhase).toBe('empty');
    expect(workspace.error).toBe('');
    expect(fetchImpl.mock.calls.map((call) => String(call[0]))).toEqual([
      expect.stringContaining(`/contents/${uuid(90)}`),
      expect.stringContaining('/boards'),
    ]);
  });

  it('慢的画布响应不会盖住后打开的画布', async () => {
    let release: ((response: Response) => void) | undefined;
    const { workspace } = pair(vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(boardA)) return new Promise<Response>((resolve) => { release = resolve; });
      return Promise.resolve(json(picture(boardB, '乙')));
    }));
    const pending = workspace.openBoard(boardA);
    await workspace.openBoard(boardB);
    release?.(json(picture(boardA, '甲')));
    await pending;
    expect(workspace.snapshot?.board.id).toBe(boardB);
    expect(workspace.snapshot?.board.title).toBe('乙');
  });

  it('一次手势只提交一条移动，撤销只提交历史 id', async () => {
    const historyId = uuid(30);
    const itemA = uuid(31);
    const itemB = uuid(32);
    const opened = snapshot({
      board: boardRecord(boardA),
      items: [
        contentItem({ id: itemA, boardId: boardA, contentId: uuid(33), x: 10 }),
        contentItem({ id: itemB, boardId: boardA, contentId: uuid(34), x: 80 }),
      ],
      contents: [textContent(uuid(33), '甲'), textContent(uuid(34), '乙')],
    });
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const { workspace } = pair(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      calls.push({ url, body });
      if (url.includes('/commands')) {
        return json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId }));
      }
      if (url.includes('/history/')) return json(historyApplied(boardA, uuid(35)));
      return json(opened);
    }));
    await workspace.openBoard(boardA);
    const gesture = 'gesture-1';
    workspace.stageMove(gesture, { id: itemA, position: { x: 12, y: 8 }, size: { width: 240, height: 140 } });
    workspace.stageMove(gesture, { id: itemB, position: { x: 90, y: 8 }, size: { width: 240, height: 140 } });
    await workspace.commitGesture(gesture);
    const commandCall = calls.find((call) => call.url.includes('/commands'));
    const command = commandCall?.body.command as { type?: string; items?: unknown[] };
    expect(calls.filter((call) => call.url.includes('/commands'))).toHaveLength(1);
    expect(command.type).toBe('move_resize');
    expect(command.items).toHaveLength(2);
    expect(commandCall?.body.snapshot).toBeUndefined();
    expect(workspace.undoSteps).toHaveLength(1);
    await workspace.undo();
    const apply = calls.find((call) => call.url.includes('/history/'));
    expect(apply?.url).toContain(`/api/canvas/history/${historyId}/apply`);
    expect(apply?.body).toEqual({ tombstoneRevision: null });
    expect(apply?.body.snapshot).toBeUndefined();
    expect(workspace.undoSteps).toHaveLength(0);
    expect(workspace.redoSteps).toHaveLength(1);
  });

  it('第 41 次已保存操作丢掉最早的历史', async () => {
    const opened = picture(boardA, '甲');
    const ids: string[] = [];
    const { workspace } = pair(vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = readBody(init);
      if (!body.mutationId) return json(opened);
      const historyId = uuid(200 + ids.length);
      ids.push(historyId);
      return json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId }));
    }));
    await workspace.openBoard(boardA);
    for (let index = 0; index < 41; index += 1) {
      const gesture = `g${index}`;
      workspace.stageMove(gesture, { id: opened.items[0]?.id ?? uuid(21), position: { x: index, y: 0 }, size: { width: 240, height: 140 } });
      await workspace.commitGesture(gesture);
    }
    expect(workspace.undoSteps).toHaveLength(40);
    expect(workspace.undoSteps[0]?.historyId).toBe(ids[1]);
    expect(workspace.undoSteps.at(-1)?.historyId).toBe(ids[40]);
  });

  it('关闭的删除凭据按 null 提交，打开的凭据带上修订', async () => {
    const opened = picture(boardA, '甲');
    const closed = tombstone(false);
    const open = tombstone(true);
    let mode: 'closed' | 'open' = 'closed';
    const calls: Record<string, unknown>[] = [];
    const { workspace } = pair(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      if (url.includes('/history/')) {
        calls.push(body);
        return json(historyApplied(boardA, uuid(80)));
      }
      if (!body.mutationId) return json(opened);
      return json(commandResult({
        snapshot: opened,
        mutationId: String(body.mutationId),
        historyId: mode === 'closed' ? uuid(81) : uuid(82),
        tombstone: mode === 'closed' ? closed : open,
      }));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'closed-gesture');
    expect(workspace.undoSteps[0]?.tombstoneRevision).toBeNull();
    await workspace.undo();
    expect(calls[0]).toEqual({ tombstoneRevision: null });
    mode = 'open';
    await moveOnce(workspace, 'open-gesture');
    expect(workspace.undoSteps.at(-1)?.tombstoneRevision).toBe(6);
    await workspace.undo();
    expect(calls[1]).toEqual({ tombstoneRevision: 6 });
  });

  it('改一个展示不会改另一个引用的位置，两条引用只留一条关系', async () => {
    const contentA = uuid(41);
    const contentB = uuid(42);
    const firstId = uuid(43);
    const secondId = uuid(44);
    const otherId = uuid(45);
    const opened = snapshot({
      board: boardRecord(boardA),
      items: [
        contentItem({ id: firstId, boardId: boardA, contentId: contentA, x: 10, display: 'summary' }),
        contentItem({ id: secondId, boardId: boardA, contentId: contentA, x: 300, display: 'summary', createdAt: '2026-11-24T00:00:01.000Z' }),
        contentItem({ id: otherId, boardId: boardA, contentId: contentB, x: 560 }),
      ],
      contents: [textContent(contentA, '甲'), textContent(contentB, '乙')],
      relations: [relation(uuid(46), contentA, contentB)],
    });
    const calls: Record<string, unknown>[] = [];
    const { workspace } = pair(vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = readBody(init);
      if (!body.command) return json(opened);
      calls.push(body.command as Record<string, unknown>);
      const next = snapshot({
        ...opened,
        items: opened.items.map((item) => item.id === secondId && item.kind === 'content' ? { ...item, display: 'full' as const } : item),
      });
      return json(commandResult({ snapshot: next, mutationId: String(body.mutationId), historyId: uuid(47) }));
    }));
    await workspace.openBoard(boardA);
    await workspace.present(secondId, 'full', 'card');
    expect(calls[0]).toEqual({ type: 'set_item_presentation', itemId: secondId, display: 'full', style: 'card' });
    const first = workspace.items.find((item) => item.id === firstId);
    const second = workspace.items.find((item) => item.id === secondId);
    expect(first && first.kind === 'content' ? first.display : '').toBe('summary');
    expect(first?.position).toEqual({ x: 10, y: 40 });
    expect(second && second.kind === 'content' ? second.display : '').toBe('full');
    expect(workspace.projections).toHaveLength(1);
  });

  it('别人的内容通知不覆盖本地草稿，自己的通知和已知操作不再请求', async () => {
    vi.useFakeTimers();
    const contentId = uuid(11);
    const opened = picture(boardA, '甲');
    const calls: string[] = [];
    let mutationId = '';
    const { contents, workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      calls.push(url);
      if (typeof body.mutationId === 'string') mutationId = body.mutationId;
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({
          snapshot: opened,
          mutationId: String(body.mutationId),
          historyId: uuid(90),
        })));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    contents.edit(contentId, { title: '草稿' });
    calls.length = 0;
    workspace.acceptLive({
      type: 'canvas_changed',
      resource: 'content',
      id: contentId,
      revision: 4,
      clientId: 'other-client',
      mutationId: null,
    });
    expect(contents.view(contentId)?.title).toBe('草稿');
    expect(workspace.remoteNote).toContain('草稿');
    expect(calls).toHaveLength(0);
    workspace.acceptLive({
      type: 'canvas_changed',
      resource: 'board',
      id: boardA,
      revision: 2,
      clientId: 'test-client',
      mutationId: null,
    });
    expect(calls).toHaveLength(0);
    const gesture = 'known';
    workspace.stageMove(gesture, { id: uuid(21), position: { x: 3, y: 4 }, size: { width: 240, height: 140 } });
    await workspace.commitGesture(gesture);
    expect(mutationId).not.toBe('');
    const sent = calls.length;
    workspace.acceptLive({
      type: 'canvas_changed',
      resource: 'board',
      id: boardA,
      revision: 3,
      clientId: 'other-client',
      mutationId,
    });
    expect(calls).toHaveLength(sent);
    workspace.attach(null, contents);
  });

  it('切换账号清空画布，并丢掉上一账号的视野', async () => {
    const memory = memoryStorage();
    const { contents, workspace } = pair(vi.fn(() => Promise.resolve(json(picture(boardA, '甲')))));
    writeViewport('ada', boardA, { x: 1, y: 2, zoom: 1 });
    await workspace.openBoard(boardA);
    expect(workspace.snapshot?.board.id).toBe(boardA);
    workspace.attach('bea', contents);
    expect(workspace.snapshot).toBeNull();
    expect(workspace.boards).toEqual([]);
    expect(workspace.undoSteps).toEqual([]);
    expect([...memory.keys()].some((key) => key.includes('ada'))).toBe(false);
  });

  it('排队命令在换页后仍发回原画布，旧响应不抢占当前快照', async () => {
    const gates: Gate[] = [];
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      if (url.includes('/commands')) {
        return new Promise<Response>((resolve) => {
          gates.push({ url, body, resolve });
        });
      }
      if (url.includes(boardB)) return Promise.resolve(json(picture(boardB, '乙')));
      return Promise.resolve(json(picture(boardA, '甲')));
    }));
    await workspace.openBoard(boardA);
    const first = workspace.present(uuid(21), 'full', 'card');
    const second = workspace.present(uuid(21), 'summary', null);
    const sent = await gateAt(gates, 0);
    expect(sent.url).toContain(`/boards/${boardA}/commands`);
    expect(gates).toHaveLength(1);
    await workspace.openBoard(boardB);
    expect(workspace.snapshot?.board.id).toBe(boardB);
    sent.resolve(json(commandResult({
      snapshot: picture(boardA, '甲', 2),
      mutationId: String(sent.body.mutationId),
      historyId: uuid(140),
    })));
    const next = await gateAt(gates, 1);
    expect(next.url).toContain(`/boards/${boardA}/commands`);
    expect(next.body.expectedRevision).toBe(2);
    expect(workspace.snapshot?.board.id).toBe(boardB);
    next.resolve(json(commandResult({
      snapshot: picture(boardA, '甲', 3),
      mutationId: String(next.body.mutationId),
      historyId: uuid(141),
    })));
    await first;
    await second;
    expect(workspace.snapshot?.board.title).toBe('乙');
    expect(workspace.undoSteps).toHaveLength(0);
    await workspace.openBoard(boardA);
    expect(workspace.snapshot?.board.id).toBe(boardA);
    expect(workspace.snapshot?.board.revision).toBe(3);
    expect(workspace.undoSteps.map((step) => step.historyId)).toEqual([uuid(140), uuid(141)]);
  });

  it('创建分组的第二步仍回到发起时的画布', async () => {
    const gates: Gate[] = [];
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      if (url.includes('/commands')) {
        return new Promise<Response>((resolve) => {
          gates.push({ url, body, resolve });
        });
      }
      if (url.includes(boardB)) return Promise.resolve(json(picture(boardB, '乙')));
      return Promise.resolve(json(picture(boardA, '甲')));
    }));
    await workspace.openBoard(boardA);
    const placing = workspace.placeRegion('free', { x: 8, y: 9 });
    const created = await gateAt(gates, 0);
    expect(created.url).toContain(`/boards/${boardA}/commands`);
    await workspace.openBoard(boardB);
    created.resolve(json(commandResult({
      snapshot: picture(boardA, '甲', 2),
      mutationId: String(created.body.mutationId),
      historyId: uuid(130),
    })));
    const grouped = await gateAt(gates, 1);
    expect(grouped.url).toContain(`/boards/${boardA}/commands`);
    expect(grouped.body.expectedRevision).toBe(2);
    expect(workspace.snapshot?.board.id).toBe(boardB);
    grouped.resolve(json(commandResult({
      snapshot: picture(boardA, '甲', 3),
      mutationId: String(grouped.body.mutationId),
      historyId: uuid(131),
    })));
    await placing;
    expect(workspace.snapshot?.board.title).toBe('乙');
  });

  it('失败后换页再重试，不会把命令发到当前画布', async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    let mode: 'ok' | 'conflict' | 'again' = 'ok';
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      calls.push({ url, body });
      if (url.includes('/commands')) {
        if (mode === 'conflict') return Promise.resolve(json({ error: { code: 'conflict', message: '修订冲突' } }, 409));
        const revision = mode === 'again' ? 4 : 2;
        return Promise.resolve(json(commandResult({
          snapshot: picture(boardA, '甲', revision),
          mutationId: String(body.mutationId),
          historyId: mode === 'again' ? uuid(161) : uuid(160),
        })));
      }
      if (url.includes('/history/')) return Promise.resolve(json(historyApplied(boardA, uuid(162))));
      if (url.includes(boardB)) return Promise.resolve(json(picture(boardB, '乙')));
      return Promise.resolve(json(picture(boardA, '甲')));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'before-fail');
    mode = 'conflict';
    await workspace.present(uuid(21), 'full', 'card');
    expect(workspace.retryMessage).toBe('修订冲突');
    const beforeUndo = calls.filter((call) => call.url.includes('/history/')).length;
    await workspace.undo();
    expect(calls.filter((call) => call.url.includes('/history/'))).toHaveLength(beforeUndo);
    expect(workspace.undoSteps).toHaveLength(1);
    const commandsBefore = calls.filter((call) => call.url.includes('/commands')).length;
    await workspace.openBoard(boardB);
    expect(workspace.snapshot?.board.id).toBe(boardB);
    expect(workspace.retryMessage).toBe('');
    await workspace.retryBoard();
    expect(calls.filter((call) => call.url.includes('/commands'))).toHaveLength(commandsBefore);
    expect(workspace.snapshot?.board.title).toBe('乙');
    mode = 'again';
    await workspace.openBoard(boardA);
    expect(workspace.retryMessage).toBe('修订冲突');
    const firstMutation = calls.find((call) => call.url.includes('/commands') && call.body.command)?.body.mutationId;
    await workspace.retryBoard();
    const retried = calls.filter((call) => call.url.includes('/commands')).at(-1);
    expect(retried?.url).toContain(`/boards/${boardA}/commands`);
    expect(retried?.body.mutationId).not.toBe(firstMutation);
    expect(workspace.snapshot?.board.id).toBe(boardA);
    expect(workspace.retryMessage).toBe('');
  });

  it('普通失败换页后不重试，回到原画布仍用原来的 mutationId', async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    let fail = true;
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      calls.push({ url, body });
      if (url.includes('/commands')) {
        if (fail) return Promise.resolve(json({ error: { code: 'invalid_body', message: '没写上' } }, 400));
        return Promise.resolve(json(commandResult({
          snapshot: picture(boardA, '甲', 2),
          mutationId: String(body.mutationId),
          historyId: uuid(163),
        })));
      }
      if (url.includes(boardB)) return Promise.resolve(json(picture(boardB, '乙')));
      return Promise.resolve(json(picture(boardA, '甲')));
    }));
    await workspace.openBoard(boardA);
    await workspace.present(uuid(21), 'full', 'card');
    const mutationId = calls.find((call) => call.url.includes('/commands'))?.body.mutationId;
    const sent = calls.filter((call) => call.url.includes('/commands')).length;
    await workspace.openBoard(boardB);
    await workspace.retryBoard();
    expect(calls.filter((call) => call.url.includes('/commands'))).toHaveLength(sent);
    expect(workspace.snapshot?.board.id).toBe(boardB);
    fail = false;
    await workspace.openBoard(boardA);
    expect(workspace.retryMessage).toBe('没写上');
    await workspace.retryBoard();
    const retried = calls.filter((call) => call.url.includes('/commands')).at(-1);
    expect(retried?.url).toContain(`/boards/${boardA}/commands`);
    expect(retried?.body.mutationId).toBe(mutationId);
  });

  it('上传途中换画布后，放置仍回到发起的画布', async () => {
    let releaseUpload: ((response: Response) => void) | undefined;
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      calls.push({ url, body });
      if (url.endsWith('/assets')) return new Promise<Response>((resolve) => { releaseUpload = resolve; });
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({
          snapshot: picture(boardA, '甲', 2),
          mutationId: String(body.mutationId),
          historyId: uuid(120),
        })));
      }
      if (url.includes(boardB)) return Promise.resolve(json(picture(boardB, '乙')));
      return Promise.resolve(json(picture(boardA, '甲')));
    }));
    await workspace.openBoard(boardA);
    const file = new File([Uint8Array.from([1, 2, 3])], '图.png', { type: 'image/png' });
    const placing = workspace.placeImage(file, { x: 12, y: 16 });
    await vi.waitFor(() => {
      if (!releaseUpload) throw new Error('上传还没发出');
    });
    await workspace.openBoard(boardB);
    expect(workspace.snapshot?.board.id).toBe(boardB);
    releaseUpload?.(json({
      asset: { id: uuid(121), mime: 'image/png', byteSize: 3, createdAt: '2026-11-24T00:00:00.000Z' },
    }, 201));
    await placing;
    const command = calls.find((call) => call.url.includes('/commands'));
    expect(command?.url).toContain(`/boards/${boardA}/commands`);
    expect(workspace.snapshot?.board.id).toBe(boardB);
    expect(workspace.snapshot?.board.title).toBe('乙');
    expect(workspace.saveState).toBe('idle');
  });

  it('连续两次撤销串行，第二次用新的栈顶', async () => {
    const opened = picture(boardA, '甲');
    const ids = [uuid(150), uuid(151)];
    let commands = 0;
    const gates: Gate[] = [];
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      if (url.includes('/history/')) {
        return new Promise<Response>((resolve) => {
          gates.push({ url, body, resolve });
        });
      }
      if (url.includes('/commands')) {
        const historyId = ids[commands] ?? uuid(152);
        commands += 1;
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId })));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'undo-a');
    await moveOnce(workspace, 'undo-b');
    const first = workspace.undo();
    const second = workspace.undo();
    const applyFirst = await gateAt(gates, 0);
    expect(gates).toHaveLength(1);
    expect(applyFirst.url).toContain(`/history/${ids[1]}/apply`);
    applyFirst.resolve(json(historyApplied(boardA, uuid(153))));
    const applySecond = await gateAt(gates, 1);
    expect(applySecond.url).toContain(`/history/${ids[0]}/apply`);
    applySecond.resolve(json(historyApplied(boardA, uuid(154))));
    await first;
    await second;
    expect(workspace.undoSteps).toHaveLength(0);
    expect(workspace.redoSteps).toHaveLength(2);
  });

  it('撤销失败不移动栈，飞行中的下一次不会抢先发出', async () => {
    const opened = picture(boardA, '甲');
    const historyId = uuid(155);
    const gates: Gate[] = [];
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      if (url.includes('/history/')) {
        return new Promise<Response>((resolve) => {
          gates.push({ url, body, resolve });
        });
      }
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId })));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'once');
    const first = workspace.undo();
    const second = workspace.undo();
    const failed = await gateAt(gates, 0);
    expect(gates).toHaveLength(1);
    expect(failed.url).toContain(`/history/${historyId}/apply`);
    failed.resolve(json({ error: { code: 'invalid_body', message: '没撤成' } }, 400));
    const again = await gateAt(gates, 1);
    expect(again.url).toContain(`/history/${historyId}/apply`);
    expect(workspace.undoSteps).toHaveLength(1);
    again.resolve(json(historyApplied(boardA, uuid(156))));
    await first;
    await second;
    expect(workspace.undoSteps).toHaveLength(0);
    expect(workspace.redoSteps).toHaveLength(1);
  });

  it('撤销尚未完成时的重做等待它，并提交返回的历史', async () => {
    const opened = picture(boardA, '甲');
    const historyId = uuid(170);
    const returned = uuid(171);
    const gates: Gate[] = [];
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      if (url.includes('/history/')) {
        return new Promise<Response>((resolve) => {
          gates.push({ url, body, resolve });
        });
      }
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId })));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'redo-source');
    const undoing = workspace.undo();
    const redoing = workspace.redo();
    const applyUndo = await gateAt(gates, 0);
    expect(gates).toHaveLength(1);
    expect(applyUndo.url).toContain(`/history/${historyId}/apply`);
    applyUndo.resolve(json(historyApplied(boardA, returned)));
    const applyRedo = await gateAt(gates, 1);
    expect(applyRedo.url).toContain(`/history/${returned}/apply`);
    expect(applyRedo.body).toEqual({ tombstoneRevision: null });
    applyRedo.resolve(json(historyApplied(boardA, uuid(172))));
    await undoing;
    await redoing;
    expect(workspace.undoSteps).toHaveLength(1);
    expect(workspace.redoSteps).toHaveLength(0);
  });

  it('保存进行中的撤销等保存结束，撤销的是这次保存', async () => {
    const opened = picture(boardA, '甲');
    const older = uuid(180);
    const saved = uuid(181);
    let releaseSave: ((response: Response) => void) | undefined;
    const historyUrls: string[] = [];
    const { contents, workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      if (url.includes('/history/')) {
        historyUrls.push(url);
        return Promise.resolve(json(historyApplied(boardA, uuid(182))));
      }
      if ((init?.method ?? 'GET') === 'PATCH') {
        return new Promise<Response>((resolve) => { releaseSave = resolve; });
      }
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId: older })));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'older');
    contents.edit(uuid(11), { title: '新标题' });
    const saving = contents.flush(uuid(11));
    await vi.waitFor(() => {
      if (!releaseSave) throw new Error('保存还没发出');
    });
    const undoing = workspace.undo();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(historyUrls).toHaveLength(0);
    releaseSave?.(json(contentSaved(textContent(uuid(11), '新标题', 2), boardA, saved)));
    await saving;
    await undoing;
    expect(historyUrls).toEqual([expect.stringContaining(`/history/${saved}/apply`)]);
  });

  it('有冲突草稿时不撤销，草稿和历史栈保持原样', async () => {
    const opened = picture(boardA, '甲');
    const historyId = uuid(190);
    const historyUrls: string[] = [];
    const { contents, workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      if (url.includes('/history/')) {
        historyUrls.push(url);
        return Promise.resolve(json(historyApplied(boardA, uuid(191))));
      }
      if ((init?.method ?? 'GET') === 'PATCH') {
        return Promise.resolve(json({ error: { code: 'conflict', message: '修订冲突' } }, 409));
      }
      if (url.includes(`/contents/${uuid(11)}`)) {
        return Promise.resolve(json(contentDetail(textContent(uuid(11), '服务端标题', 5))));
      }
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId })));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'kept');
    contents.edit(uuid(11), { title: '草稿' });
    await contents.flush(uuid(11));
    expect(contents.conflictOf(uuid(11))?.title).toBe('服务端标题');
    await workspace.undo();
    expect(historyUrls).toHaveLength(0);
    expect(contents.view(uuid(11))?.title).toBe('草稿');
    expect(workspace.undoSteps.map((step) => step.historyId)).toEqual([historyId]);
  });

  it('第一条失败后，后面的命令留着且不盖住失败，重试后各发一次', async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    let resume = false;
    let sent = 0;
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      calls.push({ url, body });
      if (url.includes('/commands')) {
        if (!resume) {
          const index = calls.filter((call) => call.url.includes('/commands')).length;
          if (index === 1) return Promise.resolve(json({ error: { code: 'internal', message: '没放下' } }, 500));
          return Promise.resolve(json({ error: { code: 'invalid_body', message: '后一步坏了' } }, 400));
        }
        sent += 1;
        return Promise.resolve(json(commandResult({
          snapshot: picture(boardA, '甲', 1 + sent),
          mutationId: String(body.mutationId),
          historyId: uuid(220 + sent),
        })));
      }
      return Promise.resolve(json(picture(boardA, '甲')));
    }));
    await workspace.openBoard(boardA);
    await workspace.present(uuid(21), 'full', 'card');
    await workspace.present(uuid(21), 'compact', 'sticky');
    const failed = calls.filter((call) => call.url.includes('/commands'));
    expect(failed).toHaveLength(1);
    expect(workspace.retryMessage).toBe('没放下');
    expect(workspace.remoteNote).toBe('这次操作还没成功，后面的 1 步先留着。');
    resume = true;
    await workspace.retryBoard();
    const posts = calls.filter((call) => call.url.includes('/commands'));
    expect(posts).toHaveLength(3);
    expect(posts[1]?.body).toEqual(posts[0]?.body);
    expect(posts[2]?.body.mutationId).not.toBe(posts[0]?.body.mutationId);
    expect((posts[2]?.body.command as { display?: string }).display).toBe('compact');
    expect(posts.filter((call) => (call.body.command as { display?: string }).display === 'compact')).toHaveLength(1);
    expect(workspace.retryMessage).toBe('');
  });

  it('区域创建失败不会被分组错误替换，重试成功后才分组', async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    let resume = false;
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      calls.push({ url, body });
      if (url.includes('/commands')) {
        const command = body.command as { type?: string };
        if (command.type === 'group' && !resume) {
          return Promise.resolve(json({ error: { code: 'invalid_body', message: '分组失败' } }, 400));
        }
        if (command.type === 'create_content_and_place' && !resume) {
          return Promise.resolve(json({ error: { code: 'internal', message: '区域没建成' } }, 500));
        }
        const revision = command.type === 'group' ? 3 : 2;
        return Promise.resolve(json(commandResult({
          snapshot: picture(boardA, '甲', revision),
          mutationId: String(body.mutationId),
          historyId: command.type === 'group' ? uuid(231) : uuid(230),
        })));
      }
      return Promise.resolve(json(picture(boardA, '甲')));
    }));
    await workspace.openBoard(boardA);
    await workspace.placeRegion('free', { x: 8, y: 9 });
    const before = calls.filter((call) => call.url.includes('/commands'));
    expect(before).toHaveLength(1);
    expect(before[0]?.body.command).toMatchObject({ type: 'create_content_and_place' });
    expect(workspace.retryMessage).toBe('区域没建成');
    resume = true;
    await workspace.retryBoard();
    const posts = calls.filter((call) => call.url.includes('/commands'));
    expect(posts).toHaveLength(3);
    expect(posts[1]?.body).toEqual(posts[0]?.body);
    expect(posts[2]?.body.command).toMatchObject({ type: 'group' });
    expect(posts[2]?.body.expectedRevision).toBe(2);
    expect(posts.filter((call) => (call.body.command as { type?: string }).type === 'group')).toHaveLength(1);
    expect(workspace.retryMessage).toBe('');
  });

  it('放弃失败操作时丢掉排在后面的步骤，并说明步数', async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    let fail = true;
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      calls.push({ url, body });
      if (url.includes('/commands')) {
        if (fail) return Promise.resolve(json({ error: { code: 'internal', message: '没放下' } }, 500));
        return Promise.resolve(json(commandResult({
          snapshot: picture(boardA, '甲', 2),
          mutationId: String(body.mutationId),
          historyId: uuid(240),
        })));
      }
      return Promise.resolve(json(picture(boardA, '甲')));
    }));
    await workspace.openBoard(boardA);
    await workspace.present(uuid(21), 'full', 'card');
    await workspace.present(uuid(21), 'compact', 'sticky');
    expect(calls.filter((call) => call.url.includes('/commands'))).toHaveLength(1);
    workspace.discardRetry();
    expect(workspace.retryMessage).toBe('');
    expect(workspace.remoteNote).toBe('已放弃这次操作，以及排在后面的 1 步。');
    fail = false;
    await workspace.present(uuid(21), 'summary', null);
    const posts = calls.filter((call) => call.url.includes('/commands'));
    expect(posts).toHaveLength(2);
    expect(posts[1]?.body.command).toMatchObject({ display: 'summary' });
    expect(posts.filter((call) => (call.body.command as { display?: string }).display === 'compact')).toHaveLength(0);
  });

  it('响应丢失后重试仍发送原请求，并收下重放结果', async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      const path = url.split('?')[0] ?? url;
      if ((init?.method ?? 'GET') === 'GET' && path.endsWith('/api/canvas/boards')) {
        return Promise.resolve(json({ items: [boardRecord(boardA, '甲', 5)], nextCursor: null }));
      }
      if (url.includes('/commands')) {
        calls.push({ url, body });
        if (calls.length === 1) return Promise.reject(new Error('offline'));
        const first = calls[0]?.body;
        if (body.expectedRevision !== first?.expectedRevision || body.mutationId !== first?.mutationId) {
          return Promise.resolve(json({ error: { code: 'conflict', message: '请求对不上' } }, 409));
        }
        return Promise.resolve(json(commandResult({
          snapshot: picture(boardA, '甲', 5),
          mutationId: String(body.mutationId),
          historyId: uuid(250),
          replayed: true,
        })));
      }
      return Promise.resolve(json(picture(boardA, '甲')));
    }));
    await workspace.openBoard(boardA);
    await workspace.present(uuid(21), 'full', 'card');
    expect(calls).toHaveLength(1);
    expect(workspace.retryMessage).toBe('网络没有连上');
    await workspace.loadBoards();
    expect(workspace.boards.find((item) => item.id === boardA)?.revision).toBe(5);
    await workspace.retryBoard();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body).toEqual(calls[0]?.body);
    expect(calls[1]?.body.expectedRevision).toBe(1);
    expect(workspace.snapshot?.board.revision).toBe(5);
    expect(workspace.undoSteps).toHaveLength(1);
    expect(workspace.retryMessage).toBe('');
  });

  it('正文保存 500 时不撤销', async () => {
    const opened = picture(boardA, '甲');
    const historyId = uuid(260);
    const historyUrls: string[] = [];
    const { contents, workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      if (url.includes('/history/')) {
        historyUrls.push(url);
        return Promise.resolve(json(historyApplied(boardA, uuid(261))));
      }
      if ((init?.method ?? 'GET') === 'PATCH') {
        return Promise.resolve(json({ error: { code: 'internal', message: '正文没写上' } }, 500));
      }
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId })));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'kept-500');
    contents.edit(uuid(11), { title: '草稿' });
    await contents.flush(uuid(11));
    expect(contents.hasConflict()).toBe(false);
    expect(contents.dirty()).toBe(true);
    expect(contents.saveState).toBe('failed');
    expect(contents.error).toBe('正文没写上');
    await workspace.undo();
    expect(historyUrls).toHaveLength(0);
    expect(contents.view(uuid(11))?.title).toBe('草稿');
    expect(contents.error).toBe('正文没写上');
    expect(contents.saveState).toBe('failed');
    expect(workspace.undoSteps.map((step) => step.historyId)).toEqual([historyId]);
  });

  it('正文保存断网时不撤销', async () => {
    const opened = picture(boardA, '甲');
    const historyId = uuid(270);
    const historyUrls: string[] = [];
    const { contents, workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      if (url.includes('/history/')) {
        historyUrls.push(url);
        return Promise.resolve(json(historyApplied(boardA, uuid(271))));
      }
      if ((init?.method ?? 'GET') === 'PATCH') return Promise.reject(new Error('offline'));
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId })));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'kept-offline');
    contents.edit(uuid(11), { title: '草稿' });
    await contents.flush(uuid(11));
    expect(contents.hasConflict()).toBe(false);
    expect(contents.error).toBe('网络没有连上');
    await workspace.undo();
    expect(historyUrls).toHaveLength(0);
    expect(contents.view(uuid(11))?.title).toBe('草稿');
    expect(contents.error).toBe('网络没有连上');
    expect(contents.saveState).toBe('failed');
    expect(workspace.undoSteps.map((step) => step.historyId)).toEqual([historyId]);
  });

  it('正文 409 且详情失败时不撤销', async () => {
    const opened = picture(boardA, '甲');
    const historyId = uuid(280);
    const historyUrls: string[] = [];
    const { contents, workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      if (url.includes('/history/')) {
        historyUrls.push(url);
        return Promise.resolve(json(historyApplied(boardA, uuid(281))));
      }
      if ((init?.method ?? 'GET') === 'PATCH') {
        return Promise.resolve(json({ error: { code: 'conflict', message: '修订冲突' } }, 409));
      }
      if (url.includes(`/contents/${uuid(11)}`)) {
        return Promise.resolve(json({ error: { code: 'internal', message: '正文没读到' } }, 500));
      }
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId })));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'kept-detail');
    contents.edit(uuid(11), { title: '草稿' });
    await contents.flush(uuid(11));
    expect(contents.hasConflict()).toBe(false);
    expect(contents.dirty()).toBe(true);
    expect(contents.saveState).toBe('conflict');
    expect(contents.error).toBe('修订冲突');
    await workspace.undo();
    expect(historyUrls).toHaveLength(0);
    expect(contents.view(uuid(11))?.title).toBe('草稿');
    expect(contents.error).toBe('修订冲突');
    expect(contents.saveState).toBe('conflict');
    expect(contents.conflictOf(uuid(11))).toBeNull();
    expect(workspace.undoSteps.map((step) => step.historyId)).toEqual([historyId]);
  });
});

function tombstone(open: boolean): Tombstone {
  return {
    resourceKind: 'board',
    resourceId: boardA,
    revision: 6,
    historyId: uuid(83),
    open,
  };
}

async function moveOnce(workspace: WorkspaceService, gesture: string): Promise<void> {
  workspace.stageMove(gesture, { id: uuid(21), position: { x: 4, y: 5 }, size: { width: 240, height: 140 } });
  await workspace.commitGesture(gesture);
}

function summary(id: string, title: string, placed = false): ContentSummary {
  return contentSummarySchema.parse({
    id,
    title,
    summary: '',
    kind: 'text',
    template: null,
    revision: 1,
    updatedAt: TIME,
    placed,
    excerpt: '',
  });
}

function renamed(base: ReturnType<typeof relation>, label: string, revision: number) {
  return knowledgeRelationSchema.parse({ ...base, label, revision });
}

function relationSaved(next: ReturnType<typeof relation>, historyId: string) {
  return relationResponseSchema.parse({
    relation: next,
    view: null,
    history: historyRecordSchema.parse({
      ...historyRecord(historyId, boardA),
      resources: [{ kind: 'relation', id: next.id, before: Math.max(0, next.revision - 1), after: next.revision }],
      patch: { ...emptyPatch(), upsertRelations: [next] },
    }),
    tombstone: null,
    affectedBoardIds: [],
  });
}

describe('关系草稿和内容分页', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('再次定位同一项会增加序号', () => {
    const { workspace } = pair(vi.fn(async () => json({ items: [], nextCursor: null })));
    workspace.focus(uuid(21));
    const first = workspace.focusSeq;
    workspace.focus(uuid(21));
    expect(workspace.focusItemId).toBe(uuid(21));
    expect(workspace.focusSeq).toBe(first + 1);
    workspace.focus(null);
    expect(workspace.focusSeq).toBe(0);
    expect(workspace.focusItemId).toBeNull();
  });

  it('旧的关系保存成功不会盖住后一次输入', async () => {
    const rel = relation(uuid(3), uuid(11), uuid(12));
    const opened = snapshot({
      board: boardRecord(boardA, '甲'),
      items: [contentItem({ id: uuid(21), boardId: boardA, contentId: uuid(11) })],
      contents: [textContent(uuid(11), '甲'), textContent(uuid(12), '乙')],
      relations: [rel],
    });
    const calls: Record<string, unknown>[] = [];
    let release: ((response: Response) => void) | undefined;
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/snapshot')) return Promise.resolve(json(opened));
      if ((init?.method ?? 'GET') === 'PATCH') {
        calls.push(readBody(init));
        if (calls.length === 1) return new Promise<Response>((resolve) => { release = resolve; });
        return Promise.resolve(json(relationSaved(renamed(rel, '第二次', 3), uuid(52))));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    workspace.editRelationText(rel.id, { label: '第一次' });
    const pending = workspace.flushRelation(rel.id);
    await vi.waitFor(() => {
      if (!release) throw new Error('关系保存还没发出');
    });
    workspace.editRelationText(rel.id, { label: '第二次' });
    release?.(json(relationSaved(renamed(rel, '第一次', 2), uuid(51))));
    await pending;
    expect(workspace.relationText(rel.id)?.label).toBe('第二次');
    expect(workspace.relationText(rel.id)?.dirty).toBe(true);
    expect(workspace.boardSnapshot(boardA)?.relations.find((item) => item.id === rel.id)?.revision).toBe(2);
    await workspace.flushRelation(rel.id);
    expect(calls[1]).toMatchObject({ expectedRevision: 2, label: '第二次' });
  });

  it('切到另一条关系时保留失败草稿', async () => {
    const first = relation(uuid(3), uuid(11), uuid(12));
    const second = relation(uuid(4), uuid(12), uuid(11));
    const opened = snapshot({
      board: boardRecord(boardA, '甲'),
      items: [contentItem({ id: uuid(21), boardId: boardA, contentId: uuid(11) })],
      contents: [textContent(uuid(11), '甲'), textContent(uuid(12), '乙')],
      relations: [first, second],
    });
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if ((init?.method ?? 'GET') === 'PATCH') {
        return Promise.resolve(json({ error: { code: 'internal', message: '保存失败' } }, 500));
      }
      return Promise.resolve(json(url.includes('/snapshot') ? opened : opened));
    }));
    await workspace.openBoard(boardA);
    workspace.editRelationText(first.id, { label: '甲失败' });
    await workspace.flushRelation(first.id);
    workspace.editRelationText(second.id, { label: '乙还在' });
    expect(workspace.relationText(first.id)).toMatchObject({ label: '甲失败', failed: true, error: '保存失败' });
    expect(workspace.relationText(second.id)?.label).toBe('乙还在');
    expect(workspace.relationText(second.id)?.failed).toBe(false);
  });

  it('退出登录后，迟到的关系响应不写进新账号', async () => {
    const rel = relation(uuid(3), uuid(11), uuid(12));
    const opened = snapshot({
      board: boardRecord(boardA, '甲'),
      items: [contentItem({ id: uuid(21), boardId: boardA, contentId: uuid(11) })],
      contents: [textContent(uuid(11), '甲'), textContent(uuid(12), '乙')],
      relations: [rel],
    });
    let release: ((response: Response) => void) | undefined;
    const { workspace, contents } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'PATCH') return new Promise<Response>((resolve) => { release = resolve; });
      return Promise.resolve(json(String(input).includes(boardB) ? picture(boardB, '乙') : opened));
    }));
    await workspace.openBoard(boardA);
    workspace.editRelationText(rel.id, { label: '旧账号' });
    const pending = workspace.flushRelation(rel.id);
    await vi.waitFor(() => {
      if (!release) throw new Error('关系保存还没发出');
    });
    workspace.attach('bea', contents);
    release?.(json(relationSaved(renamed(rel, '旧账号', 2), uuid(53))));
    await pending;
    expect(workspace.account).toBe('bea');
    expect(workspace.snapshot).toBeNull();
    expect(workspace.boards).toEqual([]);
    expect(workspace.undoSteps).toEqual([]);
    expect(workspace.relationTick).toBe(0);
    expect(workspace.relationText(rel.id)).toBeNull();
    await workspace.openBoard(boardA);
    expect(workspace.undoSteps).toEqual([]);
  });

  it('同账号换画布后，关系保存只改发起的那一块', async () => {
    const rel = relation(uuid(3), uuid(11), uuid(12));
    const opened = snapshot({
      board: boardRecord(boardA, '甲'),
      items: [contentItem({ id: uuid(21), boardId: boardA, contentId: uuid(11) })],
      contents: [textContent(uuid(11), '甲'), textContent(uuid(12), '乙')],
      relations: [rel],
    });
    let release: ((response: Response) => void) | undefined;
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if ((init?.method ?? 'GET') === 'PATCH') return new Promise<Response>((resolve) => { release = resolve; });
      if (url.includes(boardB)) return Promise.resolve(json(picture(boardB, '乙')));
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    workspace.editRelationText(rel.id, { label: '留在甲' });
    const pending = workspace.flushRelation(rel.id);
    await vi.waitFor(() => {
      if (!release) throw new Error('关系保存还没发出');
    });
    await workspace.openBoard(boardB);
    release?.(json(relationSaved(renamed(rel, '留在甲', 2), uuid(54))));
    await pending;
    expect(workspace.snapshot?.board.id).toBe(boardB);
    expect(workspace.snapshot?.relations ?? []).toEqual([]);
    expect(workspace.undoSteps).toEqual([]);
    expect(workspace.boardSnapshot(boardA)?.relations.find((item) => item.id === rel.id)?.label).toBe('留在甲');
  });

  it('内容库和未放置都能翻到末页并引用', async () => {
    const first = summary(uuid(41), '首页');
    const last = summary(uuid(42), '末页');
    const hidden = summary(uuid(43), '未放置末页');
    const commands: Record<string, unknown>[] = [];
    const opened = picture(boardA, '甲');
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/snapshot')) return Promise.resolve(json(opened));
      if (url.includes('/commands') && method === 'POST') {
        const body = readBody(init);
        commands.push(body);
        return Promise.resolve(json(commandResult({
          snapshot: opened,
          mutationId: String(body.mutationId),
          historyId: uuid(80),
        })));
      }
      if (/\/contents\/[0-9a-f-]{36}$/i.test(url.split('?')[0] ?? url)) {
        const id = url.split('/').pop()?.split('?')[0] ?? uuid(42);
        return Promise.resolve(json(contentDetail(textContent(id, '末页'))));
      }
      if (url.includes('unplaced=true')) {
        if (url.includes('cursor=')) return Promise.resolve(json({ items: [hidden], nextCursor: null }));
        return Promise.resolve(json({ items: [summary(uuid(44), '未放置首页')], nextCursor: 'u-next' }));
      }
      if (url.includes('/contents')) {
        if (url.includes('cursor=')) return Promise.resolve(json({ items: [last, first], nextCursor: null }));
        return Promise.resolve(json({ items: [first], nextCursor: 'c-next' }));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await workspace.loadLibrary();
    expect(workspace.library.map((item) => item.id)).toEqual([first.id]);
    await workspace.loadMoreLibrary();
    expect(workspace.library.map((item) => item.id)).toEqual([first.id, last.id]);
    expect(workspace.libraryCursor).toBeNull();
    await workspace.loadMoreLibrary();
    await workspace.placeOnBoard(boardA, last.id, { x: 140, y: 140 });
    expect(commands.at(-1)?.command).toMatchObject({ type: 'place_content', item: { contentId: last.id } });

    await workspace.loadUnplaced();
    expect(workspace.unplaced.map((item) => item.id)).toEqual([uuid(44)]);
    await workspace.loadMoreUnplaced();
    expect(workspace.unplaced.map((item) => item.id)).toEqual([uuid(44), hidden.id]);
  });

  it('新的列表会丢掉还没回来的旧一页', async () => {
    const older = summary(uuid(45), '旧页');
    const newer = summary(uuid(46), '新页');
    let release: ((response: Response) => void) | undefined;
    let lists = 0;
    const { workspace } = pair(vi.fn(() => {
      lists += 1;
      if (lists === 1) return new Promise<Response>((resolve) => { release = resolve; });
      return Promise.resolve(json({ items: [newer], nextCursor: null }));
    }));
    const first = workspace.loadLibrary();
    await vi.waitFor(() => {
      if (!release) throw new Error('第一页还没发出');
    });
    await workspace.loadLibrary();
    release?.(json({ items: [older], nextCursor: 'stale' }));
    await first;
    expect(workspace.library.map((item) => item.id)).toEqual([newer.id]);
    expect(workspace.libraryCursor).toBeNull();
    expect(workspace.libraryLoading).toBe(false);
  });

  it('账号切换后，迟到的内容页不写进新账号', async () => {
    const older = summary(uuid(47), '旧账号');
    let release: ((response: Response) => void) | undefined;
    const { workspace, contents } = pair(vi.fn(() => new Promise<Response>((resolve) => { release = resolve; })));
    const pending = workspace.loadLibrary();
    await vi.waitFor(() => {
      if (!release) throw new Error('内容页还没发出');
    });
    workspace.attach('bea', contents);
    release?.(json({ items: [older], nextCursor: 'gone' }));
    await pending;
    expect(workspace.library).toEqual([]);
    expect(workspace.libraryCursor).toBeNull();
    expect(workspace.libraryLoading).toBe(false);
    expect(workspace.unplaced).toEqual([]);
  });
});

function relationBoard() {
  const rel = relation(uuid(3), uuid(11), uuid(12));
  const opened = snapshot({
    board: boardRecord(boardA, '甲'),
    items: [contentItem({ id: uuid(21), boardId: boardA, contentId: uuid(11) })],
    contents: [textContent(uuid(11), '甲'), textContent(uuid(12), '乙')],
    relations: [rel],
  });
  return { rel, opened };
}

describe('关系草稿和材料进入保存与历史', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('⌘S 提交正文和关系，顶栏在草稿、保存中、失败材料时都不显示已保存', async () => {
    const { rel, opened } = relationBoard();
    const relationBodies: Record<string, unknown>[] = [];
    const contentBodies: Record<string, unknown>[] = [];
    const historyUrls: string[] = [];
    const { contents, workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = readBody(init);
      if (url.includes('/history/')) {
        historyUrls.push(url);
        return Promise.resolve(json(historyApplied(boardA, uuid(301))));
      }
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId: uuid(300) })));
      }
      if (method === 'PATCH' && url.includes('/relations/')) {
        relationBodies.push(body);
        return Promise.resolve(json(relationSaved(renamed(rel, '新关系', 2), uuid(302))));
      }
      if (method === 'PATCH' && url.includes('/contents/')) {
        contentBodies.push(body);
        return Promise.resolve(json(contentSaved(textContent(uuid(11), '新正文', 2), boardA, uuid(303))));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'older-save');
    expect(workspace.saveState).toBe('saved');
    contents.edit(uuid(11), { title: '新正文' });
    workspace.editRelationText(rel.id, { label: '新关系' });
    expect(workspace.saveStatus()).toBe('未保存');
    expect(workspace.leaveBlocked()).toBe(true);
    const saving = workspace.flushShortcut();
    expect(workspace.saveStatus()).toBe('保存中');
    expect(workspace.leaveBlocked()).toBe(true);
    await saving;
    expect(contentBodies[0]).toMatchObject({ title: '新正文' });
    expect(relationBodies[0]).toMatchObject({ label: '新关系', expectedRevision: 1 });
    expect(workspace.saveStatus()).toBe('已保存');
    expect(workspace.leaveBlocked()).toBe(false);
    workspace.holdPendingMaterial({
      ownerKind: 'content',
      ownerId: uuid(11),
      contentId: uuid(12),
      kind: 'text',
      phase: 'link',
      error: '关联失败',
    });
    expect(workspace.saveStatus()).toBe('保存失败');
    expect(workspace.pendingMaterial('content', uuid(11))?.error).toBe('关联失败');
    const steps = workspace.undoSteps.map((step) => step.historyId);
    await workspace.undo();
    expect(historyUrls).toHaveLength(0);
    expect(workspace.undoSteps.map((step) => step.historyId)).toEqual(steps);
    expect(workspace.pendingMaterial('content', uuid(11))?.contentId).toBe(uuid(12));
  });

  it('关系保存进行中的撤销等保存结束，撤销的是这次关系', async () => {
    const { rel, opened } = relationBoard();
    const older = uuid(310);
    const saved = uuid(311);
    let release: ((response: Response) => void) | undefined;
    let patches = 0;
    const historyUrls: string[] = [];
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      if (url.includes('/history/')) {
        historyUrls.push(url);
        return Promise.resolve(json(historyApplied(boardA, uuid(312))));
      }
      if ((init?.method ?? 'GET') === 'PATCH' && url.includes('/relations/')) {
        patches += 1;
        if (patches === 1) return new Promise<Response>((resolve) => { release = resolve; });
        return Promise.resolve(json(relationSaved(renamed(rel, '新关系', 2), saved)));
      }
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId: older })));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'before-relation');
    workspace.editRelationText(rel.id, { label: '新关系' });
    const saving = workspace.flushRelation(rel.id);
    await vi.waitFor(() => {
      if (!release) throw new Error('关系保存还没发出');
    });
    const undoing = workspace.undo();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(historyUrls).toHaveLength(0);
    expect(workspace.saveStatus()).toBe('保存中');
    release?.(json(relationSaved(renamed(rel, '新关系', 2), saved)));
    await saving;
    await undoing;
    expect(patches).toBe(1);
    expect(historyUrls).toEqual([expect.stringContaining(`/history/${saved}/apply`)]);
    expect(workspace.undoSteps.map((step) => step.historyId)).toEqual([older]);
  });

  it('关系 500 时不撤销更早的步骤', async () => {
    const { rel, opened } = relationBoard();
    const older = uuid(320);
    const historyUrls: string[] = [];
    let details = 0;
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      const method = init?.method ?? 'GET';
      if (url.includes('/history/')) {
        historyUrls.push(url);
        return Promise.resolve(json(historyApplied(boardA, uuid(321))));
      }
      if (method === 'PATCH' && url.includes('/relations/')) {
        return Promise.resolve(json({ error: { code: 'internal', message: '保存失败' } }, 500));
      }
      if (method === 'GET' && url.includes(`/relations/${rel.id}`)) {
        details += 1;
        return Promise.resolve(json({ relation: rel, materials: [] }));
      }
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId: older })));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'before-500');
    workspace.editRelationText(rel.id, { label: '失败关系' });
    await workspace.flushRelation(rel.id);
    expect(workspace.saveStatus()).toBe('保存失败');
    expect(workspace.leaveBlocked()).toBe(true);
    await workspace.undo();
    expect(details).toBe(0);
    expect(historyUrls).toHaveLength(0);
    expect(workspace.undoSteps.map((step) => step.historyId)).toEqual([older]);
    expect(workspace.relationText(rel.id)).toMatchObject({ label: '失败关系', failed: true });
  });

  it('关系 409 读到新修订后仍不撤销旧步骤', async () => {
    const { rel, opened } = relationBoard();
    const older = uuid(330);
    const historyUrls: string[] = [];
    const revisions: unknown[] = [];
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      const method = init?.method ?? 'GET';
      if (url.includes('/history/')) {
        historyUrls.push(url);
        return Promise.resolve(json(historyApplied(boardA, uuid(331))));
      }
      if (method === 'PATCH' && url.includes('/relations/')) {
        revisions.push(body.expectedRevision);
        return Promise.resolve(json({ error: { code: 'conflict', message: '修订冲突' } }, 409));
      }
      if (method === 'GET' && url.includes(`/relations/${rel.id}`)) {
        return Promise.resolve(json({ relation: renamed(rel, '相关', 4), materials: [] }));
      }
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId: older })));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'before-409');
    workspace.editRelationText(rel.id, { label: '冲突关系' });
    await workspace.flushRelation(rel.id);
    expect(workspace.boardSnapshot(boardA)?.relations.find((item) => item.id === rel.id)?.revision).toBe(4);
    expect(workspace.saveStatus()).toBe('有冲突');
    await workspace.undo();
    expect(historyUrls).toHaveLength(0);
    expect(revisions).toEqual([1, 4]);
    expect(workspace.undoSteps.map((step) => step.historyId)).toEqual([older]);
    expect(workspace.relationText(rel.id)?.label).toBe('冲突关系');
  });

  it('关系 409 后再读详情失败时不撤销旧步骤', async () => {
    const { rel, opened } = relationBoard();
    const older = uuid(340);
    const historyUrls: string[] = [];
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      const method = init?.method ?? 'GET';
      if (url.includes('/history/')) {
        historyUrls.push(url);
        return Promise.resolve(json(historyApplied(boardA, uuid(341))));
      }
      if (method === 'PATCH' && url.includes('/relations/')) {
        return Promise.resolve(json({ error: { code: 'conflict', message: '修订冲突' } }, 409));
      }
      if (method === 'GET' && url.includes(`/relations/${rel.id}`)) {
        return Promise.resolve(json({ error: { code: 'internal', message: '读不到关系' } }, 500));
      }
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId: older })));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'before-detail');
    workspace.editRelationText(rel.id, { label: '详情失败' });
    await workspace.flushRelation(rel.id);
    expect(workspace.boardSnapshot(boardA)?.relations.find((item) => item.id === rel.id)?.revision).toBe(1);
    expect(workspace.relationText(rel.id)?.error).toBe('读不到关系');
    expect(workspace.saveStatus()).toBe('有冲突');
    await workspace.undo();
    expect(historyUrls).toHaveLength(0);
    expect(workspace.undoSteps.map((step) => step.historyId)).toEqual([older]);
    expect(workspace.relationText(rel.id)?.failed).toBe(true);
  });

  it('材料写入期间的撤销等写入结束，失败时不撤销旧步骤', async () => {
    const { opened } = relationBoard();
    const older = uuid(350);
    const saved = uuid(351);
    const historyUrls: string[] = [];
    let release: (() => void) | undefined;
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      if (url.includes('/history/')) {
        historyUrls.push(url);
        return Promise.resolve(json(historyApplied(boardA, uuid(352))));
      }
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId: older })));
      }
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'before-material');
    const scope = workspace.captureWrite();
    expect(scope).not.toBeNull();
    const writing = workspace.runOwner('content', uuid(11), async () => {
      await new Promise<void>((resolve) => { release = resolve; });
      if (!scope) return;
      workspace.acceptWrite(historyRecord(saved, boardA), null, scope);
    });
    await vi.waitFor(() => {
      if (!release) throw new Error('材料写入还没开始');
    });
    expect(workspace.saveStatus()).toBe('保存中');
    const undoing = workspace.undo();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(historyUrls).toHaveLength(0);
    release?.();
    await writing;
    await undoing;
    expect(historyUrls).toEqual([expect.stringContaining(`/history/${saved}/apply`)]);
    expect(workspace.undoSteps.map((step) => step.historyId)).toEqual([older]);

    let failRelease: (() => void) | undefined;
    const failing = workspace.runOwner('content', uuid(11), async () => {
      await new Promise<void>((resolve) => { failRelease = resolve; });
      workspace.holdPendingMaterial({
        ownerKind: 'content',
        ownerId: uuid(11),
        contentId: uuid(12),
        kind: 'text',
        phase: 'link',
        error: '关联失败',
      });
    });
    await vi.waitFor(() => {
      if (!failRelease) throw new Error('失败的材料写入还没开始');
    });
    const blocked = workspace.undo();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(historyUrls).toHaveLength(1);
    failRelease?.();
    await failing;
    await blocked;
    expect(historyUrls).toHaveLength(1);
    expect(workspace.pendingMaterial('content', uuid(11))?.error).toBe('关联失败');
    expect(workspace.saveStatus()).toBe('保存失败');
    expect(workspace.undoSteps.map((step) => step.historyId)).toEqual([older]);
  });

  it('切账号后，旧的关系队列和撤销不写进新账号', async () => {
    const { rel, opened } = relationBoard();
    let release: ((response: Response) => void) | undefined;
    const historyUrls: string[] = [];
    const { contents, workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/history/')) {
        historyUrls.push(url);
        return Promise.resolve(json(historyApplied(boardA, uuid(361))));
      }
      if ((init?.method ?? 'GET') === 'PATCH') {
        return new Promise<Response>((resolve) => { release = resolve; });
      }
      if (url.includes(boardB)) return Promise.resolve(json(picture(boardB, '乙')));
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'before-switch');
    workspace.editRelationText(rel.id, { label: '旧账号' });
    const saving = workspace.flushRelation(rel.id);
    await vi.waitFor(() => {
      if (!release) throw new Error('关系保存还没发出');
    });
    const undoing = workspace.undo();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(historyUrls).toHaveLength(0);
    workspace.attach('bea', contents);
    release?.(json(relationSaved(renamed(rel, '旧账号', 2), uuid(360))));
    await saving;
    await undoing;
    expect(historyUrls).toHaveLength(0);
    expect(workspace.account).toBe('bea');
    expect(workspace.snapshot).toBeNull();
    expect(workspace.undoSteps).toEqual([]);
    expect(workspace.relationText(rel.id)).toBeNull();
    expect(workspace.pendingMaterial('content', uuid(11))).toBeNull();
    expect(workspace.saveStatus()).toBe('已保存');
  });

  it('同账号换画布后，进行中的关系撤销不写进另一块画布', async () => {
    const { rel, opened } = relationBoard();
    const older = uuid(370);
    const saved = uuid(371);
    let release: ((response: Response) => void) | undefined;
    const historyUrls: string[] = [];
    const { workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = readBody(init);
      if (url.includes('/history/')) {
        historyUrls.push(url);
        return Promise.resolve(json(historyApplied(boardA, uuid(372))));
      }
      if ((init?.method ?? 'GET') === 'PATCH') {
        return new Promise<Response>((resolve) => { release = resolve; });
      }
      if (url.includes('/commands')) {
        return Promise.resolve(json(commandResult({ snapshot: opened, mutationId: String(body.mutationId), historyId: older })));
      }
      if (url.includes(boardB)) return Promise.resolve(json(picture(boardB, '乙')));
      return Promise.resolve(json(opened));
    }));
    await workspace.openBoard(boardA);
    await moveOnce(workspace, 'before-board');
    workspace.editRelationText(rel.id, { label: '留在甲' });
    const saving = workspace.flushRelation(rel.id);
    await vi.waitFor(() => {
      if (!release) throw new Error('关系保存还没发出');
    });
    const undoing = workspace.undo();
    await workspace.openBoard(boardB);
    release?.(json(relationSaved(renamed(rel, '留在甲', 2), saved)));
    await saving;
    await undoing;
    expect(workspace.snapshot?.board.id).toBe(boardB);
    expect(workspace.snapshot?.relations ?? []).toEqual([]);
    expect(workspace.undoSteps).toEqual([]);
    expect(workspace.boardSnapshot(boardA)?.relations.find((item) => item.id === rel.id)?.label).toBe('留在甲');
    expect(historyUrls).toEqual([expect.stringContaining(`/history/${saved}/apply`)]);
  });
});


