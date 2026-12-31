import { afterEach, describe, expect, it, vi } from 'vitest';
import { contentSchema, type Content } from '@unfold/dto';
import { CanvasApi } from './api.js';
import { ContentService } from './content.service.js';
import { TIME, contentDetail, contentSaved, json, readBody, textContent, uuid } from './test-fixture.js';

const boardId = uuid(1);
const contentId = uuid(2);

function service(fetchImpl: typeof fetch): ContentService {
  return new ContentService(new CanvasApi('test-client', fetchImpl));
}

describe('ContentService', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('连续两次编辑在 debounce 后只提交最后的标题', async () => {
    vi.useFakeTimers();
    const calls: Record<string, unknown>[] = [];
    const contents = service(vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = readBody(init);
      calls.push(body);
      return json(contentSaved(textContent(contentId, String(body.title), 2), boardId));
    }));
    const jobs: Promise<boolean>[] = [];
    const flush = contents.flush.bind(contents);
    vi.spyOn(contents, 'flush').mockImplementation((id?: string) => {
      const job = flush(id);
      jobs.push(job);
      return job;
    });
    contents.ingest([textContent(contentId, '原标题')]);
    contents.edit(contentId, { title: '一' });
    contents.edit(contentId, { title: '二' });
    await vi.advanceTimersByTimeAsync(600);
    await Promise.all(jobs);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ title: '二', expectedRevision: 1 });
    expect(contents.view(contentId)?.title).toBe('二');
  });

  it('先发出的保存回来后保留更新的草稿，并推进基准修订', async () => {
    let release: ((response: Response) => void) | undefined;
    const calls: Record<string, unknown>[] = [];
    const contents = service(vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      const body = readBody(init);
      calls.push(body);
      if (calls.length === 1) return new Promise<Response>((resolve) => { release = resolve; });
      return Promise.resolve(json(contentSaved(textContent(contentId, '二', 3), boardId)));
    }));
    contents.ingest([textContent(contentId, '原标题')]);
    contents.edit(contentId, { title: '一' });
    const first = contents.flush(contentId);
    await vi.waitFor(() => {
      if (!release) throw new Error('保存还没发出');
    });
    contents.edit(contentId, { title: '二' });
    release?.(json(contentSaved(textContent(contentId, '一', 2), boardId)));
    await first;
    expect(contents.view(contentId)?.title).toBe('二');
    await contents.flush(contentId);
    expect(calls[1]).toMatchObject({ title: '二', expectedRevision: 2 });
  });

  it('成功保存之后迟到的旧读取不会盖掉新标题', async () => {
    let release: ((response: Response) => void) | undefined;
    const contents = service(vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Promise<Response>((resolve) => { release = resolve; });
      return Promise.resolve(json(contentSaved(textContent(contentId, '新标题', 2), boardId)));
    }));
    contents.ingest([textContent(contentId, '旧标题')]);
    const pending = contents.refresh(contentId);
    contents.edit(contentId, { title: '新标题' });
    await contents.flush(contentId);
    release?.(json(contentDetail(textContent(contentId, '旧标题', 1))));
    await pending;
    expect(contents.view(contentId)?.title).toBe('新标题');
    expect(String(contents.view(contentId)?.revision)).toBe('2');
  });

  it('409 时留下草稿，并记下服务端内容', async () => {
    const server = textContent(contentId, '服务端标题', 5);
    const contents = service(vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'PATCH') {
        return Promise.resolve(json({ error: { code: 'conflict', message: '修订冲突' } }, 409));
      }
      return Promise.resolve(json(contentDetail(server)));
    }));
    contents.ingest([textContent(contentId, '原标题')]);
    contents.edit(contentId, { title: '本地草稿' });
    await contents.flush(contentId);
    expect(contents.view(contentId)?.title).toBe('本地草稿');
    expect(contents.conflictOf(contentId)?.title).toBe('服务端标题');
    expect(contents.saveState).toBe('conflict');
    expect(contents.error).toBe('修订冲突');
  });

  it('账号切换后，飞行中的写入不能写回', async () => {
    let release: ((response: Response) => void) | undefined;
    const contents = service(vi.fn(() => new Promise<Response>((resolve) => { release = resolve; })));
    contents.ingest([textContent(contentId, '原标题')]);
    contents.edit(contentId, { title: '草稿' });
    const pending = contents.flush(contentId);
    contents.reset();
    release?.(json(contentSaved(textContent(contentId, '草稿', 2), boardId)));
    await pending;
    expect(contents.view(contentId)).toBeNull();
    expect(contents.saveState).toBe('idle');
  });

  it('两份内容各有一条队列，后一块不用等前一块', async () => {
    const otherId = uuid(3);
    let release: ((response: Response) => void) | undefined;
    const contents = service(vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(contentId)) return new Promise<Response>((resolve) => { release = resolve; });
      return Promise.resolve(json(contentSaved(textContent(otherId, '乙已存', 2), boardId)));
    }));
    contents.ingest([textContent(contentId, '甲'), textContent(otherId, '乙')]);
    contents.edit(contentId, { title: '甲改' });
    contents.edit(otherId, { title: '乙已存' });
    const first = contents.flush(contentId);
    await contents.flush(otherId);
    expect(contents.view(otherId)?.title).toBe('乙已存');
    expect(contents.view(contentId)?.title).toBe('甲改');
    release?.(json(contentSaved(textContent(contentId, '甲改', 2), boardId)));
    await first;
    expect(contents.view(contentId)?.title).toBe('甲改');
  });

  it('成功保存后，更旧的快照不能把正文退回去', async () => {
    const contents = service(vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = readBody(init);
      return json(contentSaved(textContent(contentId, String(body.title), 2), boardId));
    }));
    contents.ingest([textContent(contentId, '原标题', 1)]);
    contents.edit(contentId, { title: '新标题' });
    await contents.flush(contentId);
    expect(contents.view(contentId)?.revision).toBe(2);
    contents.ingest([textContent(contentId, '旧快照', 1)]);
    expect(contents.view(contentId)?.title).toBe('新标题');
    expect(contents.view(contentId)?.revision).toBe(2);
  });

  it('刷新发出后摄入更新的正文，迟到的旧响应不能盖住它', async () => {
    let release: ((response: Response) => void) | undefined;
    const contents = service(vi.fn(() => new Promise<Response>((resolve) => { release = resolve; })));
    contents.ingest([textContent(contentId, '旧标题', 1)]);
    const pending = contents.refresh(contentId);
    await vi.waitFor(() => {
      if (!release) throw new Error('刷新还没发出');
    });
    contents.ingest([textContent(contentId, '新标题', 3)]);
    release?.(json(contentDetail(textContent(contentId, '旧读取', 1))));
    await pending;
    expect(contents.view(contentId)?.title).toBe('新标题');
    expect(contents.view(contentId)?.revision).toBe(3);
  });

  it('脏草稿遇到更旧的修订时不记冲突，也不退回基准', async () => {
    const calls: Record<string, unknown>[] = [];
    const contents = service(vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = readBody(init);
      calls.push(body);
      return json(contentSaved(textContent(contentId, '草稿', 7), boardId));
    }));
    contents.ingest([textContent(contentId, '基准', 4)]);
    contents.edit(contentId, { title: '草稿' });
    contents.ingest([textContent(contentId, '更旧', 2)]);
    expect(contents.view(contentId)?.title).toBe('草稿');
    expect(contents.view(contentId)?.revision).toBe(4);
    expect(contents.conflictOf(contentId)).toBeNull();
    await contents.flush(contentId);
    expect(calls[0]).toMatchObject({ title: '草稿', expectedRevision: 4 });
    contents.edit(contentId, { title: '再改' });
    contents.ingest([textContent(contentId, '更新', 9)]);
    expect(contents.view(contentId)?.title).toBe('再改');
    expect(contents.conflictOf(contentId)?.title).toBe('更新');
    expect(contents.conflictOf(contentId)?.revision).toBe(9);
    contents.ingest([textContent(contentId, '中间', 8)]);
    expect(contents.conflictOf(contentId)?.revision).toBe(9);
    expect(contents.view(contentId)?.title).toBe('再改');
  });

  it('富文本草稿只提交 doc，同一修订的回声不盖掉未提交正文', async () => {
    const calls: Record<string, unknown>[] = [];
    const local = docOf('重叠子问题');
    const contents = service(vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(readBody(init));
      return json(contentSaved(storedText('原标题', '重叠子问题', 2, local), boardId));
    }));
    contents.ingest([textContent(contentId, '原标题')]);
    contents.edit(contentId, { doc: local });
    const drafted = contents.view(contentId);
    expect(drafted?.kind === 'text' && drafted.payload.plain).toContain('重叠子问题');
    contents.ingest([textContent(contentId, '原标题')]);
    expect(contents.dirty(contentId)).toBe(true);
    expect(contents.view(contentId)?.kind === 'text' && contents.view(contentId)?.payload).toMatchObject({ doc: local });
    await contents.flush(contentId);
    expect(calls[0]?.payload).toEqual({ doc: local });
    expect(calls[0]?.payload).not.toHaveProperty('plain');
  });

  it('飞行中的富文本保存回来后，后一次正文用新修订再提交', async () => {
    let release: ((response: Response) => void) | undefined;
    const calls: Record<string, unknown>[] = [];
    const first = docOf('第一次');
    const second = docOf('第二次');
    const contents = service(vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(readBody(init));
      if (calls.length === 1) return new Promise<Response>((resolve) => { release = resolve; });
      return Promise.resolve(json(contentSaved(storedText('原标题', '第二次', 3, second), boardId)));
    }));
    contents.ingest([textContent(contentId, '原标题')]);
    contents.edit(contentId, { doc: first });
    const pending = contents.flush(contentId);
    await vi.waitFor(() => {
      if (!release) throw new Error('保存还没发出');
    });
    contents.edit(contentId, { doc: second });
    release?.(json(contentSaved(storedText('原标题', '第一次', 2, first), boardId)));
    await pending;
    const kept = contents.view(contentId);
    expect(kept?.kind === 'text' && kept.payload.plain).toContain('第二次');
    await contents.flush(contentId);
    expect(calls[1]).toMatchObject({ expectedRevision: 2, payload: { doc: second } });
  });

  it('模板和图片进入对应的提交字段', async () => {
    const calls: Record<string, unknown>[] = [];
    const assetId = uuid(9);
    const contents = service(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = readBody(init);
      calls.push(body);
      const url = String(input);
      if (url.endsWith(contentId)) {
        return json(contentSaved(personText(2), boardId));
      }
      return json(contentSaved(imageContent(assetId, '说明', 2), boardId));
    }));
    contents.ingest([textContent(contentId, '人物')]);
    contents.edit(contentId, { presentation: { template: 'person', attributes: { identity: '教师', note: '讲课' } } });
    await contents.flush(contentId);
    expect(calls[0]?.presentation).toEqual({ template: 'person', attributes: { identity: '教师', note: '讲课' } });

    const imageId = uuid(8);
    contents.ingest([imageContent(assetId, '', 1, imageId)]);
    contents.edit(imageId, { assetId, caption: '说明' });
    await contents.flush(imageId);
    expect(calls[1]?.payload).toEqual({ assetId, caption: '说明' });
  });

  it('账号切换后，飞行中的富文本不能写回', async () => {
    let release: ((response: Response) => void) | undefined;
    const contents = service(vi.fn(() => new Promise<Response>((resolve) => { release = resolve; })));
    contents.ingest([textContent(contentId, '原标题')]);
    contents.edit(contentId, { doc: docOf('草稿') });
    const pending = contents.flush(contentId);
    contents.reset();
    release?.(json(contentSaved(storedText('草稿', '草稿', 2), boardId)));
    await pending;
    expect(contents.view(contentId)).toBeNull();
    expect(contents.saveState).toBe('idle');
    expect(contents.externalMark(contentId)).toBe(0);
  });
});

function docOf(text: string) {
  return { type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
}

function storedText(title: string, plain: string, revision: number, doc = docOf(plain)): Content {
  return contentSchema.parse({
    id: contentId,
    title,
    summary: '',
    kind: 'text',
    payload: { doc, plain },
    template: null,
    attributes: {},
    revision,
    createdAt: TIME,
    updatedAt: TIME,
  });
}

function personText(revision: number): Content {
  return contentSchema.parse({
    id: contentId,
    title: '人物',
    summary: '',
    kind: 'text',
    payload: { doc: docOf('人物'), plain: '人物' },
    template: 'person',
    attributes: { identity: '教师', note: '讲课' },
    revision,
    createdAt: TIME,
    updatedAt: TIME,
  });
}

function imageContent(assetId: string, caption: string, revision: number, id = contentId): Content {
  return contentSchema.parse({
    id,
    title: '图',
    summary: '',
    kind: 'image',
    payload: { assetId, caption },
    template: null,
    attributes: {},
    revision,
    createdAt: TIME,
    updatedAt: TIME,
  });
}
