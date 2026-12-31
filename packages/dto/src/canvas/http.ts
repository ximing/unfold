import { z } from 'zod';
import { boardItemSchema, boardSchema } from './board.js';
import { historyEntrySchema, tombstoneSchema } from './command.js';
import { contentKindSchema, contentSchema, contentSummarySchema, descriptionSchema, relationLabelSchema, titleSchema } from './content.js';
import {
  CANVAS_API_PREFIX,
  CANVAS_CLIENT_ID_MAX,
  CANVAS_EXCERPT_MAX,
  CANVAS_IMAGE_MAX_BYTES,
  CANVAS_QUERY_MAX,
  CANVAS_RELATION_PROJECTION_MAX,
} from './limits.js';
import { canvasMessages as m } from './messages.js';
import {
  boardAppearanceSchema,
  cursorSchema,
  listLimitQuerySchema,
  relationAppearanceSchema,
  revisionSchema,
  searchLimitQuerySchema,
  timestampSchema,
  uuidSchema,
} from './primitives.js';
import {
  boardRelationViewSchema,
  knowledgeRelationSchema,
  materialLinkSchema,
  materialOwnerKindSchema,
  materialSummarySchema,
  projectedRelationSchema,
  relationViewKeySchema,
} from './relation.js';

export const CANVAS_CLIENT_HEADER = 'x-unfold-client';

export const canvasErrorCodeSchema = z.enum([
  'unauthenticated',
  'not_found',
  'invalid_body',
  'conflict',
  'payload_too_large',
]);

const queryText = (max: number) => z.string().transform((value) => value.trim()).pipe(z.string().max(max));

export const assetSchema = z.strictObject({
  id: uuidSchema,
  mime: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  byteSize: z.int().positive().max(CANVAS_IMAGE_MAX_BYTES),
  createdAt: timestampSchema,
});

export const assetCreateFieldsSchema = z.strictObject({
  id: uuidSchema,
});

export const createBoardBodySchema = z.strictObject({
  id: uuidSchema,
  title: titleSchema,
  appearance: boardAppearanceSchema.optional(),
});

export const updateBoardBodySchema = z
  .strictObject({
    expectedRevision: revisionSchema,
    title: titleSchema.optional(),
    appearance: boardAppearanceSchema.optional(),
  })
  .refine((body) => body.title !== undefined || body.appearance !== undefined, { message: m.emptyPatch });

export const deleteRevisionBodySchema = z.strictObject({
  expectedRevision: revisionSchema,
});

export const deleteContentBodySchema = z.strictObject({
  expectedRevision: revisionSchema,
  fingerprint: z.string().min(2).max(200_000),
});

export const duplicateContentBodySchema = z.strictObject({
  id: uuidSchema,
  expectedRevision: revisionSchema,
});

export const listBoardsQuerySchema = z.strictObject({
  cursor: cursorSchema.optional(),
  limit: listLimitQuerySchema.optional(),
});

export const listContentsQuerySchema = z.strictObject({
  q: queryText(CANVAS_QUERY_MAX).optional(),
  unplaced: z.enum(['true', 'false']).optional(),
  kind: contentKindSchema.optional(),
  cursor: cursorSchema.optional(),
  limit: listLimitQuerySchema.optional(),
});

export const searchQuerySchema = z.strictObject({
  q: z.string().transform((value) => value.trim()).pipe(z.string().min(1).max(CANVAS_QUERY_MAX)),
  boardId: uuidSchema.optional(),
  cursor: cursorSchema.optional(),
  limit: searchLimitQuerySchema.optional(),
});

export const boardListResponseSchema = z.strictObject({
  items: z.array(boardSchema),
  nextCursor: z.string().nullable(),
});

export const contentListResponseSchema = z.strictObject({
  items: z.array(contentSummarySchema),
  nextCursor: z.string().nullable(),
});

/** 读取画布。创建和编辑用 `boardMutationResponseSchema`，这里没有 history。 */
export const boardResponseSchema = z.strictObject({ board: boardSchema });

export const contentDetailResponseSchema = z.strictObject({
  content: contentSchema,
  materials: z.array(materialSummarySchema),
});

/** 恢复写请求只带删除凭据。旧资源和旧修订在服务端历史里，不由客户端提交。 */
export const restoreCredentialSchema = z.strictObject({
  historyId: uuidSchema,
  tombstoneRevision: revisionSchema,
});

export const restoreContentBodySchema = restoreCredentialSchema;
export const restoreRelationBodySchema = restoreCredentialSchema;
export const restoreBoardBodySchema = restoreCredentialSchema;

