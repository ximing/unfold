import { CANVAS_HISTORY_LIMIT } from '@unfold/dto';

/** 客户端只留历史 id。撤销走 apply，不提交 inverse，也不回写快照。 */
export type HistoryStep = {
  historyId: string;
  tombstoneRevision: number | null;
};

export function historyStep(
  historyId: string,
  tombstone: { open: boolean; revision: number } | null,
): HistoryStep {
  return {
    historyId,
    tombstoneRevision: tombstone?.open ? tombstone.revision : null,
  };
}

export function pushHistoryStep(steps: readonly HistoryStep[], step: HistoryStep): HistoryStep[] {
  return [...steps, step].slice(-CANVAS_HISTORY_LIMIT);
}
