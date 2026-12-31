import { z } from 'zod';
import { boardItemSchema, boardRefItemDraftSchema, boardRefItemSchema, boardSchema, contentItemDraftSchema, regionItemSchema } from './board.js';
import { contentCreateSchema, contentPatchBodySchema, contentSchema, descriptionSchema, relationLabelSchema, titleSchema } from './content.js';
import { CANVAS_BOARD_ITEM_MAX, CANVAS_MATERIAL_DIRECT_MAX, CANVAS_RELATION_PROJECTION_MAX } from './limits.js';
import { canvasMessages as m } from './messages.js';
import {
  boardAppearanceSchema,
  displaySchema,
  pointSchema,
  regionLayoutSchema,
  relationAppearanceSchema,
  revisionSchema,
  sizeSchema,
  textStyleSchema,
  timestampSchema,
  uuidSchema,
} from './primitives.js';
import { boardRelationViewSchema, knowledgeRelationSchema, materialLinkSchema, materialsPutBodySchema } from './relation.js';

const itemList = z.array(uuidSchema).min(1).max(CANVAS_BOARD_ITEM_MAX, m.itemCap);

const moveItemSchema = z.strictObject({
  id: uuidSchema,
  position: pointSchema,
  size: sizeSchema,
});

const fieldPatchSchema = z.strictObject({
  id: uuidSchema,
  regionId: uuidSchema.nullable(),
  treeParentItemId: uuidSchema.nullable(),
  order: z.int().nonnegative().max(100_000),
  position: pointSchema,
  size: sizeSchema,
  collapsed: z.boolean(),
});

export const createContentAndPlaceCommandSchema = z
  .strictObject({
    type: z.literal('create_content_and_place'),
    content: contentCreateSchema,
    item: contentItemDraftSchema,
  })
  .refine((command) => command.item.contentId === command.content.id, { message: m.dangling });

export const placeContentCommandSchema = z.strictObject({
  type: z.literal('place_content'),
  item: contentItemDraftSchema,
});

export const moveResizeCommandSchema = z.strictObject({
  type: z.literal('move_resize'),
  items: z.array(moveItemSchema).min(1).max(CANVAS_BOARD_ITEM_MAX, m.itemCap),
});

export const groupCommandSchema = z
  .strictObject({
    type: z.literal('group'),
    regionId: uuidSchema,
    layout: regionLayoutSchema,
    title: titleSchema,
    itemIds: itemList,
    rootItemId: uuidSchema.nullable(),
  })
  .refine((command) => command.layout === 'free' || (command.rootItemId !== null && command.itemIds.includes(command.rootItemId)), {
    message: m.mindmapRootMissing,
  });

export const dissolveRegionCommandSchema = z.strictObject({
  type: z.literal('dissolve_region'),
  regionId: uuidSchema,
  placements: z
    .array(z.strictObject({ id: uuidSchema, position: pointSchema, size: sizeSchema }))
    .min(1)
    .max(CANVAS_BOARD_ITEM_MAX)
    .optional(),
});

export const addMindmapItemCommandSchema = z
  .strictObject({
    type: z.literal('add_mindmap_item'),
    regionId: uuidSchema,
    mode: z.enum(['child', 'sibling']),
    anchorItemId: uuidSchema,
    content: contentCreateSchema,
    itemId: uuidSchema,
    size: sizeSchema,
    display: displaySchema,
    style: textStyleSchema.nullable(),
  })
  .refine((command) => command.itemId !== command.content.id, { message: m.duplicateId });

export const reparentMindmapCommandSchema = z.strictObject({
  type: z.literal('reparent_mindmap'),
  itemId: uuidSchema,
  parentItemId: uuidSchema,
});

export const joinMindmapCommandSchema = z.strictObject({
  type: z.literal('join_mindmap'),
  itemId: uuidSchema,
  parentItemId: uuidSchema,
});

export const detachMindmapCommandSchema = z.strictObject({
  type: z.literal('detach_mindmap'),
  itemId: uuidSchema,
});

export const setCollapsedCommandSchema = z.strictObject({
  type: z.literal('set_collapsed'),
  itemId: uuidSchema,
  collapsed: z.boolean(),
});

