import { Service } from '@rabjs/react';
import type {
  Board,
  BoardCommand,
  BoardCommandRequest,
  BoardRelationView,
  BoardSnapshot,
  CanvasLiveEvent,
  CanvasSearchHit,
  Content,
  ContentSummary,
  DisplayMode,
  HistoryRecord,
  KnowledgeRelation,
  MaterialLink,
  Point,
  RelationAppearance,
  Size,
  TextStyle,
  Tombstone,
} from '@unfold/dto';
import { clientId } from '../../shared/live/client-id.js';
import { CanvasApi } from './api.js';
import { blankContent, placeSize, placedItem, type PlaceKind } from './create.js';
import { ContentService } from './content.service.js';
import { historyStep, pushHistoryStep, type HistoryStep } from './history.js';
import { startCanvasLive, type CanvasLiveHandlers } from './live.js';
import { applyPatch, projectionsOf } from './patch.js';
import { SerialQueue } from './serial.js';
import { clearViewport } from './viewport.js';

export type BoardPhase = 'idle' | 'loading' | 'ready' | 'empty' | 'error' | 'missing';
export type ListPhase = 'idle' | 'loading' | 'ready' | 'empty' | 'error';
export type BoardSaveState = 'idle' | 'saving' | 'saved' | 'failed' | 'conflict';

type BoardRetry = {
  request: BoardCommandRequest;
  status: number;
  message: string;
  epoch: number;
};

type HeldCommand = {
  command: BoardCommand;
  mutationId: string;
  epoch: number;
};

type BoardLane = {
  queue: SerialQueue;
  cache: BoardSnapshot | null;
  undo: HistoryStep[];
  redo: HistoryStep[];
  retry: BoardRetry | null;
  /** 失败之后已经接受、还没发出的命令。顺序与接受顺序一致。 */
  waiting: HeldCommand[];
};

/** 一次写入开始时的账号和画布。响应只能回到这一对上。 */
export type WriteScope = {
  epoch: number;
  boardId: string | null;
};

type RelationDraft = {
  label: string;
  description: string;
  generation: number;
  dirty: boolean;
  failed: boolean;
  conflict: boolean;
  error: string;
};

function blankRelationDraft(label: string, description: string): RelationDraft {
  return {
    label,
    description,
    generation: 0,
    dirty: false,
    failed: false,
    conflict: false,
    error: '',
  };
}

export type OwnerSavePhase = 'idle' | 'dirty' | 'saving' | 'failed' | 'conflict';

/** 顶栏把画布命令、正文、关系草稿和材料失败合成一个状态。 */
export function canvasSaveLabel(board: string, content: string, dirty: boolean, owner: OwnerSavePhase): string {
  if (board === 'conflict' || content === 'conflict' || owner === 'conflict') return '有冲突';
  if (board === 'failed' || content === 'failed' || owner === 'failed') return '保存失败';
  if (board === 'saving' || content === 'saving' || owner === 'saving') return '保存中';
  if (dirty || content === 'dirty' || owner === 'dirty') return '未保存';
  return '已保存';
}

/** 一次添加材料。create 还没确认写上；link 表示内容已在，只差关联。 */
export type PendingMaterial = {
  ownerKind: MaterialLink['ownerKind'];
  ownerId: string;
  contentId: string;
  kind: 'text' | 'code' | 'formula' | 'image';
  phase: 'create' | 'link';
  assetId?: string;
  error: string;
};

/** 画布库、打开的画布、命令队列和会话历史。选择与拖动中间帧不放在这里。 */
export class WorkspaceService extends Service {
  account: string | null = null;
  boards: Board[] = [];
  listPhase: ListPhase = 'idle';
  boardPhase: BoardPhase = 'idle';
  error = '';
  saveState: BoardSaveState = 'idle';
  remoteNote = '';
  snapshot: BoardSnapshot | null = null;
  hits: CanvasSearchHit[] = [];
  unplaced: ContentSummary[] = [];
  unplacedCursor: string | null = null;
  unplacedLoading = false;
  unplacedError = '';
  library: ContentSummary[] = [];
  libraryCursor: string | null = null;
  libraryLoading = false;
  libraryError = '';
  focusItemId: string | null = null;
  /** 每次定位加一。同一项再次定位时视图仍会对准。 */
  focusSeq = 0;
  /** 关系草稿变化时加一。草稿本身放在 Map 里，单改 Map 不会通知界面。 */
  relationTick = 0;
  /** 未关联材料变化时加一。 */
  materialTick = 0;
  /** 主人队列开始或结束时加一。 */
  ownerTick = 0;
  undoSteps: HistoryStep[] = [];
  redoSteps: HistoryStep[] = [];

  private epoch = 0;
  private boardId: string | null = null;
  private openTicket = 0;
  private listTicket = 0;
  private searchTicket = 0;
  private libraryTicket = 0;
  private unplacedTicket = 0;
  private ownerLanes = new Map<string, SerialQueue>();
  private relationDrafts = new Map<string, RelationDraft>();
  private pendingMaterials: PendingMaterial[] = [];
  private lanes = new Map<string, BoardLane>();
  private gesture: {
    id: string;
    boardId: string;
    epoch: number;
    items: Map<string, { id: string; position: Point; size: Size }>;
  } | null = null;
  private mutations = new Set<string>();
  private contents: ContentService | null = null;
  private stopLive: (() => void) | null = null;

  private readonly api: CanvasApi;
  private readonly connect: (handlers: CanvasLiveHandlers) => () => void;
  private readonly client: string;

  constructor(
    api?: CanvasApi,
    connect: (handlers: CanvasLiveHandlers) => () => void = startCanvasLive,
    client = clientId(),
  ) {
    super();
    // bindServices 会把容器作为第一个参数传进来。那不是 CanvasApi，不能盖住默认客户端。
    this.api = api instanceof CanvasApi ? api : new CanvasApi();
    this.connect = connect;
    this.client = client;
  }

  get openedId(): string | null {
    return this.boardId;
  }

  get items() {
    return this.snapshot?.items ?? [];
  }

  get projections() {
    return this.snapshot?.projections ?? [];
  }

  get canUndo(): boolean {
    return this.undoSteps.length > 0;
  }

  get canRedo(): boolean {
    return this.redoSteps.length > 0;
  }

  get retryMessage(): string {
    if (!this.boardId) return '';
    return this.lanes.get(this.boardId)?.retry?.message ?? '';
  }

  attach(username: string | null, content: ContentService): void {
    this.contents = content;
    content.onHistory = (history, tombstone) => {
      if (!this.live(this.epoch)) return;
      this.noteHistory(history, tombstone);
    };
    if (username === this.account) return;
    const previous = this.account;
    this.epoch += 1;
    this.stopLive?.();
    this.stopLive = null;
    if (previous) clearViewport(previous);
    this.account = username;
    this.clearBoard();
    content.reset();
  }

