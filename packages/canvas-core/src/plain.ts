import type { ContentCreate, RichDoc, RichNode } from '@unfold/dto';
import { CANVAS_PAYLOAD_MAX_BYTES, canvasMessages } from '@unfold/dto';
import type { CoreIssue } from './types.js';

const inlineParents = new Set(['paragraph', 'heading', 'codeBlock']);

/** 与服务端旧富文本 plain 相同的块规则。新内容只走这一份。 */
export function deriveRichPlain(doc: RichDoc): string {
  return render(doc);
}

export function richAssetIds(doc: RichDoc): string[] {
  const ids: string[] = [];
  const walk = (node: RichNode): void => {
    if (node.type === 'image' && typeof node.attrs?.src === 'string') ids.push(node.attrs.src);
    for (const child of node.content ?? []) walk(child);
  };
  walk(doc);
  return ids;
}

export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

export function jsonByteLength(value: unknown): number {
  return utf8ByteLength(JSON.stringify(value));
}

export function payloadIssue(payload: unknown): CoreIssue | null {
  if (jsonByteLength(payload) > CANVAS_PAYLOAD_MAX_BYTES) {
    return { code: 'invalid', message: canvasMessages.richTooBig };
  }
  return null;
}

export function payloadAssetIds(content: ContentCreate): string[] {
  if (content.kind === 'image') return [content.payload.assetId];
  if (content.kind === 'text') return richAssetIds(content.payload.doc);
  return [];
}

function render(node: RichNode): string {
  switch (node.type) {
    case 'text':
      return node.text ?? '';
    case 'image':
      return attrText(node, 'alt');
    case 'inlineMath':
    case 'blockMath':
      return attrText(node, 'latex');
    case 'mermaid':
      return attrText(node, 'source');
    default: {
      const parts = (node.content ?? []).map(render);
      return inlineParents.has(node.type) ? parts.join('') : parts.join('\n');
    }
  }
}

function attrText(node: RichNode, key: 'alt' | 'latex' | 'source'): string {
  const value = node.attrs?.[key];
  return typeof value === 'string' ? value : '';
}
