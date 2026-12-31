import { z } from 'zod';
import { titleSchema } from './content.js';
import {
  boardAppearanceSchema,
  displaySchema,
  orderSchema,
  pointSchema,
  regionLayoutSchema,
  revisionSchema,
  sizeSchema,
  textStyleSchema,
  timestampSchema,
  uuidSchema,
} from './primitives.js';

const itemFields = {
  id: uuidSchema,
  order: orderSchema,
  position: pointSchema,
  size: sizeSchema,
  collapsed: z.boolean(),
};

export const contentItemDraftSchema = z.strictObject({
  ...itemFields,
  kind: z.literal('content'),
  contentId: uuidSchema,
  regionId: uuidSchema.nullable(),
  treeParentItemId: uuidSchema.nullable(),
  display: displaySchema,
  style: textStyleSchema.nullable(),
});

export const boardRefItemDraftSchema = z.strictObject({
  ...itemFields,
  kind: z.literal('board_ref'),
  targetBoardId: uuidSchema,
  regionId: uuidSchema.nullable(),
  treeParentItemId: uuidSchema.nullable(),
  display: z.literal('compact'),
  style: z.null(),
});

export const contentItemSchema = contentItemDraftSchema.extend({
  boardId: uuidSchema,
  createdAt: timestampSchema,
});

export const regionItemSchema = z.strictObject({
  ...itemFields,
  boardId: uuidSchema,
  createdAt: timestampSchema,
  kind: z.literal('region'),
  layout: regionLayoutSchema,
  title: titleSchema,
  regionId: z.null(),
  treeParentItemId: z.null(),
});

export const boardRefItemSchema = boardRefItemDraftSchema.extend({
  boardId: uuidSchema,
  createdAt: timestampSchema,
});

export const boardItemSchema = z.discriminatedUnion('kind', [
  contentItemSchema,
  regionItemSchema,
  boardRefItemSchema,
]);

export const boardSchema = z.strictObject({
  id: uuidSchema,
  title: titleSchema,
  revision: revisionSchema,
  appearance: boardAppearanceSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type ContentItemDraft = z.infer<typeof contentItemDraftSchema>;
export type BoardRefItemDraft = z.infer<typeof boardRefItemDraftSchema>;
export type ContentItem = z.infer<typeof contentItemSchema>;
export type RegionItem = z.infer<typeof regionItemSchema>;
export type BoardRefItem = z.infer<typeof boardRefItemSchema>;
export type BoardItem = z.infer<typeof boardItemSchema>;
export type Board = z.infer<typeof boardSchema>;
