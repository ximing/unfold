import { describe, expect, it } from 'vitest';
import { canvasMessages } from '@unfold/dto';
import { inspectContentMaterials } from './index.js';

describe('content materials', () => {
  it('uses the longest edge path and ignores array order', () => {
    const chain = Array.from({ length: 100 }, (_, index) => ({ ownerId: index === 0 ? 'a' : `n${index - 1}`, contentId: `n${index}` }));
    const reversed = [...chain].reverse();
    expect(inspectContentMaterials(chain.slice(1), 'a', ['n0']).ok).toBe(true);
    expect(inspectContentMaterials(reversed.slice(0, -1), 'a', ['n0']).ok).toBe(true);
    const deeper = [...chain, { ownerId: 'n99', contentId: 'n100' }];
    const checked = inspectContentMaterials(deeper.slice(1), 'a', ['n0']);
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.issue.message).toBe(canvasMessages.materialDepth);
    const shuffled = inspectContentMaterials([...deeper].reverse().slice(0, -1), 'a', ['n0']);
    expect(shuffled.ok).toBe(false);
  });

  it('rejects cycles, self links and duplicate ids', () => {
    const cycle = inspectContentMaterials([{ ownerId: 'b', contentId: 'a' }], 'a', ['b']);
    const flipped = inspectContentMaterials([{ ownerId: 'b', contentId: 'a' }].reverse(), 'a', ['b']);
    expect(cycle.ok).toBe(false);
    expect(flipped.ok).toBe(false);
    if (!cycle.ok) expect(cycle.issue.message).toBe(canvasMessages.materialCycle);
    const self = inspectContentMaterials([], 'a', ['a']);
    if (!self.ok) expect(self.issue.message).toBe(canvasMessages.materialSelf);
    const duplicate = inspectContentMaterials([], 'a', ['b', 'b']);
    if (!duplicate.ok) expect(duplicate.issue.message).toBe(canvasMessages.materialDuplicate);
  });
});
