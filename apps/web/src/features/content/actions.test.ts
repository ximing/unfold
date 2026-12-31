import { assetResponseSchema, contentMaterialsResponseSchema, duplicateContentResponseSchema } from '@unfold/dto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasApi } from '../workspace/api.js';
import { ContentService } from '../workspace/content.service.js';
import {
  TIME,
  boardRecord,
  contentDetail,
  contentItem,
  contentSaved,
  historyRecord,
  json,
  readBody,
  snapshot,
  textContent,
  uuid,
} from '../workspace/test-fixture.js';
import { WorkspaceService } from '../workspace/workspace.service.js';
import { addMaterial, duplicateOwned, reorderMaterial } from './actions.js';

const boardA = uuid(1);
const boardB = uuid(2);
const ownerId = uuid(11);

function pair(fetchImpl: typeof fetch) {
  const api = new CanvasApi('test-client', fetchImpl);
  const contents = new ContentService(api);
  const workspace = new WorkspaceService(api, () => () => undefined, 'test-client');
  workspace.attach('ada', contents);
  return { api, contents, workspace, actions: { api, contents, workspace } };
}

function picture(id: string, title: string) {
  const contentId = id === boardA ? ownerId : uuid(12);
  return snapshot({
    board: boardRecord(id, title),
    items: [contentItem({ id: uuid(id === boardA ? 21 : 22), boardId: id, contentId })],
    contents: [textContent(contentId, title)],
  });
}

let historyN = 80;

function materialsBody(ownerRevision: number, ids: string[]) {
  historyN += 1;
  return contentMaterialsResponseSchema.parse({
    content: textContent(ownerId, '甲', ownerRevision),
    materials: ids.map((contentId, order) => ({
      ownerKind: 'content' as const,
      ownerId,
      contentId,
      order,
    })),
    history: historyRecord(uuid(historyN), boardA),
    tombstone: null,
    affectedBoardIds: [boardA],
  });
}

