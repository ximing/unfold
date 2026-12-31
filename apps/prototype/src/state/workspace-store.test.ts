import { afterEach, describe, expect, it, vi } from 'vitest';
import { seedDocument } from '../domain/seed.js';
import { learningDocument } from '../domain/learning-seed.js';
import { placeMaterial } from '../domain/content.js';
import { updateContent } from '../domain/operations.js';
import type { CanvasDocument } from '../domain/model.js';

const repository = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock('../storage/local-repository.js', () => ({ readDocument: repository.read, writeDocument: repository.write }));
import { WorkspaceStore } from './workspace-store.js';

afterEach(() => { vi.useRealTimers(); vi.resetAllMocks(); });

describe('工作区操作与保存', () => {
  it('共享材料编辑和展开各自只占一个撤销步骤，撤销恢复全部引用', async () => {
    vi.useFakeTimers(); repository.read.mockResolvedValue(learningDocument()); repository.write.mockResolvedValue(undefined);
    const store = new WorkspaceStore(); await store.load();
    const before = store.getSnapshot().document.contents.find((c) => c.id === 'dp-space-note')!.body;
    store.commit((doc) => placeMaterial(doc, 'dp-root', 'dp-space-note'));
    const view = store.getSnapshot().document.nodes.find((n) => n.data.contentId === 'dp-space-note')!;
    store.commit((doc) => updateContent(doc, view.id, { body: '同步修改' }));
    store.undo();
    expect(store.getSnapshot().document.contents.find((c) => c.id === 'dp-space-note')!.body).toBe(before);
    expect(store.getSnapshot().document.nodes.some((n) => n.id === view.id)).toBe(true);
    store.undo();
    expect(store.getSnapshot().document.nodes.some((n) => n.id === view.id)).toBe(false);
    store.redo(); store.redo();
    expect(store.getSnapshot().document.contents.find((c) => c.id === 'dp-space-note')!.body).toBe('同步修改');
  });
  it('把连续拖动归为一次撤销，选择不占用历史', async () => {
    vi.useFakeTimers(); repository.read.mockResolvedValue(seedDocument()); repository.write.mockResolvedValue(undefined);
    const store = new WorkspaceStore(); await store.load();
    store.select('conclusion');
    expect(store.getSnapshot().canUndo).toBe(false);
    const before = store.getSnapshot().document.nodes.find((n) => n.id === 'conclusion')!.position;
    store.beginGesture();
    store.onNodesChange([{ type: 'position', id: 'conclusion', position: { x: 600, y: 900 }, dragging: true }]);
    store.onNodesChange([{ type: 'position', id: 'conclusion', position: { x: 700, y: 950 }, dragging: false }]);
    store.endGesture(); store.undo();
    expect(store.getSnapshot().document.nodes.find((n) => n.id === 'conclusion')!.position).toEqual(before);
    expect(store.getSnapshot().canUndo).toBe(false);
    store.redo();
    expect(store.getSnapshot().document.nodes.find((n) => n.id === 'conclusion')!.position).toEqual({ x: 700, y: 950 });
  });
  it('写入串行，前一次延迟完成不会覆盖更新文档', async () => {
    vi.useFakeTimers(); repository.read.mockResolvedValue(seedDocument());
    let release: () => void = () => {};
    const writes: string[] = [];
    repository.write.mockImplementationOnce((doc: CanvasDocument) => new Promise<void>((resolve) => { release = () => { writes.push(doc.title); resolve(); }; }));
    repository.write.mockImplementationOnce(async (doc: CanvasDocument) => { writes.push(doc.title); });
    const store = new WorkspaceStore(); await store.load();
    store.commit((doc) => ({ ...doc, title: '第一份' })); const first = store.flush();
    await Promise.resolve();
    store.commit((doc) => ({ ...doc, title: '第二份' })); const second = store.flush();
    expect(repository.write).toHaveBeenCalledTimes(1);
    release(); await first; await second;
    expect(writes).toEqual(['第一份', '第二份']);
    expect(store.getSnapshot().status).toBe('saved');
  });
  it('读取损坏文档时不自动写入示例覆盖，显式恢复后才写入', async () => {
    vi.useFakeTimers(); repository.read.mockRejectedValue(new Error('损坏')); repository.write.mockResolvedValue(undefined);
    const store = new WorkspaceStore(); await store.load();
    store.setViewport({ x: 10, y: 20, zoom: 1 }); await store.flush();
    expect(repository.write).not.toHaveBeenCalled();
    expect(store.getSnapshot().error).toContain('损坏');
    store.replace(seedDocument()); await store.flush();
    expect(repository.write).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().error).toBe('');
  });
});
