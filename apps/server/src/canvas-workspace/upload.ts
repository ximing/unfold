import { CANVAS_IMAGE_MAX_BYTES, assetCreateFieldsSchema, canvasMessages } from '@unfold/dto';
import { imageBytesIssue } from '@unfold/canvas-core';
import type { FastifyRequest } from 'fastify';
import { fail, failIssue, failZod, type CanvasFailure } from './http-error.js';

type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

type FilePart = {
  type: 'file';
  fieldname: string;
  filename: string;
  mimetype: string;
  toBuffer: () => Promise<Buffer>;
  file: { truncated: boolean };
};

const multipartRejectCodes = new Set([
  'FST_PARTS_LIMIT',
  'FST_FILES_LIMIT',
  'FST_FIELDS_LIMIT',
  'FST_PROTO_VIOLATION',
  'FST_INVALID_MULTIPART_CONTENT_TYPE',
  'FST_INVALID_JSON_FIELD_ERROR',
  'FST_MP_PREMATURE_CLOSE',
]);

export async function readCanvasUpload(
  request: FastifyRequest,
): Promise<{ ok: true; id: string; mime: ImageMime; bytes: Buffer } | CanvasFailure> {
  if (!request.isMultipart()) return fail(400, 'invalid_body', canvasMessages.imageType);

  let metaText: string | undefined;
  let bytes: Buffer | null = null;
  let sawFile = false;
  let oversize = false;

  try {
    for await (const part of request.parts({
      limits: { fileSize: CANVAS_IMAGE_MAX_BYTES, files: 1, fields: 8, parts: 12, fieldSize: 1024 },
    })) {
      if (part.type === 'file') {
        if (part.fieldname !== 'file' || sawFile) {
          await discardFile(part);
          continue;
        }
        sawFile = true;
        const read = await bufferFile(part);
        if (read === 'too-large') oversize = true;
        else bytes = read;
        continue;
      }
      if (part.fieldname === 'meta' && metaText === undefined && typeof part.value === 'string') metaText = part.value;
    }
  } catch (error) {
    if (isFileTooLarge(error)) oversize = true;
    else if (isMultipartReject(error)) return fail(400, 'invalid_body', canvasMessages.imageType);
    else throw error;
  }

  if (oversize) return fail(413, 'payload_too_large', canvasMessages.imageTooBig);
  if (metaText === undefined) return fail(400, 'invalid_body', canvasMessages.invalidBody);
  let meta: unknown;
  try {
    meta = JSON.parse(metaText);
  } catch {
    return fail(400, 'invalid_body', canvasMessages.invalidBody);
  }
  const id = assetCreateFieldsSchema.safeParse(meta);
  if (!id.success) return failZod(id.error);
  if (!sawFile || !bytes || bytes.length === 0) return fail(400, 'invalid_body', canvasMessages.imageType);
  const mime = sniff(bytes);
  if (!mime) return fail(400, 'invalid_body', canvasMessages.imageType);
  const issue = imageBytesIssue(mime, bytes);
  if (issue) return failIssue(issue);
  return { ok: true, id: id.data.id, mime, bytes };
}

function sniff(bytes: Buffer): ImageMime | null {
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (starts(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts(bytes, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 4) === 'WEBP') return 'image/webp';
  return null;
}

function starts(bytes: Buffer, prefix: number[]): boolean {
  return prefix.every((value, index) => bytes[index] === value);
}

async function bufferFile(part: FilePart): Promise<Buffer | 'too-large'> {
  try {
    const bytes = await part.toBuffer();
    if (part.file.truncated || bytes.length > CANVAS_IMAGE_MAX_BYTES) return 'too-large';
    return bytes;
  } catch (error) {
    if (isFileTooLarge(error)) return 'too-large';
    throw error;
  }
}

async function discardFile(part: FilePart): Promise<void> {
  try {
    await part.toBuffer();
  } catch (error) {
    if (isFileTooLarge(error)) return;
    throw error;
  }
}

function isFileTooLarge(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error ? error.code : undefined;
  const status = 'statusCode' in error ? error.statusCode : undefined;
  return code === 'FST_REQ_FILE_TOO_LARGE' || status === 413;
}

function isMultipartReject(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' && multipartRejectCodes.has(error.code);
}
