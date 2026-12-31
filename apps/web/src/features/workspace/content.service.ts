import { Service } from '@rabjs/react';
import type { Content, HistoryRecord, RichDoc, TemplateState, Tombstone } from '@unfold/dto';
import { deriveRichPlain } from '@unfold/canvas-core';
import { CanvasApi } from './api.js';
import { SerialQueue } from './serial.js';

const saveDelayMs = 600;

export type ContentDraftPatch = {
  title?: string;
  summary?: string;
  doc?: RichDoc;
  code?: string;
  codeLanguage?: string;
  formula?: string;
  caption?: string;
  assetId?: string;
  presentation?: TemplateState;
};

type Draft = ContentDraftPatch & {
  baseRevision: number;
  generation: number;
  dirty: boolean;
  conflict: Content | null;
  remote: boolean;
};

export type ContentSaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'failed' | 'conflict';

/** 内容正文缓存。同一内容在多块画布上共用这一份，草稿按内容而不是按展示保存。 */
export class ContentService extends Service {
  saveState: ContentSaveState = 'idle';
  error = '';
  /** 正文草稿每变一次加一，让别的展示读到同一份未提交正文。 */
  draftTick = 0;
  /** 显式换上文稿（采用服务端、套用模板）时加一，编辑器才整篇替换。 */
  externalTick = 0;
  onHistory: ((history: HistoryRecord, tombstone: Tombstone | null) => void) | null = null;

  private epoch = 0;
  private server = new Map<string, Content>();
  private drafts = new Map<string, Draft>();
  private lanes = new Map<string, SerialQueue>();
  private seen = new Map<string, number>();
  private applied = new Map<string, number>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();

  private readonly api: CanvasApi;

  constructor(api?: CanvasApi) {
    super();
    // bindServices 会把容器作为第一个参数传进来。那不是 CanvasApi，不能盖住默认客户端。
    this.api = api instanceof CanvasApi ? api : new CanvasApi();
  }

  /** 发起写入时的账号记号。响应回来后不一致，就不要再改缓存。 */
  stamp(): number {
    return this.epoch;
  }

  reset(): void {
    this.epoch += 1;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.server.clear();
    this.drafts.clear();
    this.seen.clear();
    this.applied.clear();
    this.lanes.clear();
    this.saveState = 'idle';
    this.error = '';
    this.draftTick = 0;
    this.externalTick = 0;
  }

  ingest(contents: readonly Content[], stamp = this.epoch): void {
    if (stamp !== this.epoch) return;
    for (const content of contents) this.keepServer(content);
  }

  forget(id: string): void {
    this.server.delete(id);
    this.drafts.delete(id);
    this.clearTimer(id);
  }

  view(id: string): Content | null {
    const base = this.server.get(id);
    if (!base) return null;
    const draft = this.drafts.get(id);
    return draft ? overlay(base, draft) : base;
  }

  conflictOf(id: string): Content | null {
    return this.drafts.get(id)?.conflict ?? null;
  }

  remoteOf(id: string): boolean {
    return this.drafts.get(id)?.remote ?? false;
  }

  dirty(id?: string): boolean {
    if (id) return this.drafts.get(id)?.dirty ?? false;
    return [...this.drafts.values()].some((draft) => draft.dirty);
  }

  /** 还有未解决的服务端冲突或远端标记。这种草稿不参与撤销。 */
  hasConflict(): boolean {
    for (const draft of this.drafts.values()) {
      if (draft.conflict || draft.remote) return true;
    }
    return false;
  }

  edit(id: string, patch: ContentDraftPatch): void {
    const current = this.server.get(id);
    if (!current) return;
    const draft = this.drafts.get(id) ?? {
      baseRevision: current.revision,
      generation: 0,
      dirty: false,
      conflict: null,
      remote: false,
    };
    Object.assign(draft, patch);
    draft.generation += 1;
    draft.dirty = true;
    this.drafts.set(id, draft);
    this.draftTick += 1;
    this.saveState = 'dirty';
    this.error = '';
    this.schedule(id);
  }

  /** 编辑器整篇换成当前 view。普通按键保存不调用，避免把光标打回开头。 */
  applyExternal(id: string): void {
    this.applied.set(id, (this.applied.get(id) ?? 0) + 1);
    this.externalTick += 1;
  }