  listen(): () => void {
    this.stopLive?.();
    if (!this.account) return () => undefined;
    const stop = this.connect({
      clientId: this.client,
      onEvent: (event) => this.acceptLive(event),
      onPull: () => {
        void this.pull();
      },
    });
    this.stopLive = stop;
    return () => {
      stop();
      if (this.stopLive === stop) this.stopLive = null;
    };
  }

  async loadBoards(): Promise<void> {
    const epoch = this.epoch;
    const ticket = ++this.listTicket;
    if (!this.account) return;
    this.listPhase = 'loading';
    const items: Board[] = [];
    let cursor: string | undefined;
    try {
      for (let page = 0; page < 20; page += 1) {
        const result = await this.api.listBoards(cursor ? { cursor } : {});
        if (!this.live(epoch) || ticket !== this.listTicket) return;
        if (!result.ok) {
          this.listPhase = 'error';
          this.error = result.message;
          return;
        }
        items.push(...result.data.items);
        if (!result.data.nextCursor) break;
        cursor = result.data.nextCursor;
      }
    } catch (error) {
      if (!this.live(epoch) || ticket !== this.listTicket) return;
      this.listPhase = 'error';
      this.error = error instanceof Error ? error.message : '没有完成';
      return;
    }
    if (!this.live(epoch) || ticket !== this.listTicket) return;
    this.boards = items;
    this.listPhase = items.length ? 'ready' : 'empty';
  }

  async openBoard(id: string): Promise<void> {
    const epoch = this.epoch;
    const ticket = ++this.openTicket;
    const switching = this.boardId !== id;
    if (switching) this.activate(id);
    else if (this.snapshot?.board.id !== id) this.boardPhase = 'loading';
    const result = await this.api.snapshot(id);
    if (!this.live(epoch)) return;
    if (!result.ok) {
      if (ticket !== this.openTicket || this.boardId !== id) return;
      this.boardPhase = 'error';
      this.error = result.message;
      return;
    }
    if (ticket !== this.openTicket || this.boardId !== id) {
      this.storeSnapshot({ ...result.data, projections: projectionsOf(result.data) }, epoch);
      return;
    }
    if (this.lane(id).retry) {
      this.remoteNote = '别处有更新。刷新会放弃还没提交的移动。';
      return;
    }
    this.storeSnapshot({ ...result.data, projections: projectionsOf(result.data) }, epoch);
  }

  async pull(): Promise<void> {
    if (!this.live(this.epoch)) return;
    const retrying = this.boardId ? this.lanes.get(this.boardId)?.retry : undefined;
    if (this.contents?.dirty() || retrying) {
      this.remoteNote = '有未提交的修改，没有用远端内容覆盖。';
      return;
    }
    const id = this.boardId;
    if (!id) {
      await this.loadBoards();
      return;
    }
    const epoch = this.epoch;
    const ticket = ++this.openTicket;
    const result = await this.api.snapshot(id);
    if (!this.live(epoch) || ticket !== this.openTicket || this.boardId !== id) return;
    if (!result.ok) return;
    if (this.lane(id).retry) {
      this.remoteNote = '别处有更新。刷新会放弃还没提交的移动。';
      return;
    }
    this.storeSnapshot({ ...result.data, projections: projectionsOf(result.data) }, epoch);
  }

  acceptLive(event: CanvasLiveEvent): void {
    if (!this.live(this.epoch)) return;
    if (event.clientId === this.client) return;
    if (event.mutationId && this.mutations.has(event.mutationId)) return;
    if (event.resource === 'content') {
      if (this.contents?.noteRemote(event.id)) {
        this.remoteNote = '内容已在别处更新，本地草稿还在。';
        return;
      }
      void this.contents?.refresh(event.id);
      return;
    }
    if (event.resource === 'board' && event.id !== this.boardId) {
      void this.loadBoards();
      return;
    }
    void this.pull();
  }

  async createBoard(title: string): Promise<string | null> {
    const epoch = this.epoch;
    const result = await this.api.createBoard({ id: crypto.randomUUID(), title });
    if (!this.live(epoch)) return null;
    if (!result.ok) {
      this.error = result.message;
      return null;
    }
    this.noteHistory(result.data.history, result.data.tombstone, epoch);
    this.upsertBoard(result.data.board);
    this.listPhase = 'ready';
    return result.data.board.id;
  }

  async renameBoard(title: string): Promise<void> {
    const id = this.boardId;
    const epoch = this.epoch;
    if (!id) return;
    await this.lane(id).queue.run(() => this.patchBoard(id, title, epoch));
  }

  /** 画布库里改一块没打开的画布。打开中的画布走命令队列，避免和布局修订打架。 */
  async renameListed(id: string, title: string): Promise<void> {
    if (id === this.boardId) {
      await this.renameBoard(title);
      return;
    }
    await this.patchBoard(id, title);
  }

  async deleteBoard(id: string): Promise<boolean> {
    const epoch = this.epoch;
    const board = this.boards.find((item) => item.id === id) ?? (this.snapshot?.board.id === id ? this.snapshot.board : null);
    if (!board) return false;
    const result = await this.api.deleteBoard(id, { expectedRevision: board.revision });
    if (!this.live(epoch)) return false;
    if (!result.ok) {
      this.error = result.message;
      return false;
    }
    this.boards = this.boards.filter((item) => item.id !== id);
    this.listPhase = this.boards.length ? 'ready' : 'empty';
    this.noteHistory(result.data.history, result.data.tombstone, epoch, id);
    if (this.boardId === id) {
      this.snapshot = null;
      this.boardId = null;
      this.boardPhase = 'missing';
      this.undoSteps = [];
      this.redoSteps = [];
    }
    return true;
  }

  async search(q: string, scope: 'board' | 'account' = 'board'): Promise<void> {
    const epoch = this.epoch;
    const ticket = ++this.searchTicket;
    if (!q.trim()) {
      this.hits = [];
      return;
    }
    const boardId = scope === 'board' ? (this.boardId ?? undefined) : undefined;
    const result = await this.api.search(boardId ? { q, boardId } : { q });
    if (!this.live(epoch) || ticket !== this.searchTicket) return;
    if (!result.ok) {
      this.error = result.message;
      return;
    }
    this.hits = result.data.hits;
  }

  async loadLibrary(): Promise<void> {
    await this.loadContentPage('library', false);
  }

  async loadMoreLibrary(): Promise<void> {
    await this.loadContentPage('library', true);
  }

  async loadUnplaced(): Promise<void> {
    await this.loadContentPage('unplaced', false);
  }

  async loadMoreUnplaced(): Promise<void> {
    await this.loadContentPage('unplaced', true);
  }

  focus(itemId: string | null): void {
    if (itemId === null) {
      this.focusItemId = null;
      this.focusSeq = 0;
      return;
    }
    this.focusSeq += 1;
    this.focusItemId = itemId;
  }

  /** 账号还在时记下这次写入。之后每次等待都用 liveWrite 核对。 */
  captureWrite(): WriteScope | null {
    if (!this.live(this.epoch)) return null;
    return { epoch: this.epoch, boardId: this.boardId };
  }