export const removeItemsCommandSchema = z.strictObject({
  type: z.literal('remove_items'),
  itemIds: itemList,
});

export const placeBoardRefCommandSchema = z
  .strictObject({
    type: z.literal('place_board_ref'),
    item: boardRefItemDraftSchema,
  })
  .refine((command) => command.item.targetBoardId !== command.item.id, { message: m.boardSelf });

export const setRelationViewCommandSchema = z.strictObject({
  type: z.literal('set_relation_view'),
  relationId: uuidSchema,
  fromItemId: uuidSchema.nullable(),
  toItemId: uuidSchema.nullable(),
  hidden: z.boolean(),
  appearance: relationAppearanceSchema.nullable(),
});

export const clearRelationViewCommandSchema = z.strictObject({
  type: z.literal('clear_relation_view'),
  relationId: uuidSchema,
});

export const setItemPresentationCommandSchema = z.strictObject({
  type: z.literal('set_item_presentation'),
  itemId: uuidSchema,
  display: displaySchema,
  style: textStyleSchema.nullable(),
});

export const updateRegionCommandSchema = z.strictObject({
  type: z.literal('update_region'),
  regionId: uuidSchema,
  title: titleSchema,
});

export const revertCreatedContentCommandSchema = z.strictObject({
  type: z.literal('revert_created_content'),
  contentId: uuidSchema,
  expectedContentRevision: revisionSchema,
  itemIds: itemList,
  updateItems: z.array(boardItemSchema).max(CANVAS_BOARD_ITEM_MAX),
  usageFingerprint: z.string().min(2).max(200_000),
});

export const restoreItemsCommandSchema = z.strictObject({
  type: z.literal('restore_items'),
  items: z.array(boardItemSchema).min(1).max(CANVAS_BOARD_ITEM_MAX, m.itemCap),
});

export const restoreGroupedRegionCommandSchema = z.strictObject({
  type: z.literal('restore_grouped_region'),
  region: regionItemSchema,
  members: z.array(fieldPatchSchema).min(1).max(CANVAS_BOARD_ITEM_MAX),
});

export const restoreItemFieldsCommandSchema = z.strictObject({
  type: z.literal('restore_item_fields'),
  items: z.array(fieldPatchSchema).min(1).max(CANVAS_BOARD_ITEM_MAX),
  relayoutRegionIds: z.array(uuidSchema).max(CANVAS_BOARD_ITEM_MAX),
});

/** 只包含发生变化的展示，不是整份账号快照。 */
export const revertItemsCommandSchema = z
  .strictObject({
    type: z.literal('revert_items'),
    deleteItemIds: z.array(uuidSchema).max(CANVAS_BOARD_ITEM_MAX),
    restoreItems: z.array(boardItemSchema).max(CANVAS_BOARD_ITEM_MAX),
    updateItems: z.array(boardItemSchema).max(CANVAS_BOARD_ITEM_MAX),
  })
  .refine((command) => command.deleteItemIds.length + command.restoreItems.length + command.updateItems.length > 0, {
    message: m.emptyPatch,
  });

export const boardCommandSchemas = [
  createContentAndPlaceCommandSchema,
  placeContentCommandSchema,
  moveResizeCommandSchema,
  groupCommandSchema,
  dissolveRegionCommandSchema,
  addMindmapItemCommandSchema,
  reparentMindmapCommandSchema,
  joinMindmapCommandSchema,
  detachMindmapCommandSchema,
  setCollapsedCommandSchema,
  removeItemsCommandSchema,
  placeBoardRefCommandSchema,
  setRelationViewCommandSchema,
  clearRelationViewCommandSchema,
  setItemPresentationCommandSchema,
  updateRegionCommandSchema,
  revertCreatedContentCommandSchema,
  restoreItemsCommandSchema,
  restoreGroupedRegionCommandSchema,
  restoreItemFieldsCommandSchema,
  revertItemsCommandSchema,
] as const;

