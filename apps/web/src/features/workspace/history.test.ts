import { CANVAS_HISTORY_LIMIT } from '@unfold/dto';
import { describe, expect, it } from 'vitest';
import { historyStep, pushHistoryStep, type HistoryStep } from './history.js';

describe('history steps', () => {
  it('只在删除凭据仍然有效时记下修订', () => {
    expect(historyStep('a', { open: true, revision: 4 }).tombstoneRevision).toBe(4);
    expect(historyStep('a', { open: false, revision: 4 }).tombstoneRevision).toBeNull();
    expect(historyStep('a', null).tombstoneRevision).toBeNull();
  });

  it('第 41 步丢掉最早的一步', () => {
    let steps: HistoryStep[] = [];
    for (let index = 0; index < CANVAS_HISTORY_LIMIT + 1; index += 1) {
      steps = pushHistoryStep(steps, { historyId: `h${index}`, tombstoneRevision: null });
    }
    expect(steps).toHaveLength(CANVAS_HISTORY_LIMIT);
    expect(steps[0]?.historyId).toBe('h1');
    expect(steps.at(-1)?.historyId).toBe(`h${CANVAS_HISTORY_LIMIT}`);
  });
});
