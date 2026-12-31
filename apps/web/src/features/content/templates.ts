import type { Content, TemplateKind, TemplateState } from '@unfold/dto';
import {
  EVENT_FIELDS,
  GROUP_FIELDS,
  PERIOD_FIELDS,
  PERSON_FIELDS,
  PLACE_FIELDS,
  type LineField,
} from '../cards/lines-card.js';

export const TEMPLATE_OPTIONS: { value: TemplateKind | ''; label: string }[] = [
  { value: '', label: '不使用模板' },
  { value: 'person', label: '人物' },
  { value: 'event', label: '事件' },
  { value: 'place', label: '地点' },
  { value: 'period', label: '时段' },
  { value: 'group', label: '群体' },
];

const fields: Record<TemplateKind, readonly LineField[]> = {
  person: PERSON_FIELDS,
  event: EVENT_FIELDS,
  place: PLACE_FIELDS,
  period: PERIOD_FIELDS,
  group: GROUP_FIELDS,
};

export function templateFields(kind: TemplateKind): readonly LineField[] {
  return fields[kind];
}

export function emptyPresentation(kind: TemplateKind | null): TemplateState {
  if (kind === null) return { template: null, attributes: {} };
  return { template: kind, attributes: {} } as TemplateState;
}

export function attributeValue(content: Content, key: string): string {
  const attributes = content.attributes as Record<string, string | undefined>;
  return attributes[key] ?? '';
}

/** 只保留这个模板自己的字段。空字符串不提交。 */
export function presentationWith(content: Content, key: string, value: string): TemplateState | null {
  if (!content.template) return null;
  const next: Record<string, string> = {};
  for (const field of templateFields(content.template)) {
    const current = field.key === key ? value : attributeValue(content, field.key);
    const trimmed = current.trim();
    if (trimmed !== '') next[field.key] = trimmed;
  }
  return { template: content.template, attributes: next } as TemplateState;
}
