import { CANVAS_IMAGE_MAX_BYTES, canvasMessages } from '@unfold/dto';
import { decodeBase64 } from './json.js';
import type { CoreIssue } from './types.js';

export function imageBytesIssue(mime: string, bytes: Uint8Array): CoreIssue | null {
  if (bytes.byteLength > CANVAS_IMAGE_MAX_BYTES) {
    return { code: 'payload_too_large', message: canvasMessages.imageTooBig };
  }
  if (!magicMatches(mime, bytes)) return { code: 'invalid', message: canvasMessages.imageType };
  return null;
}

export function parseDataImage(src: string): { mime: string; bytes: Uint8Array } | CoreIssue {
  const matched = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]*={0,2})$/.exec(src);
  if (!matched) return { code: 'invalid', message: canvasMessages.imageUrl };
  const mime = matched[1] ?? '';
  const bytes = decodeBase64(matched[2] ?? '');
  if (!bytes) return { code: 'invalid', message: canvasMessages.imageType };
  return { mime, bytes };
}

function magicMatches(mime: string, bytes: Uint8Array): boolean {
  if (mime === 'image/png') return starts(bytes, [0x89, 0x50, 0x4e, 0x47]);
  if (mime === 'image/jpeg') return starts(bytes, [0xff, 0xd8, 0xff]);
  if (mime === 'image/gif') return starts(bytes, [0x47, 0x49, 0x46, 0x38]);
  if (mime === 'image/webp') return ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP';
  return false;
}

function starts(bytes: Uint8Array, prefix: number[]): boolean {
  return prefix.every((value, index) => bytes[index] === value);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let text = '';
  for (let index = 0; index < length; index += 1) text += String.fromCharCode(bytes[offset + index] ?? 0);
  return text;
}