export const boardSnapshotSchema = z.strictObject({
  board: boardSchema,
  items: z.array(boardItemSchema),
  contents: z.array(contentSchema),
  relations: z.array(knowledgeRelationSchema).max(CANVAS_RELATION_PROJECTION_MAX),
  relationViews: z.array(boardRelationViewSchema),
  materials: z.array(materialSummarySchema),
  projections: z.array(projectedRelationSchema).max(CANVAS_RELATION_PROJECTION_MAX),
});

export const boardPatchSchema = z.strictObject({
  board: boardSchema.optional(),
  upsertBoards: z.array(boardSchema),
  deleteBoardIds: z.array(uuidSchema),
  upsertItems: z.array(boardItemSchema),
  deleteItemIds: z.array(uuidSchema),
  upsertContents: z.array(contentSchema),
  deleteContentIds: z.array(uuidSchema),
  upsertRelations: z.array(knowledgeRelationSchema),
  deleteRelationIds: z.array(uuidSchema),
  upsertRelationViews: z.array(boardRelationViewSchema),
  deleteRelationViewIds: z.array(relationViewKeySchema),
  upsertMaterials: z.array(materialLinkSchema),
  deleteMaterials: z.array(
    z.strictObject({
      ownerKind: materialOwnerKindSchema,
      ownerId: uuidSchema,
      contentId: uuidSchema,
    }),
  ),
});

/** 线上历史。historyEntrySchema 加上这次变更的 patch，仍然没有 snapshot。 */
export const historyRecordSchema = historyEntrySchema.extend({
  patch: boardPatchSchema,
});

function withHistoryEffect<const S extends z.ZodRawShape>(shape: S) {
  return z.strictObject({
    ...shape,
    history: historyRecordSchema,
    tombstone: tombstoneSchema.nullable(),
    affectedBoardIds: z.array(uuidSchema),
  });
}

/** 创建和编辑画布。`history.patch` 是这次变更，没有另放一份顶层 patch。 */
export const boardMutationResponseSchema = withHistoryEffect({ board: boardSchema });

/** 创建和编辑内容。读取详情仍是 `contentDetailResponseSchema`。 */
export const contentResponseSchema = withHistoryEffect({ content: contentSchema });

export const contentMaterialsResponseSchema = withHistoryEffect({
  content: contentSchema,
  materials: z.array(materialLinkSchema),
});

export const duplicateContentResponseSchema = withHistoryEffect({
  content: contentSchema,
  materials: z.array(materialLinkSchema),
});

export const deletedContentResponseSchema = z.strictObject({
  id: uuidSchema,
  affectedBoardIds: z.array(uuidSchema),
  history: historyRecordSchema,
  tombstone: z.strictObject({
    ...tombstoneSchema.shape,
    open: z.literal(true),
  }),
});

export const deletedResponseSchema = deletedContentResponseSchema;
export const deletedBoardResponseSchema = deletedContentResponseSchema;

export const restoreContentResponseSchema = withHistoryEffect({ content: contentSchema });
export const restoreRelationResponseSchema = withHistoryEffect({ relation: knowledgeRelationSchema });
export const restoreBoardResponseSchema = withHistoryEffect({ board: boardSchema });

export const historyApplyBodySchema = z.strictObject({
  tombstoneRevision: revisionSchema.nullable(),
});

export const historyApplyResponseSchema = withHistoryEffect({});

export const boardCommandResultSchema = z.strictObject({
  boardId: uuidSchema,
  revision: revisionSchema,
  mutationId: uuidSchema,
  replayed: z.boolean(),
  patch: boardPatchSchema,
  snapshot: boardSnapshotSchema,
  history: historyRecordSchema,
  tombstone: tombstoneSchema.nullable(),
});

const relationBoardSchema = z.strictObject({
  boardId: uuidSchema,
  expectedRevision: revisionSchema,
  fromItemId: uuidSchema.nullable(),
  toItemId: uuidSchema.nullable(),
  hidden: z.boolean(),
  appearance: relationAppearanceSchema.nullable(),
});

export const createRelationBodySchema = z
  .strictObject({
    id: uuidSchema,
    fromContentId: uuidSchema,
    toContentId: uuidSchema,
    label: relationLabelSchema,
    description: descriptionSchema,
    board: relationBoardSchema.optional(),
  })
  .refine((body) => body.fromContentId !== body.toContentId, { message: m.selfRelation });

export const relationResponseSchema = withHistoryEffect({
  relation: knowledgeRelationSchema,
  view: boardRelationViewSchema.nullable(),
});