  liveWrite(scope: WriteScope): boolean {
    return this.live(scope.epoch);
  }

  /** 打开中的画布用当前快照，其余用那一块自己的缓存。 */
  boardSnapshot(boardId: string | null): BoardSnapshot | null {
    if (!boardId) return null;
    if (this.snapshot?.board.id === boardId) return this.snapshot;
    return this.lanes.get(boardId)?.cache ?? null;
  }

  materialIdsOf(boardId: string | null, ownerKind: MaterialLink['ownerKind'], ownerId: string): string[] {
    const linked = (this.boardSnapshot(boardId)?.materials ?? [])
      .filter((link) => link.ownerKind === ownerKind && link.ownerId === ownerId)
      .sort((left, right) => left.order - right.order || left.contentId.localeCompare(right.contentId))
      .map((link) => link.contentId);
    const pending = this.pendingMaterial(ownerKind, ownerId);
    if (pending?.phase === 'link' && !linked.includes(pending.contentId)) return [...linked, pending.contentId];
    return linked;
  }

  pendingMaterial(ownerKind: MaterialLink['ownerKind'], ownerId: string): PendingMaterial | null {
    void this.materialTick;
    return this.pendingMaterials.find((item) => item.ownerKind === ownerKind && item.ownerId === ownerId) ?? null;
  }

  holdPendingMaterial(pending: PendingMaterial): void {
    this.pendingMaterials = [
      ...this.pendingMaterials.filter((item) => item.ownerKind !== pending.ownerKind || item.ownerId !== pending.ownerId),
      pending,
    ];
    this.materialTick += 1;
  }

  clearPendingMaterial(ownerKind: MaterialLink['ownerKind'], ownerId: string): void {
    const next = this.pendingMaterials.filter((item) => item.ownerKind !== ownerKind || item.ownerId !== ownerId);
    if (next.length === this.pendingMaterials.length) return;
    this.pendingMaterials = next;
    this.materialTick += 1;
  }

  /** 冲突后把关系修订写成服务端当前值，下一次材料提交用新的 expectedRevision。 */
  noteRelation(relation: KnowledgeRelation, scope: WriteScope): void {
    if (!this.liveWrite(scope) || !scope.boardId) return;
    const snapshot = this.boardSnapshot(scope.boardId);
    if (!snapshot) return;
    const index = snapshot.relations.findIndex((item) => item.id === relation.id);
    if (index < 0) return;
    const relations = snapshot.relations.slice();
    relations[index] = relation;
    const next = { ...snapshot, relations, projections: projectionsOf({ ...snapshot, relations }) };
    const stored = this.lanes.get(scope.boardId) ?? this.lane(snapshot.board.id);
    stored.cache = next;
    if (this.boardId === scope.boardId) this.snapshot = next;
  }

  /** 同一位主人的关系文字、材料和副本按接受顺序写。不要在任务里面再次进入同一条队列，也不要在任务里等待它结束。 */
  runOwner<T>(ownerKind: string, ownerId: string, job: () => Promise<T>): Promise<T> {
    const key = `${ownerKind}:${ownerId}`;
    const existing = this.ownerLanes.get(key);
    const lane = existing ?? new SerialQueue();
    if (!existing) this.ownerLanes.set(key, lane);
    const result = lane.run(job);
    this.ownerTick += 1;
    void result.finally(() => {
      this.ownerTick += 1;
    });
    return result;
  }

  /** 关系草稿、材料失败和还在写的主人队列。不含正文和画布命令。 */
  ownerSavePhase(): OwnerSavePhase {
    void this.ownerTick;
    void this.relationTick;
    void this.materialTick;
    let phase: OwnerSavePhase = 'idle';
    for (const draft of this.relationDrafts.values()) {
      if (draft.conflict) phase = 'conflict';
      else if (draft.failed && phase !== 'conflict') phase = 'failed';
      else if (draft.dirty && phase === 'idle') phase = 'dirty';
    }
    if (this.pendingMaterials.some((item) => item.error !== '') && phase !== 'conflict') phase = 'failed';
    if (phase === 'conflict' || phase === 'failed') return phase;
    if (this.ownerBusy()) return 'saving';
    return phase;
  }

  saveStatus(): string {
    const contents = this.contents;
    return canvasSaveLabel(
      this.saveState,
      contents?.saveState ?? 'idle',
      contents?.dirty() ?? false,
      this.ownerSavePhase(),
    );
  }

  /** 离开页面前还有正文、关系、材料或画布命令没写上。 */
  leaveBlocked(): boolean {
    return this.saveStatus() !== '已保存';
  }

  /** ⌘S。正文和关系草稿一起提交。材料写入已经在主人队列里。 */
  flushShortcut(): Promise<void> {
    const content = this.contents?.flush() ?? Promise.resolve(true);
    const relations = this.flushRelations();
    return Promise.all([content, relations]).then(() => undefined);
  }

  relationText(id: string): { label: string; description: string; dirty: boolean; failed: boolean; error: string } | null {
    const draft = this.relationDrafts.get(id);
    if (!draft || (!draft.dirty && !draft.failed)) return null;
    return {
      label: draft.label,
      description: draft.description,
      dirty: draft.dirty,
      failed: draft.failed,
      error: draft.error,
    };
  }

  editRelationText(id: string, patch: { label?: string; description?: string }): void {
    const relation = this.findRelation(id);
    const draft = this.relationDrafts.get(id) ?? blankRelationDraft(relation?.label ?? '', relation?.description ?? '');
    if (patch.label !== undefined) draft.label = patch.label;
    if (patch.description !== undefined) draft.description = patch.description;
    draft.generation += 1;
    draft.dirty = true;
    draft.failed = false;
    draft.conflict = false;
    draft.error = '';
    this.relationDrafts.set(id, draft);
    this.relationTick += 1;
  }

  flushRelation(id: string): Promise<void> {
    const scope = this.captureWrite();
    if (!scope) return Promise.resolve();
    return this.runOwner('relation', id, () => this.writeRelation(id, scope));
  }

  async deleteRelation(id: string): Promise<boolean> {
    const scope = this.captureWrite();
    if (!scope) return false;
    return this.runOwner('relation', id, async () => {
      if (!this.liveWrite(scope)) return false;
      const relation = this.relationOn(scope.boardId, id);
      if (!relation) return false;
      const result = await this.api.deleteRelation(id, { expectedRevision: relation.revision });
      if (!this.liveWrite(scope)) return false;
      if (!result.ok) {
        const draft = this.relationDrafts.get(id) ?? blankRelationDraft(relation.label, relation.description);
        draft.failed = true;
        draft.conflict = result.status === 409;
        draft.error = result.message;
        this.relationDrafts.set(id, draft);
        this.relationTick += 1;
        return false;
      }
      this.relationDrafts.delete(id);
      this.acceptWrite(result.data.history, result.data.tombstone, scope);
      this.relationTick += 1;
      return true;
    });
  }

