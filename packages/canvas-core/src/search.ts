import type { Content } from '@unfold/dto';

/** 内容的搜索文本。只拼接可读的值，不包含 JSON 字段名。 */
export function contentSearchText(content: Content): string {
  const parts = [content.title, content.summary, bodyText(content), ...attributeLines(content)];
  return parts.filter((part): part is string => part !== undefined && part.length > 0).join('\n');
}

/** 大小写不敏感子串。空查询不算命中。 */
export function includesQuery(text: string, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return false;
  return text.toLocaleLowerCase().includes(needle);
}

function bodyText(content: Content): string {
  switch (content.kind) {
    case 'text':
      return content.payload.plain;
    case 'code':
      return content.payload.source;
    case 'formula':
      return content.payload.latex;
    case 'image':
      return content.payload.caption;
    default: {
      const unreachable: never = content;
      return unreachable;
    }
  }
}

function attributeLines(content: Content): Array<string | undefined> {
  switch (content.template) {
    case 'person':
      return [content.attributes.identity, content.attributes.note];
    case 'event':
      return [content.attributes.when, content.attributes.where, content.attributes.summary];
    case 'place':
      return [content.attributes.note];
    case 'group':
      return [content.attributes.note];
    case 'period':
      return [content.attributes.start, content.attributes.end, content.attributes.note];
    case null:
      return [];
    default: {
      const unreachable: never = content;
      return unreachable;
    }
  }
}
