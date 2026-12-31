export type CanvasViewport = {
  x: number;
  y: number;
  zoom: number;
};

const prefix = 'unfold-canvas-viewport:';

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function key(account: string, boardId: string): string {
  return `${prefix}${account}:${boardId}`;
}

export function readViewport(account: string, boardId: string): CanvasViewport | null {
  const raw = storage()?.getItem(key(account, boardId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CanvasViewport>;
    if (typeof parsed.x !== 'number' || typeof parsed.y !== 'number' || typeof parsed.zoom !== 'number') return null;
    if (!Number.isFinite(parsed.x) || !Number.isFinite(parsed.y) || !Number.isFinite(parsed.zoom)) return null;
    return { x: parsed.x, y: parsed.y, zoom: parsed.zoom };
  } catch {
    return null;
  }
}

export function writeViewport(account: string, boardId: string, viewport: CanvasViewport): void {
  try {
    storage()?.setItem(key(account, boardId), JSON.stringify(viewport));
  } catch {
    // 隐私模式写不进时，这一页仍用内存视野。
  }
}

/** 切换账号时丢掉上一账号的本机视野，避免下一账号读到。 */
export function clearViewport(account: string): void {
  const box = storage();
  if (!box) return;
  const head = `${prefix}${account}:`;
  const keys: string[] = [];
  for (let index = 0; index < box.length; index += 1) {
    const name = box.key(index);
    if (name?.startsWith(head)) keys.push(name);
  }
  for (const name of keys) box.removeItem(name);
}