  stageMove(gestureId: string, item: { id: string; position: Point; size: Size }): void {
    if (!this.boardId) return;
    if (!this.gesture || this.gesture.id !== gestureId) {
      this.gesture = { id: gestureId, boardId: this.boardId, epoch: this.epoch, items: new Map() };
    }
    this.gesture.items.set(item.id, item);
  }

  async commitGesture(gestureId: string): Promise<void> {
    if (!this.gesture || this.gesture.id !== gestureId || this.gesture.items.size === 0) return;
    const items = [...this.gesture.items.values()];
    const boardId = this.gesture.boardId;
    const epoch = this.gesture.epoch;
    this.gesture = null;
    await this.submit({ type: 'move_resize', items }, crypto.randomUUID(), boardId, epoch);
  }

  async placeRegion(layout: 'free' | 'mindmap', position: Point): Promise<void> {
    const boardId = this.boardId;
    const epoch = this.epoch;
    if (!boardId) return;
    const contentId = crypto.randomUUID();
    const itemId = crypto.randomUUID();
    const kind: PlaceKind = layout === 'mindmap' ? 'topic' : 'note';
    const placed = placedItem({ id: itemId, contentId, position, kind });
    await this.submit(
      { type: 'create_content_and_place', content: blankContent(contentId, kind), item: placed.item },
      crypto.randomUUID(),
      boardId,
      epoch,
    );
    await this.groupOn(boardId, epoch, [itemId], layout);
  }

  placeAt(kind: PlaceKind, position: Point): Promise<void> {
    const contentId = crypto.randomUUID();
    const placed = placedItem({ id: crypto.randomUUID(), contentId, position, kind });
    return this.submit({ type: 'create_content_and_place', content: blankContent(contentId, kind), item: placed.item });
  }

  async placeImage(file: File, position: Point): Promise<void> {
    const epoch = this.epoch;
    const boardId = this.boardId;
    if (!boardId) return;
    const uploaded = await this.api.createAsset(crypto.randomUUID(), file);
    if (!this.live(epoch)) return;
    if (!uploaded.ok) {
      if (this.boardId === boardId) {
        this.error = uploaded.message;
        this.saveState = 'failed';
      }
      return;
    }
    const contentId = crypto.randomUUID();
    const placed = placedItem({ id: crypto.randomUUID(), contentId, position, kind: 'image' });
    await this.submit({
      type: 'create_content_and_place',
      content: blankContent(contentId, 'image', uploaded.data.asset.id),
      item: placed.item,
    }, crypto.randomUUID(), boardId, epoch);
  }

  placeBoardRef(targetBoardId: string, position: Point): Promise<void> {
    return this.submit({
      type: 'place_board_ref',
      item: {
        id: crypto.randomUUID(),
        kind: 'board_ref',
        targetBoardId,
        regionId: null,
        treeParentItemId: null,
        order: 0,
        position,
        size: { width: 240, height: 96 },
        display: 'compact',
        style: null,
        collapsed: false,
      },
    });
  }

  placeExisting(contentId: string, position: Point): Promise<void> {
    return this.placeOnBoard(this.boardId, contentId, position);
  }

  /** 把已有内容放到指定画布。另一块画布还没打开时先读它的修订。 */
  async placeOnBoard(boardId: string | null, contentId: string, position: Point): Promise<void> {
    const epoch = this.epoch;
    const stamp = this.contents?.stamp();
    if (!boardId || !this.live(epoch)) return;
    if (this.revisionOf(boardId) === null) {
      const loaded = await this.api.getBoard(boardId);
      if (!this.live(epoch) || (stamp !== undefined && this.contents?.stamp() !== stamp)) return;
      if (!loaded.ok) {
        if (this.boardId === boardId) this.error = loaded.message;
        return;
      }
      this.upsertBoard(loaded.data.board);
    }
    let known = this.contents?.view(contentId);
    if (!known) {
      const detail = await this.api.getContent(contentId);
      if (!this.live(epoch) || (stamp !== undefined && this.contents?.stamp() !== stamp)) return;
      if (!detail.ok) {
        if (this.boardId === boardId) this.error = detail.message;
        return;
      }
      this.contents?.ingest([detail.data.content], stamp);
      known = detail.data.content;
    }
    const kind: PlaceKind = known.kind === 'code' || known.kind === 'formula' || known.kind === 'image' ? known.kind : 'note';
    const placed = placedItem({ id: crypto.randomUUID(), contentId, position, kind });
    await this.submit({ type: 'place_content', item: placed.item }, crypto.randomUUID(), boardId, epoch);
  }

  /** 账号级写入的历史。材料、关系和导入之外的正文仍走内容队列。scope 是请求发出时记下的账号和画布。 */
  acceptWrite(history: HistoryRecord, tombstone: Tombstone | null, scope: WriteScope): void {
    if (!this.live(scope.epoch)) return;
    this.applyReturned(history, scope.epoch, scope.boardId);
    this.noteHistory(history, tombstone, scope.epoch, scope.boardId);
  }

  /** 用接口返回的材料列表替换发起那块画布上一位主人的材料。 */
  rememberMaterials(
    ownerKind: MaterialLink['ownerKind'],
    ownerId: string,
    links: readonly MaterialLink[],
    extras: readonly Content[],
    scope: WriteScope,
  ): void {
    if (!this.live(scope.epoch) || !scope.boardId) return;
    const lane = this.lanes.get(scope.boardId);
    const snapshot = this.boardId === scope.boardId && this.snapshot?.board.id === scope.boardId
      ? this.snapshot
      : lane?.cache ?? null;
    if (!snapshot || snapshot.board.id !== scope.boardId) return;
    const contents = [...snapshot.contents];
    for (const content of extras) {
      const index = contents.findIndex((item) => item.id === content.id);
      if (index < 0) contents.push(content);
      else if (content.revision >= contents[index].revision) contents[index] = content;
    }
    const materials = snapshot.materials.filter((link) => link.ownerKind !== ownerKind || link.ownerId !== ownerId);
    for (const link of links) {
      const content = contents.find((item) => item.id === link.contentId) ?? extras.find((item) => item.id === link.contentId);
      const previous = snapshot.materials.find((item) => item.contentId === link.contentId);
      if (content) {
        materials.push({
          ownerKind: link.ownerKind,
          ownerId: link.ownerId,
          contentId: link.contentId,
          order: link.order,
          content: {
            id: content.id,
            title: content.title,
            summary: content.summary,
            kind: content.kind,
            template: content.template,
            revision: content.revision,
          },
        });
      } else if (previous) {
        materials.push({ ...previous, ownerKind: link.ownerKind, ownerId: link.ownerId, order: link.order });
      }
    }
    const next = { ...snapshot, contents, materials, projections: projectionsOf({ ...snapshot, contents }) };
    const stored = lane ?? this.lane(snapshot.board.id);
    stored.cache = next;
    if (this.boardId === scope.boardId) this.snapshot = next;
  }

