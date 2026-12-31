import { z } from 'zod';
import { richDocSchema } from '../rich-doc.js';
import {
  CANVAS_ATTRIBUTE_LINE_MAX,
  CANVAS_ATTRIBUTE_NOTE_MAX,
  CANVAS_CAPTION_MAX,
  CANVAS_CODE_SOURCE_MAX,
  CANVAS_LATEX_MAX,
  CANVAS_PERIOD_MAX,
  CANVAS_RELATION_DESCRIPTION_MAX,
  CANVAS_RELATION_LABEL_MAX,
  CANVAS_SUMMARY_MAX,
  CANVAS_TITLE_MAX,
} from './limits.js';
import { canvasMessages as m } from './messages.js';
import { revisionSchema, timestampSchema, uuidSchema } from './primitives.js';

function trimmed(max: number, maxMessage: string, emptyMessage?: string) {
  const bounded = emptyMessage ? z.string().min(1, emptyMessage).max(max, maxMessage) : z.string().max(max, maxMessage);
  return z.string().transform((value) => value.trim()).pipe(bounded);
}

function optionalTrimmed(max: number, maxMessage: string) {
  return trimmed(max, maxMessage).optional();
}

export const titleSchema = trimmed(CANVAS_TITLE_MAX, m.titleMax, m.emptyTitle);
export const summarySchema = trimmed(CANVAS_SUMMARY_MAX, m.summaryMax);
export const descriptionSchema = trimmed(CANVAS_RELATION_DESCRIPTION_MAX, m.descriptionMax);
export const relationLabelSchema = trimmed(CANVAS_RELATION_LABEL_MAX, m.labelMax);
export const captionSchema = trimmed(CANVAS_CAPTION_MAX, m.captionMax);

export const contentKindSchema = z.enum(['text', 'code', 'formula', 'image']);
export const templateKindSchema = z.enum(['person', 'event', 'place', 'period', 'group']);