export const boardCommandSchema = z.discriminatedUnion('type', [
  createContentAndPlaceCommandSchema,
  placeContentCommandSchema,
  moveResizeCommandSchema,
  groupCommandSchema,
  dissolveRegionCommandSchema,
  addMindmapItemCommandSchema,
  reparentMindmapCommandSchema,
  joinMindmapCommandSchema,
  detachMindmapCommandSchema,
  setCollapsedCommandSchema,
  removeItemsCommandSchema,
  placeBoardRefCommandSchema,
  setRelationViewCommandSchema,
  clearRelationViewCommandSchema,
  setItemPresentationCommandSchema,
  updateRegionCommandSchema,
  revertCreatedContentCommandSchema,
  restoreItemsCommandSchema,
  restoreGroupedRegionCommandSchema,
  restoreItemFieldsCommandSchema,
  revertItemsCommandSchema,
]);

export const boardCommandRequestSchema = z.strictObject({
  expectedRevision: revisionSchema,
  mutationId: uuidSchema,
  command: boardCommandSchema,
});

/** 内容创建请求包进领域操作。`contentCreateSchema` 自己是联合，不能直接当判别成员。 */
export const createContentOperationSchema = z.strictObject({
  type: z.literal('create_content'),
  content: contentCreateSchema,
});

export const patchContentOperationSchema = z
  .strictObject({
    type: z.literal('patch_content'),
    contentId: uuidSchema,
    expectedRevision: revisionSchema,
    title: titleSchema.optional(),
    summary: contentPatchBodySchema.shape.summary,
    payload: contentPatchBodySchema.shape.payload,
    presentation: contentPatchBodySchema.shape.presentation,
  })
  .refine(
    (body) =>
      body.title !== undefined ||
      body.summary !== undefined ||
      body.payload !== undefined ||
      body.presentation !== undefined,
    { message: m.emptyPatch },
  );

export const deleteContentOperationSchema = z.strictObject({
  type: z.literal('delete_content'),
  contentId: uuidSchema,
  expectedRevision: revisionSchema,
  fingerprint: z.string().min(2).max(200_000),
});

export const putContentMaterialsOperationSchema = materialsPutBodySchema.extend({
  type: z.literal('put_content_materials'),
  contentId: uuidSchema,
});

export const duplicateContentOperationSchema = z.strictObject({
  type: z.literal('duplicate_content'),
  sourceId: uuidSchema,
  id: uuidSchema,
  expectedRevision: revisionSchema,
});

export const createRelationOperationSchema = z
  .strictObject({
    type: z.literal('create_relation'),
    id: uuidSchema,
    fromContentId: uuidSchema,
    toContentId: uuidSchema,
    label: relationLabelSchema,
    description: descriptionSchema,
    board: z
      .strictObject({
        boardId: uuidSchema,
        expectedRevision: revisionSchema,
        fromItemId: uuidSchema.nullable(),
        toItemId: uuidSchema.nullable(),
        hidden: z.boolean(),
        appearance: relationAppearanceSchema.nullable(),
      })
      .optional(),
  })
  .refine((body) => body.fromContentId !== body.toContentId, { message: m.selfRelation });

export const patchRelationOperationSchema = z
  .strictObject({
    type: z.literal('patch_relation'),
    relationId: uuidSchema,
    expectedRevision: revisionSchema,
    label: relationLabelSchema.optional(),
    description: descriptionSchema.optional(),
  })
  .refine((body) => body.label !== undefined || body.description !== undefined, { message: m.emptyPatch });

export const deleteRelationOperationSchema = z.strictObject({
  type: z.literal('delete_relation'),
  relationId: uuidSchema,
  expectedRevision: revisionSchema,
});

export const putRelationMaterialsOperationSchema = materialsPutBodySchema.extend({
  type: z.literal('put_relation_materials'),
  relationId: uuidSchema,
});

const boardExpectationSchema = z.strictObject({
  id: uuidSchema,
  expectedRevision: revisionSchema,
});

export const restoreDeletedContentOperationSchema = z.strictObject({
  type: z.literal('restore_deleted_content'),
  content: contentSchema,
  items: z.array(boardItemSchema).max(CANVAS_BOARD_ITEM_MAX),
  relations: z.array(knowledgeRelationSchema).max(CANVAS_RELATION_PROJECTION_MAX),
  relationViews: z.array(boardRelationViewSchema).max(CANVAS_RELATION_PROJECTION_MAX),
  materials: z.array(materialLinkSchema).max(2000),
  boards: z.array(boardExpectationSchema).max(500),
});