  group(itemIds: string[], layout: 'free' | 'mindmap'): Promise<void> {
    return this.groupOn(this.boardId, this.epoch, itemIds, layout);
  }

  dissolve(regionId: string): Promise<void> {
    return this.submit({ type: 'dissolve_region', regionId });
  }

  addTopic(anchorItemId: string, mode: 'child' | 'sibling'): Promise<void> {
    const anchor = this.items.find((item) => item.id === anchorItemId);
    if (!anchor || anchor.kind === 'region' || !anchor.regionId) return Promise.resolve();
    const contentId = crypto.randomUUID();
    return this.submit({
      type: 'add_mindmap_item',
      regionId: anchor.regionId,
      mode,
      anchorItemId,
      content: blankContent(contentId, 'topic'),
      itemId: crypto.randomUUID(),
      size: placeSize('topic'),
      display: 'compact',
      style: 'card',
    });
  }

  reparent(itemId: string, parentItemId: string): Promise<void> {
    return this.submit({ type: 'reparent_mindmap', itemId, parentItemId });
  }

  join(itemId: string, parentItemId: string): Promise<void> {
    return this.submit({ type: 'join_mindmap', itemId, parentItemId });
  }

  detach(itemId: string): Promise<void> {
    return this.submit({ type: 'detach_mindmap', itemId });
  }

  collapse(itemId: string, collapsed: boolean): Promise<void> {
    return this.submit({ type: 'set_collapsed', itemId, collapsed });
  }

  remove(itemIds: string[]): Promise<void> {
    if (itemIds.length === 0) return Promise.resolve();
    return this.submit({ type: 'remove_items', itemIds });
  }

  present(itemId: string, display: DisplayMode, style: TextStyle | null): Promise<void> {
    return this.submit({ type: 'set_item_presentation', itemId, display, style });
  }

  renameRegion(regionId: string, title: string): Promise<void> {
    return this.submit({ type: 'update_region', regionId, title });
  }

  setRelationView(input: {
    relationId: string;
    fromItemId: string | null;
    toItemId: string | null;
    hidden: boolean;
    appearance: RelationAppearance | null;
  }): Promise<void> {
    return this.submit({ type: 'set_relation_view', ...input });
  }

  clearRelationView(relationId: string): Promise<void> {
    return this.submit({ type: 'clear_relation_view', relationId });
  }

  async createRelation(input: {
    fromContentId: string;
    toContentId: string;
    fromItemId: string;
    toItemId: string;
    label: string;
  }): Promise<boolean> {
    const epoch = this.epoch;
    const boardId = this.snapshot?.board.id ?? null;
    const revision = boardId ? this.revisionOf(boardId) : null;
    if (!boardId || revision === null) return false;
    const result = await this.api.createRelation({
      id: crypto.randomUUID(),
      fromContentId: input.fromContentId,
      toContentId: input.toContentId,
      label: input.label,
      description: '',
      board: {
        boardId,
        expectedRevision: revision,
        fromItemId: input.fromItemId,
        toItemId: input.toItemId,
        hidden: false,
        appearance: null,
      },
    });
    if (!this.live(epoch)) return false;
    if (!result.ok) {
      if (this.boardId === boardId) {
        this.error = result.message;
        this.saveState = result.status === 409 ? 'conflict' : 'failed';
      }
      return false;
    }
    this.applyReturned(result.data.history, epoch, boardId);
    this.ensureRelation(boardId, result.data.relation, result.data.view, epoch);
    this.noteHistory(result.data.history, result.data.tombstone, epoch, boardId);
    if (this.boardId === boardId) {
      this.saveState = 'saved';
      this.error = '';
    }
    return true;
  }

  async deleteContent(id: string): Promise<boolean> {
    const epoch = this.epoch;
    const boardId = this.boardId;
    const content = this.contents?.view(id);
    if (!content) return false;
    const usage = await this.api.contentUsage(id);
    if (!this.live(epoch)) return false;
    if (!usage.ok) {
      if (this.boardId === boardId) this.error = usage.message;
      return false;
    }
    const result = await this.api.deleteContent(id, {
      expectedRevision: content.revision,
      fingerprint: usage.data.fingerprint,
    });
    if (!this.live(epoch)) return false;
    if (!result.ok) {
      if (this.boardId === boardId) {
        this.error = result.message;
        this.saveState = result.status === 409 ? 'conflict' : 'failed';
      }
      return false;
    }
    this.contents?.forget(id);
    this.applyReturned(result.data.history, epoch, boardId);
    this.noteHistory(result.data.history, result.data.tombstone, epoch, boardId);
    if (this.boardId === boardId) {
      this.saveState = 'saved';
      this.error = '';
    }
    return true;
  }

  async undo(): Promise<void> {
    await this.applyLater('undo');
  }

  async redo(): Promise<void> {
    await this.applyLater('redo');
  }

  async retryBoard(): Promise<void> {
    const boardId = this.boardId;
    const epoch = this.epoch;
    if (!boardId || !this.live(epoch)) return;
    const lane = this.lanes.get(boardId);
    const pending = lane?.retry;
    if (!pending || !lane) return;
    if (pending.status === 409) {
      const loaded = await this.api.snapshot(boardId);
      if (!this.live(epoch) || lane.retry !== pending) return;
      if (!loaded.ok) {
        if (this.boardId === boardId) this.error = loaded.message;
        return;
      }
      this.storeSnapshot({ ...loaded.data, projections: projectionsOf(loaded.data) }, epoch);
      if (!this.live(epoch) || lane.retry !== pending) return;
      const revision = this.revisionOf(boardId);
      if (revision === null) return;
      const request: BoardCommandRequest = {
        expectedRevision: revision,
        mutationId: crypto.randomUUID(),
        command: pending.request.command,
      };
      lane.retry = null;
      await lane.queue.run(() => this.finishRetry(request, epoch, boardId));
      return;
    }
    const request = pending.request;
    lane.retry = null;
    await lane.queue.run(() => this.finishRetry(request, pending.epoch, boardId));
  }

  discardRetry(): void {
    const boardId = this.boardId;
    const lane = boardId ? this.lanes.get(boardId) : undefined;
    const dropped = lane?.waiting.length ?? 0;
    if (lane) {
      lane.retry = null;
      lane.waiting = [];
    }
    this.error = '';
    this.saveState = 'idle';
    this.remoteNote = dropped > 0 ? `已放弃这次操作，以及排在后面的 ${dropped} 步。` : '';
    if (boardId) void this.openBoard(boardId);
  }