  externalMark(id: string): number {
    return this.applied.get(id) ?? 0;
  }

  /**
   * 失焦或 ⌘S。立刻提交，不等 debounce。
   * 没有脏草稿或已经写上时为 true；冲突、失败或账号已经切换时为 false。
   */
  flush(id?: string): Promise<boolean> {
    if (id) {
      this.clearTimer(id);
      return this.lane(id).run(() => this.write(id));
    }
    const ids = [...this.drafts.keys()];
    if (ids.length === 0) return Promise.resolve(true);
    return Promise.all(ids.map((item) => this.flush(item))).then((results) => results.every(Boolean));
  }

  async retry(id: string): Promise<void> {
    const draft = this.drafts.get(id);
    if (!draft) return;
    if (draft.conflict) draft.baseRevision = draft.conflict.revision;
    draft.conflict = null;
    draft.remote = false;
    draft.dirty = true;
    await this.flush(id);
  }

  acceptServer(id: string): void {
    const draft = this.drafts.get(id);
    if (draft?.conflict) {
      this.server.set(id, draft.conflict);
      this.bump(id);
    }
    this.drafts.delete(id);
    this.clearTimer(id);
    this.applyExternal(id);
    this.saveState = 'saved';
    this.error = '';
  }

  noteRemote(id: string): boolean {
    const draft = this.drafts.get(id);
    if (!draft?.dirty) return false;
    draft.remote = true;
    this.saveState = 'conflict';
    return true;
  }

  async refresh(id: string): Promise<void> {
    const mark = this.seen.get(id) ?? 0;
    const epoch = this.epoch;
    const result = await this.api.getContent(id);
    if (epoch !== this.epoch || (this.seen.get(id) ?? 0) !== mark) return;
    if (!result.ok) return;
    this.keepServer(result.data.content);
  }

  private schedule(id: string): void {
    this.clearTimer(id);
    const timer = setTimeout(() => {
      this.timers.delete(id);
      void this.flush(id);
    }, saveDelayMs);
    this.timers.set(id, timer);
  }

  private async write(id: string): Promise<boolean> {
    const epoch = this.epoch;
    const draft = this.drafts.get(id);
    const base = this.server.get(id);
    if (!draft?.dirty || !base) return true;
    if (draft.conflict) return false;
    const generation = draft.generation;
    const body = patchBody(base, draft);
    if (!body) {
      if (this.drafts.get(id)?.generation === generation) {
        this.drafts.delete(id);
        this.saveState = 'saved';
      }
      return true;
    }
    this.saveState = 'saving';
    const result = await this.api.updateContent(id, body);
    if (epoch !== this.epoch) return false;
    const latest = this.drafts.get(id);
    if (!result.ok) {
      if (result.status === 409) {
        const detail = await this.api.getContent(id);
        if (epoch !== this.epoch) return false;
        const still = this.drafts.get(id);
        if (still) {
          const incoming = detail.ok ? detail.data.content : null;
          const currentRevision = this.server.get(id)?.revision ?? 0;
          const conflictRevision = still.conflict?.revision ?? still.baseRevision;
          if (incoming && incoming.revision > still.baseRevision && incoming.revision > conflictRevision && incoming.revision >= currentRevision) {
            still.conflict = incoming;
            this.bump(id);
          }
          still.dirty = true;
          still.remote = false;
        }
        this.saveState = 'conflict';
        this.error = result.message;
        return false;
      }
      this.saveState = 'failed';
      this.error = result.message;
      return false;
    }
    const stored = this.server.get(id);
    const incoming = result.data.content;
    const fresh = !stored || incoming.revision >= stored.revision;
    if (fresh) {
      this.server.set(id, incoming);
      this.bump(id);
    }
    if (!latest || latest.generation === generation) {
      if (fresh) {
        this.drafts.delete(id);
        this.saveState = 'saved';
        this.error = '';
      } else {
        this.saveState = latest?.dirty ? 'dirty' : 'saved';
      }
    } else if (fresh) {
      latest.baseRevision = incoming.revision;
      latest.conflict = null;
      this.saveState = 'dirty';
    } else {
      latest.baseRevision = Math.max(latest.baseRevision, stored?.revision ?? latest.baseRevision);
      this.saveState = 'dirty';
    }
    if (fresh) this.onHistory?.(result.data.history, result.data.tombstone);
    return true;
  }

