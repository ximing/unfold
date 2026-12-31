import { z } from 'zod';
import { contentKindSchema, descriptionSchema, relationLabelSchema, templateKindSchema, titleSchema } from './content.js';
import { canvasMessages as m } from './messages.js';
import { relationAppearanceSchema, revisionSchema, timestampSchema, uuidSchema } from './primitives.js';
import { CANVAS_MATERIAL_DIRECT_MAX } from './limits.js';

export const materialOwnerKindSchema = z.enum(['content', 'relation']);

export const knowledgeRelationSchema = z
  .strictObject({
    id: uuidSchema,
    fromContentId: uuidSchema,
    toContentId: uuidSchema,
    label: relationLabelSchema,
    description: descriptionSchema,
    revision: revisionSchema,
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .refine((relation) => relation.fromContentId !== relation.toContentId, { message: m.selfRelation });

export const materialLinkSchema = z.strictObject({
  ownerKind: materialOwnerKindSchema,
  ownerId: uuidSchema,
  contentId: uuidSchema,
  order: z.int().nonnegative(),
});

export const materialSummarySchema = z.strictObject({
  ownerKind: materialOwnerKindSchema,
  ownerId: uuidSchema,
  contentId: uuidSchema,
  order: z.int().nonnegative(),
  content: z.strictObject({
    id: uuidSchema,
    title: z.string(),
    summary: z.string(),
    kind: contentKindSchema,
    template: templateKindSchema.nullable(),
    revision: revisionSchema,
  }),
});

export const boardRelationViewSchema = z.strictObject({
  boardId: uuidSchema,
  relationId: uuidSchema,
  fromItemId: uuidSchema.nullable(),
  toItemId: uuidSchema.nullable(),
  hidden: z.boolean(),
  appearance: relationAppearanceSchema.nullable(),
});

/** 一块画布上一条关系的视图。同一 relationId 在不同画布各有一条，不能只靠 relationId 删除。 */
export const relationViewKeySchema = z.strictObject({
  boardId: uuidSchema,
  relationId: uuidSchema,
});

export const projectedRelationSchema = z.strictObject({
  relationId: uuidSchema,
  fromContentId: uuidSchema,
  toContentId: uuidSchema,
  fromItemId: uuidSchema,
  toItemId: uuidSchema,
  label: z.string(),
  appearance: relationAppearanceSchema.nullable(),
});

export const materialIdsSchema = z.array(uuidSchema).max(CANVAS_MATERIAL_DIRECT_MAX, m.materialTooMany);

export const materialsPutBodySchema = z.strictObject({
  expectedRevision: revisionSchema,
  materialIds: materialIdsSchema,
});

export const contentUsageSchema = z.strictObject({
  contentId: uuidSchema,
  revision: revisionSchema,
  boards: z.array(
    z.strictObject({
      id: uuidSchema,
      title: titleSchema,
      itemIds: z.array(uuidSchema),
    }),
  ),
  relationIds: z.array(uuidSchema),
  materialOwners: z.array(
    z.strictObject({
      ownerKind: materialOwnerKindSchema,
      ownerId: uuidSchema,
    }),
  ),
  fingerprint: z.string().min(2).max(200_000),
});

export type MaterialOwnerKind = z.infer<typeof materialOwnerKindSchema>;
export type KnowledgeRelation = z.infer<typeof knowledgeRelationSchema>;
export type MaterialLink = z.infer<typeof materialLinkSchema>;
export type MaterialSummary = z.infer<typeof materialSummarySchema>;
export type BoardRelationView = z.infer<typeof boardRelationViewSchema>;
export type RelationViewKey = z.infer<typeof relationViewKeySchema>;
export type ProjectedRelation = z.infer<typeof projectedRelationSchema>;
export type MaterialsPutBody = z.infer<typeof materialsPutBodySchema>;
export type ContentUsage = z.infer<typeof contentUsageSchema>;
