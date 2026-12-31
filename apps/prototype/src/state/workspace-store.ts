import { useSyncExternalStore } from 'react';
import { applyNodeChanges, applyEdgeChanges } from '@xyflow/react';
import type { EdgeChange, NodeChange, Viewport } from '@xyflow/react';
import type { CanvasDocument, CanvasEdge, CanvasNode } from '../domain/model.js';
import { layoutMindmaps } from '../domain/mindmap.js';
import { seedDocument } from '../domain/seed.js';
import { parseDocument, serializeDocument } from '../storage/document.js';
import { readDocument, writeDocument } from '../storage/local-repository.js';

type SaveState = 'loading' | 'saved' | 'pending' | 'saving' | 'failed';
type Snapshot = { document: CanvasDocument; status: SaveState; error: string; canUndo: boolean; canRedo: boolean; notice: string };

export class WorkspaceStore {
  private snapshot: Snapshot = { document: seedDocument(), status: 'loading', error: '', canUndo: false, canRedo: false, notice: '' };
  private listeners = new Set<() => void>();
  private past: CanvasDocument[] = [];
  private future: CanvasDocument[] = [];
  private gesture: CanvasDocument | null = null;
  private loaded = false;
  private revision = 0;
  private savedRevision = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  private writes: Promise<void> = Promise.resolve();

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  private emit(patch: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...patch, canUndo: this.past.length > 0, canRedo: this.future.length > 0 };
    this.listeners.forEach((listener) => listener());
  }
  async load() {
    if (this.loaded) return;
    this.loaded = true;
    try { const doc = await readDocument(); this.emit({ document: layoutMindmaps(doc ?? seedDocument()), status: 'saved' }); }
    catch (error) { this.emit({ status: 'failed', error: `本机画布未能读取：${error instanceof Error ? error.message : '存储不可用'}。可导入备份或明确重置。` }); }
  }
  notify = (notice: string) => {
    clearTimeout(this.noticeTimer); this.emit({ notice });
    this.noticeTimer = setTimeout(() => this.emit({ notice: '' }), 4000);
  };
  private remember(doc: CanvasDocument) { this.past.push(structuredClone(doc)); if (this.past.length > 40) this.past.shift(); this.future = []; }
  commit = (change: (doc: CanvasDocument) => CanvasDocument) => {
    const before = this.snapshot.document;
    const next = change(before);
    if (next === before) return;
    this.remember(before); this.emit({ document: next }); this.changed();
  };
  beginGesture = () => { if (!this.gesture) this.gesture = structuredClone(this.snapshot.document); };
  endGesture = (change?: (doc: CanvasDocument) => CanvasDocument) => {
    const next = change ? change(this.snapshot.document) : this.snapshot.document;
    if (this.gesture && serializeDocument(this.gesture) !== serializeDocument(next)) this.remember(this.gesture);
    this.gesture = null; this.emit({ document: next }); this.changed();
  };
  onNodesChange = (changes: NodeChange<CanvasNode>[]) => {
    const nodes = applyNodeChanges(changes, this.snapshot.document.nodes).map((node) => {
      const resize = changes.find((change) => change.type === 'dimensions' && change.id === node.id && change.setAttributes);
      return resize?.type === 'dimensions' && resize.dimensions ? { ...node, style: { ...node.style, width: resize.dimensions.width, height: resize.dimensions.height } } : node;
    });
    this.emit({ document: { ...this.snapshot.document, nodes } });
  };
  onEdgesChange = (changes: EdgeChange[]) => {
    this.emit({ document: { ...this.snapshot.document, edges: applyEdgeChanges<CanvasEdge>(changes.filter((change) => change.type === 'select'), this.snapshot.document.edges) } });
  };
  select = (id: string) => this.emit({ document: { ...this.snapshot.document, nodes: this.snapshot.document.nodes.map((node) => ({ ...node, selected: node.id === id })) } });
  undo = () => {
    const doc = this.past.pop(); if (!doc) return;
    this.future.push(structuredClone(this.snapshot.document)); this.emit({ document: doc }); this.changed();
  };
  redo = () => {
    const doc = this.future.pop(); if (!doc) return;
    this.past.push(structuredClone(this.snapshot.document)); this.emit({ document: doc }); this.changed();
  };
  setViewport = (viewport: Viewport) => {
    if (this.snapshot.status === 'loading' || this.snapshot.error) return;
    this.emit({ document: { ...this.snapshot.document, viewport } }); this.changed();
  };
  replace = (document: unknown) => {
    const validated = layoutMindmaps(parseDocument(document));
    this.emit({ error: '' }); this.commit(() => validated);
  };
  private changed() {
    this.revision++; clearTimeout(this.timer); this.emit({ status: 'pending' });
    this.timer = setTimeout(() => this.flush(), 350);
  }
  flush = () => {
    clearTimeout(this.timer);
    if (this.snapshot.status === 'loading' || this.snapshot.error || this.savedRevision === this.revision) return this.writes;
    const document = this.snapshot.document, revision = this.revision;
    this.emit({ status: 'saving' });
    this.writes = this.writes.then(async () => {
      try {
        await writeDocument(document); this.savedRevision = revision;
        if (revision === this.revision) this.emit({ status: 'saved' });
      } catch { this.emit({ status: 'failed', notice: '本机保存失败。请导出备份，或点击保存状态重试。' }); }
    });
    return this.writes;
  };
}
export const workspace = new WorkspaceStore();
export const useWorkspace = () => useSyncExternalStore(workspace.subscribe, workspace.getSnapshot);