export const codeLanguageSchema = z
  .string()
  .transform((value) => value.trim())
  .pipe(z.string().regex(/^[A-Za-z0-9_+#.-]{1,40}$/, m.language));

export const textWritePayloadSchema = z.strictObject({
  doc: richDocSchema,
});

export const textStoredPayloadSchema = z.strictObject({
  doc: richDocSchema,
  plain: z.string(),
});

export const codePayloadSchema = z.strictObject({
  language: codeLanguageSchema,
  source: z.string().max(CANVAS_CODE_SOURCE_MAX, m.sourceMax),
});

export const formulaPayloadSchema = z.strictObject({
  latex: z.string().max(CANVAS_LATEX_MAX, m.latexMax),
});

export const imagePayloadSchema = z.strictObject({
  assetId: uuidSchema,
  caption: captionSchema,
});

export const payloadWriteSchema = z.union([
  textWritePayloadSchema,
  codePayloadSchema,
  formulaPayloadSchema,
  imagePayloadSchema,
]);

const emptyAttributesSchema = z.strictObject({});

export const personAttributesSchema = z.strictObject({
  identity: optionalTrimmed(CANVAS_ATTRIBUTE_LINE_MAX, m.attributeMax),
  note: optionalTrimmed(CANVAS_ATTRIBUTE_NOTE_MAX, m.attributeMax),
});

export const eventAttributesSchema = z.strictObject({
  when: optionalTrimmed(CANVAS_ATTRIBUTE_LINE_MAX, m.attributeMax),
  where: optionalTrimmed(CANVAS_ATTRIBUTE_LINE_MAX, m.attributeMax),
  summary: optionalTrimmed(CANVAS_ATTRIBUTE_NOTE_MAX, m.attributeMax),
});

export const placeAttributesSchema = z.strictObject({
  note: optionalTrimmed(CANVAS_ATTRIBUTE_NOTE_MAX, m.attributeMax),
});

export const periodAttributesSchema = z.strictObject({
  start: optionalTrimmed(CANVAS_PERIOD_MAX, m.attributeMax),
  end: optionalTrimmed(CANVAS_PERIOD_MAX, m.attributeMax),
  note: optionalTrimmed(CANVAS_ATTRIBUTE_NOTE_MAX, m.attributeMax),
});

export const groupAttributesSchema = z.strictObject({
  note: optionalTrimmed(CANVAS_ATTRIBUTE_NOTE_MAX, m.attributeMax),
});

export const templateStateSchema = z.union([
  z.strictObject({ template: z.null(), attributes: emptyAttributesSchema }),
  z.strictObject({ template: z.literal('person'), attributes: personAttributesSchema }),
  z.strictObject({ template: z.literal('event'), attributes: eventAttributesSchema }),
  z.strictObject({ template: z.literal('place'), attributes: placeAttributesSchema }),
  z.strictObject({ template: z.literal('period'), attributes: periodAttributesSchema }),
  z.strictObject({ template: z.literal('group'), attributes: groupAttributesSchema }),
]);

function withTemplates<const S extends z.ZodRawShape>(shape: S) {
  return [
    z.strictObject({ ...shape, template: z.null(), attributes: emptyAttributesSchema }),
    z.strictObject({ ...shape, template: z.literal('person'), attributes: personAttributesSchema }),
    z.strictObject({ ...shape, template: z.literal('event'), attributes: eventAttributesSchema }),
    z.strictObject({ ...shape, template: z.literal('place'), attributes: placeAttributesSchema }),
    z.strictObject({ ...shape, template: z.literal('period'), attributes: periodAttributesSchema }),
    z.strictObject({ ...shape, template: z.literal('group'), attributes: groupAttributesSchema }),
  ] as const;
}

const identity = {
  id: uuidSchema,
  title: titleSchema,
  summary: summarySchema,
};

export const contentCreateSchema = z.union([
  ...withTemplates({ ...identity, kind: z.literal('text'), payload: textWritePayloadSchema }),
  ...withTemplates({ ...identity, kind: z.literal('code'), payload: codePayloadSchema }),
  ...withTemplates({ ...identity, kind: z.literal('formula'), payload: formulaPayloadSchema }),
  ...withTemplates({ ...identity, kind: z.literal('image'), payload: imagePayloadSchema }),
]);

const storedMeta = {
  revision: revisionSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
};

export const contentSchema = z.union([
  ...withTemplates({ ...identity, ...storedMeta, kind: z.literal('text'), payload: textStoredPayloadSchema }),
  ...withTemplates({ ...identity, ...storedMeta, kind: z.literal('code'), payload: codePayloadSchema }),
  ...withTemplates({ ...identity, ...storedMeta, kind: z.literal('formula'), payload: formulaPayloadSchema }),
  ...withTemplates({ ...identity, ...storedMeta, kind: z.literal('image'), payload: imagePayloadSchema }),
]);

export const contentPatchBodySchema = z
  .strictObject({
    expectedRevision: revisionSchema,
    title: titleSchema.optional(),
    summary: summarySchema.optional(),
    payload: payloadWriteSchema.optional(),
    presentation: templateStateSchema.optional(),
  })
  .refine(
    (body) =>
      body.title !== undefined ||
      body.summary !== undefined ||
      body.payload !== undefined ||
      body.presentation !== undefined,
    { message: m.emptyPatch },
  );

export const contentSummarySchema = z.strictObject({
  id: uuidSchema,
  title: z.string(),
  summary: z.string(),
  kind: contentKindSchema,
  template: templateKindSchema.nullable(),
  revision: revisionSchema,
  updatedAt: timestampSchema,
  placed: z.boolean(),
  excerpt: z.string().max(240),
});

export type ContentKind = z.infer<typeof contentKindSchema>;
export type TemplateKind = z.infer<typeof templateKindSchema>;
export type TemplateState = z.infer<typeof templateStateSchema>;
export type TextWritePayload = z.infer<typeof textWritePayloadSchema>;
export type TextStoredPayload = z.infer<typeof textStoredPayloadSchema>;
export type CodePayload = z.infer<typeof codePayloadSchema>;
export type FormulaPayload = z.infer<typeof formulaPayloadSchema>;
export type ImagePayload = z.infer<typeof imagePayloadSchema>;
export type ContentCreate = z.infer<typeof contentCreateSchema>;
export type Content = z.infer<typeof contentSchema>;
export type ContentPatchBody = z.infer<typeof contentPatchBodySchema>;
export type ContentSummary = z.infer<typeof contentSummarySchema>;