describe('材料与副本', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    historyN = 80;
  });

  it('连续添加和排序按队列使用当时的材料列表', async () => {
    const puts: string[][] = [];
    const { actions, workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/snapshot')) return Promise.resolve(json(picture(boardA, '甲')));
      if (method === 'POST' && url.split('?')[0]?.endsWith('/contents')) {
        const body = readBody(init);
        return Promise.resolve(json(contentSaved(textContent(String(body.id), '笔记'), boardA, uuid(71)), 201));
      }
      if (url.includes('/materials') && method === 'PUT') {
        const body = readBody(init);
        const ids = body.materialIds as string[];
        puts.push(ids);
        return Promise.resolve(json(materialsBody(Number(body.expectedRevision) + 1, ids)));
      }
      return Promise.resolve(json(picture(boardA, '甲')));
    }));
    await workspace.openBoard(boardA);
    await addMaterial(actions, 'content', ownerId, 'text');
    await addMaterial(actions, 'content', ownerId, 'text');
    const ids = workspace.materialIdsOf(boardA, 'content', ownerId);
    expect(ids).toHaveLength(2);
    expect(puts[0]).toEqual([ids[0]]);
    expect(puts[1]).toEqual(ids);
    await reorderMaterial(actions, 'content', ownerId, ids[0] ?? '', 1);
    expect(workspace.materialIdsOf(boardA, 'content', ownerId)).toEqual([ids[1], ids[0]]);
    expect(puts[2]).toEqual([ids[1], ids[0]]);
  });

  it('关联失败时保留已创建的材料，再次添加和排序都不会另起一份或丢掉它', async () => {
    const puts: string[][] = [];
    const creates: string[] = [];
    let failLink = true;
    const { actions, workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const path = url.split('?')[0] ?? url;
      if (url.includes('/snapshot')) return Promise.resolve(json(picture(boardA, '甲')));
      if (method === 'GET' && path.endsWith(`/contents/${ownerId}`)) {
        return Promise.resolve(json(contentDetail(textContent(ownerId, '甲', 4))));
      }
      if (method === 'POST' && path.endsWith('/contents')) {
        const body = readBody(init);
        const id = String(body.id);
        creates.push(id);
        return Promise.resolve(json(contentSaved(textContent(id, '笔记'), boardA, uuid(81)), 201));
      }
      if (url.includes('/materials') && method === 'PUT') {
        const body = readBody(init);
        const ids = body.materialIds as string[];
        puts.push(ids);
        if (failLink && puts.length > 1) {
          return Promise.resolve(json({ error: { code: 'conflict', message: '修订已经变了' } }, 409));
        }
        return Promise.resolve(json(materialsBody(Number(body.expectedRevision) + 1, ids)));
      }
      return Promise.resolve(json(picture(boardA, '甲')));
    }));
    await workspace.openBoard(boardA);
    expect(await addMaterial(actions, 'content', ownerId, 'text')).toBeNull();
    const first = creates[0] ?? '';
    expect(await addMaterial(actions, 'content', ownerId, 'text')).toBe('修订已经变了');
    const orphan = creates[1] ?? '';
    expect(creates).toEqual([first, orphan]);
    expect(puts[1]).toEqual([first, orphan]);
    expect(workspace.pendingMaterial('content', ownerId)?.contentId).toBe(orphan);
    expect(workspace.materialIdsOf(boardA, 'content', ownerId)).toEqual([first, orphan]);
    failLink = false;
    await reorderMaterial(actions, 'content', ownerId, first, 1);
    expect(puts.at(-1)).toEqual([orphan, first]);
    expect(workspace.pendingMaterial('content', ownerId)).toBeNull();
    expect(creates).toHaveLength(2);
    expect(await addMaterial(actions, 'content', ownerId, 'code')).toBeNull();
    expect(creates).toHaveLength(3);
  });

  it('正文没保存成功时不创建材料，也不做副本', async () => {
    const calls: string[] = [];
    const { actions, contents } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url}`);
      return Promise.resolve(json({ error: { code: 'internal', message: '正文失败' } }, 500));
    }));
    contents.ingest([textContent(ownerId, '正文')]);
    contents.edit(ownerId, { title: '还没写上' });
    expect(await addMaterial(actions, 'content', ownerId, 'text')).toBe('正文还没保存');
    expect(await duplicateOwned(actions, ownerId)).toEqual({ error: '正文还没保存' });
    expect(calls.some((call) => call.startsWith('POST') && call.includes('/contents'))).toBe(false);
    expect(calls.some((call) => call.includes('/materials') || call.includes('/duplicate'))).toBe(false);
  });

  it('创建材料的响应在换账号之后回来，不写新账号，也不再提交材料', async () => {
    const gates: { body: Record<string, unknown>; resolve: (response: Response) => void }[] = [];
    let materialPuts = 0;
    const { actions, contents, workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/snapshot')) return Promise.resolve(json(picture(boardA, '甲')));
      if (method === 'POST' && url.split('?')[0]?.endsWith('/contents')) {
        return new Promise<Response>((resolve) => {
          gates.push({ body: readBody(init), resolve });
        });
      }
      if (url.includes('/materials')) {
        materialPuts += 1;
        return Promise.resolve(json(materialsBody(2, [])));
      }
      return Promise.resolve(json(picture(boardA, '甲')));
    }));
    await workspace.openBoard(boardA);
    const pending = addMaterial(actions, 'content', ownerId, 'text');
    await vi.waitFor(() => {
      if (gates.length === 0) throw new Error('创建内容还没发出');
    });
    const createdId = String(gates[0]?.body.id);
    workspace.attach('bea', contents);
    gates[0]?.resolve(json(contentSaved(textContent(createdId, '笔记'), boardA, uuid(72)), 201));
    expect(await pending).toBeNull();
    expect(materialPuts).toBe(0);
    expect(contents.view(createdId)).toBeNull();
    expect(workspace.snapshot).toBeNull();
    expect(workspace.boards).toEqual([]);
    expect(workspace.undoSteps).toEqual([]);
    await workspace.openBoard(boardA);
    expect(workspace.undoSteps).toEqual([]);
    expect(workspace.materialIdsOf(boardA, 'content', ownerId)).toEqual([]);
  });

  it('同账号换画布后，材料只写回发起的那一块', async () => {
    let release: (() => void) | undefined;
    let createdId = '';
    const { actions, workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/snapshot')) {
        return Promise.resolve(json(url.includes(boardB) ? picture(boardB, '乙') : picture(boardA, '甲')));
      }
      if (method === 'POST' && url.split('?')[0]?.endsWith('/contents')) {
        const body = readBody(init);
        createdId = String(body.id);
        return Promise.resolve(json(contentSaved(textContent(createdId, '笔记'), boardA, uuid(73)), 201));
      }
      if (url.includes('/materials') && method === 'PUT') {
        const body = readBody(init);
        const ids = body.materialIds as string[];
        return new Promise<Response>((resolve) => {
          release = () => resolve(json(materialsBody(Number(body.expectedRevision) + 1, ids)));
        });
      }
      return Promise.resolve(json(picture(boardA, '甲')));
    }));
    await workspace.openBoard(boardA);
    const pending = addMaterial(actions, 'content', ownerId, 'text');
    await vi.waitFor(() => {
      if (!release) throw new Error('材料还没提交');
    });
    await workspace.openBoard(boardB);
    release?.();
    expect(await pending).toBeNull();
    expect(workspace.snapshot?.board.id).toBe(boardB);
    expect(workspace.snapshot?.materials ?? []).toEqual([]);
    expect(workspace.materialIdsOf(boardA, 'content', ownerId)).toEqual([createdId]);
  });

  it('图片上传途中换账号后不再创建内容', async () => {
    let release: ((response: Response) => void) | undefined;
    const calls: string[] = [];
    const { actions, contents, workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url}`);
      if (url.includes('/assets')) {
        return new Promise<Response>((resolve) => { release = resolve; });
      }
      return Promise.resolve(json(picture(boardA, '甲')));
    }));
    const file = new File([Uint8Array.from([1, 2, 3])], '材料.png', { type: 'image/png' });
    const pending = addMaterial(actions, 'content', ownerId, 'image', file);
    await vi.waitFor(() => {
      if (!release) throw new Error('图片还没上传');
    });
    workspace.attach('bea', contents);
    release?.(json(assetResponseSchema.parse({
      asset: { id: uuid(9), mime: 'image/png', byteSize: 3, createdAt: TIME },
    }), 201));
    expect(await pending).toBeNull();
    expect(calls.some((call) => call.startsWith('POST') && (call.split('?')[0] ?? call).endsWith('/contents'))).toBe(false);
    expect(workspace.boards).toEqual([]);
  });

  it('副本响应在退出后被忽略', async () => {
    let release: ((response: Response) => void) | undefined;
    let copyId = '';
    const { actions, contents, workspace } = pair(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if ((init?.method ?? 'GET') === 'POST' && url.includes('/duplicate')) {
        copyId = String(readBody(init).id);
        return new Promise<Response>((resolve) => { release = resolve; });
      }
      return Promise.resolve(json({}));
    }));
    contents.ingest([textContent(ownerId, '原文')]);
    const pending = duplicateOwned(actions, ownerId);
    await vi.waitFor(() => {
      if (!release) throw new Error('副本还没发出');
    });
    workspace.attach(null, contents);
    release?.(json(duplicateContentResponseSchema.parse({
      content: textContent(copyId, '副本'),
      materials: [],
      history: historyRecord(uuid(74), boardA),
      tombstone: null,
      affectedBoardIds: [boardA],
    }), 201));
    expect(await pending).toEqual({ aborted: true });
    expect(contents.view(copyId)).toBeNull();
    expect(workspace.boards).toEqual([]);
    expect(workspace.undoSteps).toEqual([]);
  });
});
