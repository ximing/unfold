import type { BoardCommandRequest, HistoryEntry, Tombstone } from '@unfold/dto';
import { CANVAS_HISTORY_LIMIT, canvasMessages } from '@unfold/dto';
import { canonicalJson } from './json.js';
import type { CanvasAccount, CoreIssue } from './types.js';

/** 命令回执比较的正文。键顺序不影响结果。 */
export function commandRequestFingerprint(request: BoardCommandRequest): string {
  return canonicalJson(request);
}

/**
 * 撤销前检查涉及资源的当前修订。
 * `after === null` 表示该资源必须仍然不存在。
 * 修订已经前进，或被删资源又出现了，都不能撤销。
 */
export function canUndo(account: CanvasAccount, entry: HistoryEntry): boolean {
  return entry.resources.every((resource) => {
    const revision = liveRevision(account, resource.kind, resource.id);
    if (resource.after === null) return revision === null;
    return revision === resource.after;
  });
}

/** 只保留最近 40 条。调用方保存的是命令本身，不是整份账号快照。 */
export function pushHistory(entries: readonly HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  return [...entries, entry].slice(-CANVAS_HISTORY_LIMIT);
}

/**
 * 活动行或任意 tombstone（打开或已关闭）都占用这个 id。
 * 核心创建只看活动账号，服务端插入前要调用这里。
 */
export function createIdConflict(live: boolean, tombstone: Tombstone | null): boolean {
  return live || tombstone !== null;
}

/** 同一资源不能有两条打开的删除。没有记录时修订从 1 开始，关闭后再打开则在原修订上 +1。 */
export function openTombstone(
  previous: Tombstone | null,
  resourceKind: Tombstone['resourceKind'],
  resourceId: string,
  historyId: string,
): { ok: true; tombstone: Tombstone } | { ok: false; issue: CoreIssue } {
  if (previous?.open) return { ok: false, issue: { code: 'conflict', message: canvasMessages.tombstoneStale } };
  return {
    ok: true,
    tombstone: {
      resourceKind,
      resourceId,
      revision: (previous?.revision ?? 0) + 1,
      historyId,
      open: true,
    },
  };
}

/** 恢复前对照持久 tombstone。缺失、已关闭、历史或修订不一致都不能恢复。 */
export function matchTombstone(current: Tombstone | null, historyId: string, tombstoneRevision: number): CoreIssue | null {
  if (!current || !current.open || current.historyId !== historyId || current.revision !== tombstoneRevision) {
    return { code: 'conflict', message: canvasMessages.tombstoneStale };
  }
  return null;
}

/** 恢复成功后关闭。修订 +1，旧凭据再匹配会失败。 */
export function closeTombstone(current: Tombstone): Tombstone {
  return { ...current, open: false, revision: current.revision + 1 };
}

function liveRevision(account: CanvasAccount, kind: HistoryEntry['resources'][number]['kind'], id: string): number | null {
  if (kind === 'board') return account.boards.find((item) => item.id === id)?.revision ?? null;
  if (kind === 'content') return account.contents.find((item) => item.id === id)?.revision ?? null;
  return account.relations.find((item) => item.id === id)?.revision ?? null;
}
