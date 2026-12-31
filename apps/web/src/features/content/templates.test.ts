import { describe, expect, it } from 'vitest';
import { contentSchema } from '@unfold/dto';
import { presentationWith } from './templates.js';

describe('presentationWith', () => {
  it('只保留当前模板里填过的字段', () => {
    const content = contentSchema.parse({
      id: '00000000-0000-4000-8000-000000000009',
      title: '人物',
      summary: '',
      kind: 'text',
      payload: { doc: { type: 'doc', content: [{ type: 'paragraph' }] }, plain: '' },
      template: 'person',
      attributes: { identity: '甲' },
      revision: 1,
      createdAt: '2026-11-24T00:00:00.000Z',
      updatedAt: '2026-11-24T00:00:00.000Z',
    });
    expect(presentationWith(content, 'note', '  备注  ')).toEqual({
      template: 'person',
      attributes: { identity: '甲', note: '备注' },
    });
    expect(presentationWith(content, 'identity', ' ')).toEqual({
      template: 'person',
      attributes: {},
    });
  });
});