export const relationDetailResponseSchema = z.strictObject({
  relation: knowledgeRelationSchema,
  materials: z.array(materialSummarySchema),
});

export const relationMaterialsResponseSchema = withHistoryEffect({
  relation: knowledgeRelationSchema,
  materials: z.array(materialLinkSchema),
});

export const patchRelationBodySchema = z
  .strictObject({
    expectedRevision: revisionSchema,
    label: relationLabelSchema.optional(),
    description: descriptionSchema.optional(),
  })
  .refine((body) => body.label !== undefined || body.description !== undefined, { message: m.emptyPatch });

export const assetResponseSchema = z.strictObject({ asset: assetSchema });

export const canvasSearchHitSchema = z.strictObject({
  kind: z.enum(['board', 'content', 'relation']),
  id: uuidSchema,
  title: z.string(),
  excerpt: z.string().max(CANVAS_EXCERPT_MAX),
  boardId: uuidSchema.nullable(),
  itemId: uuidSchema.nullable(),
});

export const canvasSearchResponseSchema = z.strictObject({
  hits: z.array(canvasSearchHitSchema),
  nextCursor: z.string().nullable(),
});

export const canvasLiveEventSchema = z.strictObject({
  type: z.literal('canvas_changed'),
  resource: z.enum(['content', 'board', 'relation', 'asset']),
  id: uuidSchema,
  revision: revisionSchema.nullable(),
  clientId: z.string().min(1).max(CANVAS_CLIENT_ID_MAX).nullable(),
  mutationId: uuidSchema.nullable(),
});

export const clientIdHeaderSchema = z.string().transform((value) => value.trim()).pipe(z.string().min(1).max(CANVAS_CLIENT_ID_MAX));