  private async patchBoard(id: string, title: string, epoch = this.epoch): Promise<void> {
    if (!this.live(epoch)) return;
    const revision = this.revisionOf(id);
    if (revision === null) return;
    const result = await this.api.updateBoard(id, { expectedRevision: revision, title });
    if (!this.live(epoch)) return;
    if (!result.ok) {
      if (this.boardId === id) {
        this.error = result.message;
        this.saveState = result.status === 409 ? 'conflict' : 'failed';
      }
      return;
    }
    this.applyReturned(result.data.history, epoch, id);
    const lane = this.lanes.get(id);
    if (lane?.cache) lane.cache = { ...lane.cache, board: result.data.board };
    if (this.snapshot?.board.id === id) this.snapshot = { ...this.snapshot, board: result.data.board };
    this.upsertBoard(result.data.board);
    this.noteHistory(result.data.history, result.data.tombstone, epoch, id);
    if (this.boardId === id) {
      this.saveState = 'saved';
      this.error = '';
    }
  }

  private groupOn(boardId: string | null, epoch: number, itemIds: string[], layout: 'free' | 'mindmap'): Promise<void> {
    if (!boardId || itemIds.length === 0) return Promise.resolve();
    return this.submit({
      type: 'group',
      regionId: crypto.randomUUID(),
      layout,
      title: layout === 'mindmap' ? '脑图' : '分组',
      itemIds,
      rootItemId: layout === 'mindmap' ? (itemIds[0] ?? null) : null,
    }, crypto.randomUUID(), boardId, epoch);
  }

  private submit(
    command: BoardCommand,
    mutationId: string = crypto.randomUUID(),
    boardId: string | null = this.boardId,
    epoch: number = this.epoch,
  ): Promise<void> {
    if (!boardId) return Promise.resolve();
    const id = boardId;
    return this.lane(id).queue.run(() => this.sendCommand(command, mutationId, epoch, id));
  }

  private async finishRetry(request: BoardCommandRequest, epoch: number, boardId: string): Promise<void> {
    if (!this.live(epoch)) return;
    const lane = this.lane(boardId);
    if (lane.retry) {
      lane.waiting.unshift({ command: request.command, mutationId: request.mutationId, epoch });
      this.noteHeld(boardId);
      return;
    }
    const accepted = await this.dispatchCommand(request, epoch, boardId);
    if (accepted) await this.releaseWaiting(boardId);
    else this.noteHeld(boardId);
  }

  private async sendCommand(command: BoardCommand, mutationId: string, epoch: number, boardId: string): Promise<void> {
    if (!this.live(epoch)) return;
    const lane = this.lane(boardId);
    if (lane.retry) {
      lane.waiting.push({ command, mutationId, epoch });
      this.noteHeld(boardId);
      return;
    }
    const revision = this.revisionOf(boardId);
    if (revision === null) return;
    const accepted = await this.dispatchCommand({ expectedRevision: revision, mutationId, command }, epoch, boardId);
    if (accepted) await this.releaseWaiting(boardId);
  }

  private async dispatchCommand(request: BoardCommandRequest, epoch: number, boardId: string): Promise<boolean> {
    if (!this.live(epoch)) return false;
    const lane = this.lane(boardId);
    this.mutations.add(request.mutationId);
    if (this.boardId === boardId) this.saveState = 'saving';
    const result = await this.api.boardCommand(boardId, request);
    if (!this.live(epoch)) return false;
    if (!result.ok) {
      this.holdRetry(boardId, request, result.status, result.message, epoch);
      return false;
    }
    if (result.data.mutationId !== request.mutationId) {
      this.holdRetry(boardId, request, 0, '响应和这次操作对不上', epoch);
      return false;
    }
    lane.retry = null;
    this.noteHistory(result.data.history, result.data.tombstone, epoch, boardId);
    this.storeSnapshot({ ...result.data.snapshot, projections: projectionsOf(result.data.snapshot) }, epoch);
    if (this.boardId === boardId) {
      this.error = '';
      this.saveState = 'saved';
      if (lane.waiting.length === 0) this.remoteNote = '';
    }
    return true;
  }

  /** 失败停住之后，按接受顺序补发还没出过网的命令。每条只用当时记下的 mutationId。 */
  private async releaseWaiting(boardId: string): Promise<void> {
    const lane = this.lane(boardId);
    while (!lane.retry && lane.waiting.length > 0) {
      const next = lane.waiting.shift();
      if (!next) return;
      if (!this.live(next.epoch)) continue;
      const revision = this.revisionOf(boardId);
      if (revision === null) {
        lane.waiting.unshift(next);
        this.noteHeld(boardId);
        return;
      }
      const accepted = await this.dispatchCommand({
        expectedRevision: revision,
        mutationId: next.mutationId,
        command: next.command,
      }, next.epoch, boardId);
      if (!accepted) {
        this.noteHeld(boardId);
        return;
      }
    }
  }

  private holdRetry(
    boardId: string,
    request: BoardCommandRequest,
    status: number,
    message: string,
    epoch: number,
  ): void {
    const lane = this.lane(boardId);
    lane.retry = { request, status, message, epoch };
    if (this.boardId !== boardId) return;
    this.saveState = status === 409 ? 'conflict' : 'failed';
    this.error = message;
    this.noteHeld(boardId);
  }

  private noteHeld(boardId: string): void {
    if (this.boardId !== boardId) return;
    const waiting = this.lanes.get(boardId)?.waiting.length ?? 0;
    if (waiting === 0) return;
    this.remoteNote = `这次操作还没成功，后面的 ${waiting} 步先留着。`;
  }

  private async applyLater(side: 'undo' | 'redo'): Promise<void> {
    const boardId = this.boardId;
    const epoch = this.epoch;
    if (!boardId || !this.live(epoch)) return;
    if (this.historyBlocked(boardId)) return;
    await this.contents?.flush();
    if (!this.stillHistory(boardId, epoch)) return;
    await this.settleOwners();
    if (!this.live(epoch)) return;
    if (this.boardId === boardId) await this.flushRelations();
    await this.settleOwners();
    if (!this.stillHistory(boardId, epoch) || this.ownerBlocksHistory()) return;
    await this.lane(boardId).queue.run(() => this.applyEdge(side, boardId, epoch));
  }

  /** 账号还在，且正文或这块画布的重试没有挡住历史。换画布不取消已经开始的撤销。 */
  private stillHistory(boardId: string, epoch: number): boolean {
    return this.live(epoch) && !this.historyBlocked(boardId) && !this.contentBlocksHistory();
  }

  /** 等已经接受的主人写入。不往队列里再塞撤销。 */
  private settleOwners(): Promise<void> {
    const waiting = [...this.ownerLanes.values()].map((lane) => lane.settled());
    return Promise.all(waiting).then(() => undefined);
  }

  private flushRelations(): Promise<void> {
    const ids = [...this.relationDrafts.entries()].filter(([, draft]) => draft.dirty).map(([id]) => id);
    if (ids.length === 0) return Promise.resolve();
    return Promise.all(ids.map((id) => this.flushRelation(id))).then(() => undefined);
  }

  private ownerBusy(): boolean {
    for (const lane of this.ownerLanes.values()) {
      if (lane.size > 0) return true;
    }
    return false;
  }