export const restoreDeletedRelationOperationSchema = z.strictObject({
  type: z.literal('restore_deleted_relation'),
  relation: knowledgeRelationSchema,
  relationViews: z.array(boardRelationViewSchema).max(CANVAS_RELATION_PROJECTION_MAX),
  materials: z.array(materialLinkSchema).max(CANVAS_MATERIAL_DIRECT_MAX),
  boards: z.array(boardExpectationSchema).max(500),
});

export const createBoardOperationSchema = z.strictObject({
  type: z.literal('create_board'),
  id: uuidSchema,
  title: titleSchema,
  appearance: boardAppearanceSchema.optional(),
});

export const patchBoardOperationSchema = z
  .strictObject({
    type: z.literal('patch_board'),
    boardId: uuidSchema,
    expectedRevision: revisionSchema,
    title: titleSchema.optional(),
    appearance: boardAppearanceSchema.optional(),
  })
  .refine((body) => body.title !== undefined || body.appearance !== undefined, { message: m.emptyPatch });

export const deleteBoardOperationSchema = z.strictObject({
  type: z.literal('delete_board'),
  boardId: uuidSchema,
  expectedRevision: revisionSchema,
});

export const restoreDeletedBoardOperationSchema = z.strictObject({
  type: z.literal('restore_deleted_board'),
  board: boardSchema,
  items: z.array(boardItemSchema).max(CANVAS_BOARD_ITEM_MAX),
  relationViews: z.array(boardRelationViewSchema).max(CANVAS_RELATION_PROJECTION_MAX),
  references: z.array(boardRefItemSchema).max(CANVAS_BOARD_ITEM_MAX),
  /** 其他画布上因拆引用而消失的区域等展示。 */
  removedItems: z.array(boardItemSchema).max(CANVAS_BOARD_ITEM_MAX),
  /** 其他画布上仍在、但坐标或层级变了的展示，按删除前的整项放回。 */
  changedItems: z.array(boardItemSchema).max(CANVAS_BOARD_ITEM_MAX),
  boards: z.array(boardExpectationSchema).max(500),
});

export const domainOperationSchema = z.discriminatedUnion('type', [
  ...boardCommandSchemas,
  createContentOperationSchema,
  patchContentOperationSchema,
  deleteContentOperationSchema,
  putContentMaterialsOperationSchema,
  duplicateContentOperationSchema,
  createRelationOperationSchema,
  patchRelationOperationSchema,
  deleteRelationOperationSchema,
  putRelationMaterialsOperationSchema,
  restoreDeletedContentOperationSchema,
  restoreDeletedRelationOperationSchema,
  createBoardOperationSchema,
  patchBoardOperationSchema,
  deleteBoardOperationSchema,
  restoreDeletedBoardOperationSchema,
]);

export const resourceRevisionSchema = z.strictObject({
  kind: z.enum(['board', 'content', 'relation']),
  id: uuidSchema,
  /** 操作前的修订。资源当时不存在则为 null。 */
  before: revisionSchema.nullable(),
  /** 操作后撤销仍合法时的修订。资源被删除则为 null，表示它必须仍然不存在。 */
  after: revisionSchema.nullable(),
});

export const historyEntrySchema = z.strictObject({
  id: uuidSchema,
  at: timestampSchema,
  label: z.string().min(1).max(80),
  forward: domainOperationSchema,
  inverse: domainOperationSchema,
  resources: z.array(resourceRevisionSchema).min(1).max(500),
});

/** 服务端持久化的删除凭据。核心账号里没有这一行。 */
export const tombstoneSchema = z.strictObject({
  resourceKind: z.enum(['content', 'relation', 'board']),
  resourceId: uuidSchema,
  revision: revisionSchema,
  historyId: uuidSchema,
  open: z.boolean(),
});

export type BoardCommand = z.infer<typeof boardCommandSchema>;
export type BoardCommandRequest = z.infer<typeof boardCommandRequestSchema>;
export type DomainOperation = z.infer<typeof domainOperationSchema>;
export type ResourceRevision = z.infer<typeof resourceRevisionSchema>;
export type HistoryEntry = z.infer<typeof historyEntrySchema>;
export type Tombstone = z.infer<typeof tombstoneSchema>;