/** 路径与 schema 名。后续实现按这张表接线，不另起形状。 */
export const canvasRoutes = [
  { name: 'listBoards', method: 'GET', path: `${CANVAS_API_PREFIX}/boards`, query: 'listBoardsQuerySchema', body: null, success: 200, response: 'boardListResponseSchema' },
  { name: 'createBoard', method: 'POST', path: `${CANVAS_API_PREFIX}/boards`, query: null, body: 'createBoardBodySchema', success: 201, response: 'boardMutationResponseSchema' },
  { name: 'getBoard', method: 'GET', path: `${CANVAS_API_PREFIX}/boards/:id`, query: null, body: null, success: 200, response: 'boardResponseSchema' },
  { name: 'updateBoard', method: 'PATCH', path: `${CANVAS_API_PREFIX}/boards/:id`, query: null, body: 'updateBoardBodySchema', success: 200, response: 'boardMutationResponseSchema' },
  { name: 'deleteBoard', method: 'DELETE', path: `${CANVAS_API_PREFIX}/boards/:id`, query: null, body: 'deleteRevisionBodySchema', success: 200, response: 'deletedBoardResponseSchema' },
  { name: 'restoreBoard', method: 'POST', path: `${CANVAS_API_PREFIX}/boards/:id/restore`, query: null, body: 'restoreBoardBodySchema', success: 200, response: 'restoreBoardResponseSchema' },
  { name: 'getSnapshot', method: 'GET', path: `${CANVAS_API_PREFIX}/boards/:id/snapshot`, query: null, body: null, success: 200, response: 'boardSnapshotSchema' },
  { name: 'boardCommands', method: 'POST', path: `${CANVAS_API_PREFIX}/boards/:id/commands`, query: null, body: 'boardCommandRequestSchema', success: 200, response: 'boardCommandResultSchema' },
  { name: 'exportBoard', method: 'GET', path: `${CANVAS_API_PREFIX}/boards/:id/export`, query: null, body: null, success: 200, response: 'canvasBackupSchema' },
  { name: 'listContents', method: 'GET', path: `${CANVAS_API_PREFIX}/contents`, query: 'listContentsQuerySchema', body: null, success: 200, response: 'contentListResponseSchema' },
  { name: 'createContent', method: 'POST', path: `${CANVAS_API_PREFIX}/contents`, query: null, body: 'contentCreateSchema', success: 201, response: 'contentResponseSchema' },
  { name: 'getContent', method: 'GET', path: `${CANVAS_API_PREFIX}/contents/:id`, query: null, body: null, success: 200, response: 'contentDetailResponseSchema' },
  { name: 'updateContent', method: 'PATCH', path: `${CANVAS_API_PREFIX}/contents/:id`, query: null, body: 'contentPatchBodySchema', success: 200, response: 'contentResponseSchema' },
  { name: 'deleteContent', method: 'DELETE', path: `${CANVAS_API_PREFIX}/contents/:id`, query: null, body: 'deleteContentBodySchema', success: 200, response: 'deletedContentResponseSchema' },
  { name: 'restoreContent', method: 'POST', path: `${CANVAS_API_PREFIX}/contents/:id/restore`, query: null, body: 'restoreContentBodySchema', success: 200, response: 'restoreContentResponseSchema' },
  { name: 'contentUsage', method: 'GET', path: `${CANVAS_API_PREFIX}/contents/:id/usage`, query: null, body: null, success: 200, response: 'contentUsageSchema' },
  { name: 'duplicateContent', method: 'POST', path: `${CANVAS_API_PREFIX}/contents/:id/duplicate`, query: null, body: 'duplicateContentBodySchema', success: 201, response: 'duplicateContentResponseSchema' },
  { name: 'putContentMaterials', method: 'PUT', path: `${CANVAS_API_PREFIX}/contents/:id/materials`, query: null, body: 'materialsPutBodySchema', success: 200, response: 'contentMaterialsResponseSchema' },
  { name: 'createRelation', method: 'POST', path: `${CANVAS_API_PREFIX}/relations`, query: null, body: 'createRelationBodySchema', success: 201, response: 'relationResponseSchema' },
  { name: 'getRelation', method: 'GET', path: `${CANVAS_API_PREFIX}/relations/:id`, query: null, body: null, success: 200, response: 'relationDetailResponseSchema' },
  { name: 'updateRelation', method: 'PATCH', path: `${CANVAS_API_PREFIX}/relations/:id`, query: null, body: 'patchRelationBodySchema', success: 200, response: 'relationResponseSchema' },
  { name: 'deleteRelation', method: 'DELETE', path: `${CANVAS_API_PREFIX}/relations/:id`, query: null, body: 'deleteRevisionBodySchema', success: 200, response: 'deletedResponseSchema' },
  { name: 'restoreRelation', method: 'POST', path: `${CANVAS_API_PREFIX}/relations/:id/restore`, query: null, body: 'restoreRelationBodySchema', success: 200, response: 'restoreRelationResponseSchema' },
  { name: 'putRelationMaterials', method: 'PUT', path: `${CANVAS_API_PREFIX}/relations/:id/materials`, query: null, body: 'materialsPutBodySchema', success: 200, response: 'relationMaterialsResponseSchema' },
  { name: 'createAsset', method: 'POST', path: `${CANVAS_API_PREFIX}/assets`, query: null, body: 'assetCreateFieldsSchema', success: 201, response: 'assetResponseSchema' },
  { name: 'getAsset', method: 'GET', path: `${CANVAS_API_PREFIX}/assets/:id`, query: null, body: null, success: 200, response: 'binary' },
  { name: 'applyHistory', method: 'POST', path: `${CANVAS_API_PREFIX}/history/:id/apply`, query: null, body: 'historyApplyBodySchema', success: 200, response: 'historyApplyResponseSchema' },
  { name: 'search', method: 'GET', path: `${CANVAS_API_PREFIX}/search`, query: 'searchQuerySchema', body: null, success: 200, response: 'canvasSearchResponseSchema' },
  { name: 'importCanvas', method: 'POST', path: `${CANVAS_API_PREFIX}/import`, query: null, body: 'canvasImportBodySchema', success: 201, response: 'canvasImportResultSchema' },
] as const;

export type BoardSnapshot = z.infer<typeof boardSnapshotSchema>;
export type BoardPatch = z.infer<typeof boardPatchSchema>;
export type BoardCommandResult = z.infer<typeof boardCommandResultSchema>;
export type BoardMutationResponse = z.infer<typeof boardMutationResponseSchema>;
export type HistoryRecord = z.infer<typeof historyRecordSchema>;
export type HistoryApplyBody = z.infer<typeof historyApplyBodySchema>;
export type HistoryApplyResponse = z.infer<typeof historyApplyResponseSchema>;
export type RestoreCredential = z.infer<typeof restoreCredentialSchema>;
export type CanvasSearchHit = z.infer<typeof canvasSearchHitSchema>;
export type CanvasSearchResponse = z.infer<typeof canvasSearchResponseSchema>;
export type CanvasLiveEvent = z.infer<typeof canvasLiveEventSchema>;
export type Asset = z.infer<typeof assetSchema>;
export type CreateRelationBody = z.infer<typeof createRelationBodySchema>;
export type CreateBoardBody = z.infer<typeof createBoardBodySchema>;
export type UpdateBoardBody = z.infer<typeof updateBoardBodySchema>;
export type DeleteContentBody = z.infer<typeof deleteContentBodySchema>;