  /** 关系没写上，或材料失败记录还在。这种状态不发送历史。 */
  private ownerBlocksHistory(): boolean {
    for (const draft of this.relationDrafts.values()) {
      if (draft.dirty || draft.failed || draft.conflict) return true;
    }
    return this.pendingMaterials.some((item) => item.error !== '');
  }

  private historyBlocked(boardId: string): boolean {
    return Boolean(this.contents?.hasConflict() || this.lanes.get(boardId)?.retry);
  }

  /** 正文这次没写上时，不发送更早的历史。草稿和已有错误留在原地。 */
  private contentBlocksHistory(): boolean {
    const contents = this.contents;
    if (!contents) return false;
    if (contents.dirty() || contents.hasConflict()) return true;
    const state = contents.saveState;
    return state === 'dirty' || state === 'saving' || state === 'failed' || state === 'conflict';
  }

  private async applyEdge(side: 'undo' | 'redo', boardId: string, epoch: number): Promise<void> {
    if (!this.live(epoch) || this.historyBlocked(boardId) || this.contentBlocksHistory() || this.ownerBlocksHistory() || this.ownerBusy()) return;
    const lane = this.lane(boardId);
    const step = (side === 'undo' ? lane.undo : lane.redo).at(-1);
    if (!step) return;
    if (this.boardId === boardId) this.saveState = 'saving';
    const result = await this.api.applyHistory(step.historyId, { tombstoneRevision: step.tombstoneRevision });
    if (!this.live(epoch)) return;
    if (!result.ok) {
      if (this.boardId === boardId) {
        this.error = result.message;
        this.saveState = result.status === 409 ? 'conflict' : 'failed';
      }
      return;
    }
    const current = side === 'undo' ? lane.undo : lane.redo;
    if (current.at(-1)?.historyId === step.historyId) {
      if (side === 'undo') lane.undo = current.slice(0, -1);
      else lane.redo = current.slice(0, -1);
    }
    const remembered = historyStep(result.data.history.id, result.data.tombstone);
    if (side === 'undo') lane.redo = pushHistoryStep(lane.redo, remembered);
    else lane.undo = pushHistoryStep(lane.undo, remembered);
    if (this.boardId === boardId) {
      this.undoSteps = lane.undo;
      this.redoSteps = lane.redo;
    }
    this.applyReturned(result.data.history, epoch, boardId);
    if (this.boardId === boardId) {
      this.saveState = 'saved';
      this.error = '';
    }
  }

  private ensureRelation(boardId: string, relation: KnowledgeRelation, view: BoardRelationView | null, epoch: number): void {
    if (!this.live(epoch)) return;
    const lane = this.lane(boardId);
    const base = this.snapshot?.board.id === boardId ? this.snapshot : lane.cache;
    if (!base) return;
    const relations = base.relations.some((item) => item.id === relation.id)
      ? base.relations.map((item) => (item.id === relation.id ? relation : item))
      : [...base.relations, relation];
    let relationViews = base.relationViews;
    if (view) {
      relationViews = relationViews.some((item) => item.relationId === view.relationId)
        ? relationViews.map((item) => (item.relationId === view.relationId ? view : item))
        : [...relationViews, view];
    }
    const next = { ...base, relations, relationViews, projections: projectionsOf({ ...base, relations, relationViews }) };
    lane.cache = next;
    if (this.boardId === boardId) {
      this.snapshot = next;
      this.boardPhase = next.items.length ? 'ready' : 'empty';
    }
  }

  private applyReturned(history: HistoryRecord, epoch: number, fallback?: string | null): void {
    if (!this.live(epoch)) return;
    const boardId = fallback === undefined ? this.boardId : fallback;
    for (const id of this.historyBoards(history, boardId)) this.applyHistoryTo(id, history, epoch);
  }

  private applyHistoryTo(boardId: string, history: HistoryRecord, epoch: number): void {
    if (!this.live(epoch)) return;
    const lane = this.lane(boardId);
    const base = this.snapshot?.board.id === boardId ? this.snapshot : lane.cache;
    if (!base) return;
    const next = applyPatch(base, history.patch);
    if (!next) {
      lane.cache = null;
      if (this.boardId === boardId) {
        this.snapshot = null;
        this.boardPhase = 'missing';
      }
      return;
    }
    const projected = { ...next, projections: projectionsOf(next) };
    lane.cache = projected;
    this.contents?.ingest(projected.contents);
    this.upsertBoard(projected.board);
    if (this.boardId === boardId) {
      this.snapshot = projected;
      this.boardPhase = projected.items.length ? 'ready' : 'empty';
    }
  }

  private storeSnapshot(snapshot: BoardSnapshot, epoch: number): void {
    if (!this.live(epoch)) return;
    const lane = this.lane(snapshot.board.id);
    if (lane.cache && snapshot.board.revision < lane.cache.board.revision) return;
    const next = { ...snapshot, projections: projectionsOf(snapshot) };
    lane.cache = next;
    this.upsertBoard(next.board);
    this.contents?.ingest(next.contents);
    if (this.boardId === next.board.id) {
      this.snapshot = next;
      this.boardPhase = next.items.length ? 'ready' : 'empty';
      this.error = '';
    }
  }

  private noteHistory(
    history: HistoryRecord,
    tombstone: Tombstone | null,
    epoch = this.epoch,
    fallback?: string | null,
  ): void {
    if (!this.live(epoch)) return;
    const boardId = fallback === undefined ? this.boardId : fallback;
    const step = historyStep(history.id, tombstone);
    for (const id of this.historyBoards(history, boardId)) {
      const lane = this.lane(id);
      lane.undo = pushHistoryStep(lane.undo, step);
      lane.redo = [];
      if (this.boardId === id) {
        this.undoSteps = lane.undo;
        this.redoSteps = lane.redo;
      }
    }
  }

  private historyBoards(history: HistoryRecord, fallback: string | null): string[] {
    const ids = history.resources.filter((resource) => resource.kind === 'board').map((resource) => resource.id);
    if (ids.length > 0) return [...new Set(ids)];
    return fallback ? [fallback] : [];
  }

  private revisionOf(boardId: string): number | null {
    const values: number[] = [];
    const cached = this.lanes.get(boardId)?.cache?.board.revision;
    if (cached !== undefined) values.push(cached);
    if (this.snapshot?.board.id === boardId) values.push(this.snapshot.board.revision);
    const listed = this.boards.find((item) => item.id === boardId)?.revision;
    if (listed !== undefined) values.push(listed);
    if (values.length === 0) return null;
    return Math.max(...values);
  }

  private activate(id: string): void {
    const lane = this.lane(id);
    this.boardId = id;
    this.undoSteps = lane.undo;
    this.redoSteps = lane.redo;
    this.remoteNote = lane.retry && lane.waiting.length > 0
      ? `这次操作还没成功，后面的 ${lane.waiting.length} 步先留着。`
      : '';
    if (lane.retry) {
      this.error = lane.retry.message;
      this.saveState = lane.retry.status === 409 ? 'conflict' : 'failed';
    } else {
      this.error = '';
      this.saveState = 'idle';
    }
    if (lane.cache) {
      this.snapshot = lane.cache;
      this.boardPhase = lane.cache.items.length ? 'ready' : 'empty';
      return;
    }
    this.snapshot = null;
    this.boardPhase = 'loading';
  }

