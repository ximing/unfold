import { describe, expect, it } from 'vitest';
import type { Content } from '@unfold/dto';
import { contentSearchText, includesQuery } from './index.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-11-24T00:00:00.000Z';
const doc = { type: 'doc' as const, content: [{ type: 'paragraph' as const, content: [{ type: 'text' as const, text: '正文' }] }] };

function textContent(title: string, template: Content['template'], attributes: Content['attributes']): Content {
  if (template === null) {
    return { id: id(1), title, summary: '', kind: 'text', payload: { doc, plain: '' }, template, attributes: {}, revision: 1, createdAt: at, updatedAt: at };
  }
  return { id: id(1), title, summary: '', kind: 'text', payload: { doc, plain: '' }, template, attributes, revision: 1, createdAt: at, updatedAt: at } as Content;
}

describe('template attribute search text', () => {
  it('matches person identity and event fields without their json names', () => {
    const person = contentSearchText(textContent('人物', 'person', { identity: '李明', note: '教师' }));
    expect(includesQuery(person, '李明')).toBe(true);
    expect(includesQuery(person, '教师')).toBe(true);
    expect(includesQuery(person, 'identity')).toBe(false);
    expect(includesQuery(person, 'note')).toBe(false);
    expect(person.includes('identity')).toBe(false);

    const event = contentSearchText(textContent('事件', 'event', { when: '1921年', where: '上海', summary: '开会' }));
    expect(includesQuery(event, '1921年')).toBe(true);
    expect(includesQuery(event, '上海')).toBe(true);
    expect(includesQuery(event, '开会')).toBe(true);
    expect(event.includes('when')).toBe(false);
    expect(event.includes('where')).toBe(false);
    expect(event.includes('summary')).toBe(false);

    const place = contentSearchText(textContent('地点', 'place', { note: '河边' }));
    expect(includesQuery(place, '河边')).toBe(true);
    expect(place.includes('note')).toBe(false);
    const period = contentSearchText(textContent('时期', 'period', { start: '唐朝', end: '907' }));
    expect(includesQuery(period, '唐朝')).toBe(true);
    expect(period.includes('start')).toBe(false);
    expect(includesQuery('Alpha', 'alpha')).toBe(true);
    expect(includesQuery(person, '')).toBe(false);
    expect(includesQuery(person, '   ')).toBe(false);
  });
});