  private keepServer(content: Content): void {
    const current = this.server.get(content.id);
    const draft = this.drafts.get(content.id);
    if (current && content.revision < current.revision) return;
    if (draft && content.revision < draft.baseRevision) return;
    if (draft?.dirty) {
      if (content.revision === draft.baseRevision) return;
      if (draft.conflict && content.revision <= draft.conflict.revision) return;
      draft.conflict = content;
      draft.remote = true;
      this.saveState = 'conflict';
      this.bump(content.id);
      return;
    }
    if (!current || content.revision > current.revision) {
      this.server.set(content.id, content);
      this.bump(content.id);
    }
    if (draft && !draft.dirty) this.drafts.delete(content.id);
  }

  private bump(id: string): void {
    this.seen.set(id, (this.seen.get(id) ?? 0) + 1);
  }

  private lane(id: string): SerialQueue {
    const existing = this.lanes.get(id);
    if (existing) return existing;
    const created = new SerialQueue();
    this.lanes.set(id, created);
    return created;
  }

  private clearTimer(id: string): void {
    const timer = this.timers.get(id);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.timers.delete(id);
  }
}

function overlay(base: Content, draft: Draft): Content {
  const title = draft.title ?? base.title;
  const summary = draft.summary ?? base.summary;
  const presentation = draft.presentation
    ? { template: draft.presentation.template, attributes: draft.presentation.attributes }
    : { template: base.template, attributes: base.attributes };
  if (base.kind === 'code') {
    return {
      ...base,
      title,
      summary,
      ...presentation,
      payload: {
        language: draft.codeLanguage ?? base.payload.language,
        source: draft.code ?? base.payload.source,
      },
    } as Content;
  }
  if (base.kind === 'formula') {
    return {
      ...base,
      title,
      summary,
      ...presentation,
      payload: { latex: draft.formula ?? base.payload.latex },
    } as Content;
  }
  if (base.kind === 'image') {
    return {
      ...base,
      title,
      summary,
      ...presentation,
      payload: {
        assetId: draft.assetId ?? base.payload.assetId,
        caption: draft.caption ?? base.payload.caption,
      },
    } as Content;
  }
  const doc = draft.doc ?? base.payload.doc;
  return {
    ...base,
    title,
    summary,
    ...presentation,
    payload: draft.doc ? { doc, plain: deriveRichPlain(doc) } : base.payload,
  } as Content;
}

function patchBody(base: Content, draft: Draft): Record<string, unknown> | null {
  const body: Record<string, unknown> = { expectedRevision: draft.baseRevision };
  let changed = false;
  if (draft.title !== undefined && draft.title !== base.title) {
    body.title = draft.title;
    changed = true;
  }
  if (draft.summary !== undefined && draft.summary !== base.summary) {
    body.summary = draft.summary;
    changed = true;
  }
  if (draft.presentation && !samePresentation(base, draft.presentation)) {
    body.presentation = draft.presentation;
    changed = true;
  }
  if (base.kind === 'text' && draft.doc && JSON.stringify(draft.doc) !== JSON.stringify(base.payload.doc)) {
    body.payload = { doc: draft.doc };
    changed = true;
  }
  if (base.kind === 'code') {
    const language = draft.codeLanguage ?? base.payload.language;
    const source = draft.code ?? base.payload.source;
    if (language !== base.payload.language || source !== base.payload.source) {
      body.payload = { language, source };
      changed = true;
    }
  } else if (base.kind === 'formula' && draft.formula !== undefined && draft.formula !== base.payload.latex) {
    body.payload = { latex: draft.formula };
    changed = true;
  } else if (base.kind === 'image') {
    const assetId = draft.assetId ?? base.payload.assetId;
    const caption = draft.caption ?? base.payload.caption;
    if (assetId !== base.payload.assetId || caption !== base.payload.caption) {
      body.payload = { assetId, caption };
      changed = true;
    }
  }
  return changed ? body : null;
}

function samePresentation(base: Content, next: TemplateState): boolean {
  return base.template === next.template && JSON.stringify(base.attributes) === JSON.stringify(next.attributes);
}