  private lane(boardId: string): BoardLane {
    const existing = this.lanes.get(boardId);
    if (existing) return existing;
    const created: BoardLane = {
      queue: new SerialQueue(),
      cache: null,
      undo: [],
      redo: [],
      retry: null,
      waiting: [],
    };
    this.lanes.set(boardId, created);
    return created;
  }

  private upsertBoard(board: Board): void {
    const index = this.boards.findIndex((item) => item.id === board.id);
    if (index >= 0) this.boards[index] = board;
    else this.boards = [board, ...this.boards];
  }

  private clearBoard(): void {
    this.lanes.clear();
    this.boards = [];
    this.snapshot = null;
    this.boardId = null;
    this.undoSteps = [];
    this.redoSteps = [];
    this.gesture = null;
    this.hits = [];
    this.unplaced = [];
    this.unplacedCursor = null;
    this.unplacedLoading = false;
    this.unplacedError = '';
    this.library = [];
    this.libraryCursor = null;
    this.libraryLoading = false;
    this.libraryError = '';
    this.libraryTicket += 1;
    this.unplacedTicket += 1;
    this.ownerLanes.clear();
    this.relationDrafts.clear();
    this.relationTick = 0;
    this.pendingMaterials = [];
    this.materialTick = 0;
    this.ownerTick = 0;
    this.focusItemId = null;
    this.focusSeq = 0;
    this.error = '';
    this.remoteNote = '';
    this.listPhase = 'idle';
    this.boardPhase = 'idle';
    this.saveState = 'idle';
    this.mutations.clear();
  }

  private async loadContentPage(kind: 'library' | 'unplaced', more: boolean): Promise<void> {
    const epoch = this.epoch;
    if (!this.live(epoch)) return;
    if (more) {
      const cursor = kind === 'library' ? this.libraryCursor : this.unplacedCursor;
      const loading = kind === 'library' ? this.libraryLoading : this.unplacedLoading;
      if (loading || !cursor) return;
    } else if (kind === 'library') {
      this.libraryTicket += 1;
      this.library = [];
      this.libraryCursor = null;
      this.libraryError = '';
    } else {
      this.unplacedTicket += 1;
      this.unplaced = [];
      this.unplacedCursor = null;
      this.unplacedError = '';
    }
    const ticket = kind === 'library' ? this.libraryTicket : this.unplacedTicket;
    const cursor = more ? (kind === 'library' ? this.libraryCursor : this.unplacedCursor) : null;
    if (more && !cursor) return;
    if (kind === 'library') {
      this.libraryLoading = true;
      this.libraryError = '';
    } else {
      this.unplacedLoading = true;
      this.unplacedError = '';
    }
    const result = await this.api.listContents({
      ...(kind === 'unplaced' ? { unplaced: 'true' as const } : {}),
      ...(cursor ? { cursor } : {}),
    });
    const current = kind === 'library' ? this.libraryTicket : this.unplacedTicket;
    if (!this.live(epoch) || ticket !== current) return;
    if (kind === 'library') this.libraryLoading = false;
    else this.unplacedLoading = false;
    if (!result.ok) {
      if (kind === 'library') this.libraryError = result.message;
      else this.unplacedError = result.message;
      return;
    }
    const previous = kind === 'library' ? this.library : this.unplaced;
    const items = dedupeSummaries(more ? [...previous, ...result.data.items] : result.data.items);
    if (kind === 'library') {
      this.library = items;
      this.libraryCursor = result.data.nextCursor;
    } else {
      this.unplaced = items;
      this.unplacedCursor = result.data.nextCursor;
    }
  }

  private async writeRelation(id: string, scope: WriteScope): Promise<void> {
    if (!this.liveWrite(scope)) return;
    const draft = this.relationDrafts.get(id);
    if (!draft?.dirty) return;
    const generation = draft.generation;
    const label = draft.label.trim();
    const description = draft.description;
    if (label === '') {
      draft.failed = true;
      draft.dirty = true;
      draft.conflict = false;
      draft.error = '关系标签不能是空的';
      this.relationTick += 1;
      return;
    }
    const relation = this.relationOn(scope.boardId, id);
    if (!relation) {
      draft.failed = true;
      draft.dirty = true;
      draft.conflict = false;
      draft.error = '找不到这条关系';
      this.relationTick += 1;
      return;
    }
    if (label === relation.label && description === relation.description) {
      if (this.relationDrafts.get(id)?.generation === generation) {
        this.relationDrafts.delete(id);
        this.relationTick += 1;
      }
      return;
    }
    const body: { expectedRevision: number; label?: string; description?: string } = {
      expectedRevision: relation.revision,
    };
    if (label !== relation.label) body.label = label;
    if (description !== relation.description) body.description = description;
    const result = await this.api.updateRelation(id, body);
    if (!this.liveWrite(scope)) return;
    if (!result.ok) {
      const latest = this.relationDrafts.get(id);
      if (!latest) return;
      latest.failed = true;
      latest.dirty = true;
      latest.conflict = result.status === 409;
      latest.error = result.message;
      this.relationTick += 1;
      if (result.status !== 409) return;
      const detail = await this.api.getRelation(id);
      if (!this.liveWrite(scope)) return;
      const still = this.relationDrafts.get(id);
      if (!still) return;
      if (detail.ok) this.noteRelation(detail.data.relation, scope);
      else {
        still.failed = true;
        still.dirty = true;
        still.conflict = true;
        still.error = detail.message;
      }
      this.relationTick += 1;
      return;
    }
    this.acceptWrite(result.data.history, result.data.tombstone, scope);
    if (scope.boardId) this.ensureRelation(scope.boardId, result.data.relation, result.data.view, scope.epoch);
    const after = this.relationDrafts.get(id);
    if (after && after.generation === generation) this.relationDrafts.delete(id);
    else if (after) {
      after.dirty = true;
      after.failed = false;
      after.conflict = false;
      after.error = '';
    }
    this.relationTick += 1;
  }

  private relationOn(boardId: string | null, id: string): KnowledgeRelation | null {
    return this.boardSnapshot(boardId)?.relations.find((item) => item.id === id) ?? this.findRelation(id);
  }

  private findRelation(id: string): KnowledgeRelation | null {
    const open = this.snapshot?.relations.find((item) => item.id === id);
    if (open) return open;
    for (const lane of this.lanes.values()) {
      const found = lane.cache?.relations.find((item) => item.id === id);
      if (found) return found;
    }
    return null;
  }

  private live(epoch: number): boolean {
    return epoch === this.epoch && this.account !== null;
  }
}

function dedupeSummaries(items: readonly ContentSummary[]): ContentSummary[] {
  const seen = new Set<string>();
  const next: ContentSummary[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    next.push(item);
  }
  return next;
}
