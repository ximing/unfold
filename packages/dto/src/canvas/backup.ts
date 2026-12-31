import { z } from 'zod';
import { boardItemSchema, boardSchema } from './board.js';
import { contentSchema } from './content.js';
import { CANVAS_ASSET_MIMES, CANVAS_IMAGE_MAX_BYTES } from './limits.js';
import { timestampSchema, uuidSchema } from './primitives.js';
import { boardRelationViewSchema, knowledgeRelationSchema, materialLinkSchema } from './relation.js';

export const assetMimeSchema = z.enum(CANVAS_ASSET_MIMES);

export const embeddedAssetSchema = z.strictObject({
  source: z.literal('embedded'),
  id: uuidSchema,
  mime: assetMimeSchema,
  byteSize: z.int().positive().max(CANVAS_IMAGE_MAX_BYTES),
  dataBase64: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(14_000_000),
});

export const builtinAssetSchema = z.strictObject({
  source: z.literal('builtin'),
  id: uuidSchema,
  builtinKey: z.literal('inspiration'),
  mime: z.literal('image/svg+xml'),
  byteSize: z.literal(0),
});

export const backupAssetSchema = z.discriminatedUnion('source', [embeddedAssetSchema, builtinAssetSchema]);

/** 正式备份。没有 userId、磁盘路径或任意 URL。图片只在 assets 里。 */
export const canvasBackupSchema = z.strictObject({
  format: z.literal('unfold-canvas'),
  version: z.literal(1),
  exportedAt: timestampSchema,
  contents: z.array(contentSchema),
  materials: z.array(materialLinkSchema),
  boards: z.array(boardSchema),
  items: z.array(boardItemSchema),
  relations: z.array(knowledgeRelationSchema),
  relationViews: z.array(boardRelationViewSchema),
  assets: z.array(backupAssetSchema),
});

export const canvasImportBodySchema = z.discriminatedUnion('source', [
  z.strictObject({
    source: z.literal('backup'),
    document: canvasBackupSchema,
  }),
  z.strictObject({
    source: z.literal('prototype-v2'),
    document: z.unknown(),
  }),
]);

export const canvasImportResultSchema = z.strictObject({
  boardIds: z.array(uuidSchema),
  contentCount: z.int().nonnegative(),
  relationCount: z.int().nonnegative(),
  assetCount: z.int().nonnegative(),
});

export type AssetMime = z.infer<typeof assetMimeSchema>;
export type BackupAsset = z.infer<typeof backupAssetSchema>;
export type CanvasBackup = z.infer<typeof canvasBackupSchema>;
export type CanvasImportBody = z.infer<typeof canvasImportBodySchema>;
export type CanvasImportResult = z.infer<typeof canvasImportResultSchema>;
