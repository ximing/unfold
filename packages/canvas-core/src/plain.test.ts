import { describe, expect, it } from 'vitest';
import type { RichDoc } from '@unfold/dto';
import { deriveRichPlain } from './plain.js';

const sampleDoc = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: '甲' }] },
    { type: 'codeBlock', attrs: { language: 'ts' }, content: [{ type: 'text', text: 'const a = 1' }] },
    { type: 'blockMath', attrs: { latex: 'x^2' } },
  ],
} satisfies RichDoc;

describe('deriveRichPlain', () => {
  it('joins paragraph, code, and block math with newlines', () => {
    expect(deriveRichPlain(sampleDoc)).toBe('甲\nconst a = 1\nx^2');
    expect(deriveRichPlain({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '甲' },
            { type: 'hardBreak' },
            { type: 'text', text: '乙' },
            { type: 'inlineMath', attrs: { latex: 'y' } },
            { type: 'image', attrs: { src: '550e8400-e29b-41d4-a716-446655440000', alt: '图' } },
          ],
        },
        { type: 'mermaid', attrs: { source: 'graph TD' } },
      ],
    })).toBe('甲乙y图\ngraph TD');
  });
});
