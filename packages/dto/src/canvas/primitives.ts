import { z } from 'zod';
import {
  CANVAS_COORD_MAX,
  CANVAS_COORD_MIN,
  CANVAS_ITEM_MAX_HEIGHT,
  CANVAS_ITEM_MAX_WIDTH,
  CANVAS_ITEM_MIN_HEIGHT,
  CANVAS_ITEM_MIN_WIDTH,
  CANVAS_LIST_LIMIT_MAX,
  CANVAS_SEARCH_LIMIT_MAX,
} from './limits.js';
import { canvasMessages as m } from './messages.js';

export const uuidSchema = z.uuid();

/** UTC，固定三位毫秒，字符串序与时间序一致。 */
export const timestampSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, m.timestamp);

export const revisionSchema = z.int().nonnegative();

export const orderSchema = z.int().nonnegative().max(100_000);

export const pointSchema = z.strictObject({
  x: z.number().finite().min(CANVAS_COORD_MIN).max(CANVAS_COORD_MAX),
  y: z.number().finite().min(CANVAS_COORD_MIN).max(CANVAS_COORD_MAX),
});

export const sizeSchema = z.strictObject({
  width: z.number().finite().min(CANVAS_ITEM_MIN_WIDTH).max(CANVAS_ITEM_MAX_WIDTH),
  height: z.number().finite().min(CANVAS_ITEM_MIN_HEIGHT).max(CANVAS_ITEM_MAX_HEIGHT),
});

export const cursorSchema = z.string().min(1).max(512);

export const listLimitQuerySchema = z
  .string()
  .regex(/^\d+$/, m.limit)
  .transform((value) => Number(value))
  .pipe(z.int().min(1).max(CANVAS_LIST_LIMIT_MAX));

export const searchLimitQuerySchema = z
  .string()
  .regex(/^\d+$/, m.limit)
  .transform((value) => Number(value))
  .pipe(z.int().min(1).max(CANVAS_SEARCH_LIMIT_MAX));

export const displaySchema = z.enum(['compact', 'summary', 'full']);
export const textStyleSchema = z.enum(['card', 'sticky', 'free_text']);
export const regionLayoutSchema = z.enum(['free', 'mindmap']);

export const boardAppearanceSchema = z.strictObject({
  background: z.enum(['warm', 'plain']),
});

export const defaultBoardAppearance = { background: 'warm' } as const;

export const relationAppearanceSchema = z.strictObject({
  dash: z.enum(['solid', 'dashed', 'dotted']),
  width: z.enum(['thin', 'medium', 'thick']),
  color: z.enum(['gray', 'blue', 'green', 'red']),
  arrow: z.enum(['end', 'none']),
});

export const defaultRelationAppearance = {
  dash: 'solid',
  width: 'thin',
  color: 'gray',
  arrow: 'end',
} as const;

export type Point = z.infer<typeof pointSchema>;
export type Size = z.infer<typeof sizeSchema>;
export type DisplayMode = z.infer<typeof displaySchema>;
export type TextStyle = z.infer<typeof textStyleSchema>;
export type RegionLayout = z.infer<typeof regionLayoutSchema>;
export type BoardAppearance = z.infer<typeof boardAppearanceSchema>;
export type RelationAppearance = z.infer<typeof relationAppearanceSchema>;
