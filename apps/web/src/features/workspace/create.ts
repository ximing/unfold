import type { ContentCreate, ContentItemDraft, DisplayMode, Point, RichDoc, Size, TextStyle } from '@unfold/dto';

export function emptyDoc(): RichDoc {
  return { type: 'doc', content: [{ type: 'paragraph' }] };
}

export type PlaceKind = 'note' | 'text' | 'code' | 'formula' | 'image' | 'topic';

const sizes: Record<PlaceKind, Size> = {
  note: { width: 260, height: 180 },
  text: { width: 360, height: 88 },
  code: { width: 340, height: 220 },
  formula: { width: 320, height: 140 },
  image: { width: 280, height: 220 },
  topic: { width: 220, height: 72 },
};

const titles: Record<PlaceKind, string> = {
  note: '笔记',
  text: '文字',
  code: '代码',
  formula: '公式',
  image: '图片',
  topic: '主题',
};

export function placeSize(kind: PlaceKind): Size {
  return { ...sizes[kind] };
}

export function blankContent(id: string, kind: PlaceKind, assetId?: string): ContentCreate {
  const title = titles[kind];
  const base = { id, title, summary: '', template: null, attributes: {} };
  if (kind === 'code') return { ...base, kind: 'code', payload: { language: 'text', source: '' } };
  if (kind === 'formula') return { ...base, kind: 'formula', payload: { latex: '' } };
  if (kind === 'image') return { ...base, kind: 'image', payload: { assetId: assetId ?? id, caption: '' } };
  return { ...base, kind: 'text', payload: { doc: emptyDoc() } };
}

export function placedItem(input: {
  id: string;
  contentId: string;
  position: Point;
  kind: PlaceKind;
  regionId?: string | null;
  treeParentItemId?: string | null;
  order?: number;
}): { item: ContentItemDraft; display: DisplayMode; style: TextStyle | null } {
  const display: DisplayMode = input.kind === 'topic' || input.kind === 'note' ? (input.kind === 'topic' ? 'compact' : 'summary') : 'full';
  const style: TextStyle | null = input.kind === 'note' ? 'sticky' : input.kind === 'text' ? 'free_text' : input.kind === 'topic' ? 'card' : null;
  return {
    display,
    style,
    item: {
      id: input.id,
      kind: 'content',
      contentId: input.contentId,
      regionId: input.regionId ?? null,
      treeParentItemId: input.treeParentItemId ?? null,
      order: input.order ?? 0,
      position: input.position,
      size: placeSize(input.kind),
      display,
      style,
      collapsed: false,
    },
  };
}
