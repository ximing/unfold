import { describe, expect, it } from 'vitest';
import { validateBackup } from '@unfold/canvas-core';
import { dynamicProgrammingExample } from './dp-example.js';

describe('dynamicProgrammingExample', () => {
  it('正式备份能通过校验，并且带有正文、代码、公式、图片和材料', () => {
    const example = dynamicProgrammingExample();
    const checked = validateBackup(example);
    expect(checked.ok).toBe(true);
    expect(example.contents.map((content) => content.kind).sort()).toEqual(['code', 'formula', 'image', 'text', 'text']);
    expect(example.materials).toHaveLength(3);
    expect(example.relations).toHaveLength(1);
    expect(example.assets[0]?.source).toBe('builtin');
  });
});
