export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return Object.fromEntries(entries.map(([key, item]) => [key, sortValue(item)]));
  }
  return value;
}

export function encodeCursor(sort: string, id: string): string {
  return bytesToBase64Url(textBytes(canonicalJson({ id, sort, v: 1 })));
}

export function decodeCursor(cursor: string): { sort: string; id: string } | null {
  const bytes = base64UrlToBytes(cursor);
  if (!bytes) return null;
  const text = bytesToText(bytes);
  if (!text.startsWith('{') || !text.endsWith('}')) return null;
  const record = JSON.parse(text) as { v?: unknown; sort?: unknown; id?: unknown };
  if (record.v !== 1 || typeof record.sort !== 'string' || typeof record.id !== 'string') return null;
  return { sort: record.sort, id: record.id };
}

export function paginate<T>(
  items: readonly T[],
  limit: number,
  cursor: string | null,
  key: (item: T) => { sort: string; id: string },
): { items: T[]; nextCursor: string | null } | null {
  const sorted = [...items].sort((left, right) => compareDesc(key(left), key(right)));
  let start = 0;
  if (cursor) {
    const decoded = decodeCursor(cursor);
    if (!decoded) return null;
    start = sorted.findIndex((item) => compareDesc(key(item), decoded) > 0);
    if (start < 0) start = sorted.length;
  }
  const page = sorted.slice(start, start + limit);
  const last = page.at(-1);
  const nextCursor = page.length === limit && start + limit < sorted.length && last ? encodeCursor(key(last).sort, key(last).id) : null;
  return { items: page, nextCursor };
}

function compareDesc(left: { sort: string; id: string }, right: { sort: string; id: string }): number {
  if (left.sort !== right.sort) return left.sort < right.sort ? 1 : -1;
  if (left.id !== right.id) return left.id < right.id ? 1 : -1;
  return 0;
}

function textBytes(value: string): Uint8Array {
  const bytes = new Uint8Array(utf8Length(value));
  let offset = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x7f) bytes[offset++] = code;
    else if (code <= 0x7ff) {
      bytes[offset++] = 0xc0 | (code >> 6);
      bytes[offset++] = 0x80 | (code & 0x3f);
    } else if (code <= 0xffff) {
      bytes[offset++] = 0xe0 | (code >> 12);
      bytes[offset++] = 0x80 | ((code >> 6) & 0x3f);
      bytes[offset++] = 0x80 | (code & 0x3f);
    } else {
      bytes[offset++] = 0xf0 | (code >> 18);
      bytes[offset++] = 0x80 | ((code >> 12) & 0x3f);
      bytes[offset++] = 0x80 | ((code >> 6) & 0x3f);
      bytes[offset++] = 0x80 | (code & 0x3f);
    }
  }
  return bytes;
}

function utf8Length(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return bytes;
}

function bytesToText(bytes: Uint8Array): string {
  let text = '';
  for (let index = 0; index < bytes.length; ) {
    const byte = bytes[index] ?? 0;
    if (byte < 0x80) {
      text += String.fromCodePoint(byte);
      index += 1;
    } else if (byte < 0xe0) {
      text += String.fromCodePoint(((byte & 0x1f) << 6) | ((bytes[index + 1] ?? 0) & 0x3f));
      index += 2;
    } else if (byte < 0xf0) {
      text += String.fromCodePoint((((byte & 0x0f) << 12) | ((bytes[index + 1] ?? 0) & 0x3f) << 6) | ((bytes[index + 2] ?? 0) & 0x3f));
      index += 3;
    } else {
      text += String.fromCodePoint(
        ((byte & 0x07) << 18) | (((bytes[index + 1] ?? 0) & 0x3f) << 12) | (((bytes[index + 2] ?? 0) & 0x3f) << 6) | ((bytes[index + 3] ?? 0) & 0x3f),
      );
      index += 4;
    }
  }
  return text;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function encodeBase64(bytes: Uint8Array): string {
  let text = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index] ?? 0;
    const b = bytes[index + 1] ?? 0;
    const c = bytes[index + 2] ?? 0;
    text += ALPHABET[a >> 2];
    text += ALPHABET[((a & 3) << 4) | (b >> 4)];
    text += index + 1 < bytes.length ? ALPHABET[((b & 15) << 2) | (c >> 6)] : '=';
    text += index + 2 < bytes.length ? ALPHABET[c & 63] : '=';
  }
  return text;
}

export function decodeBase64(input: string): Uint8Array | null {
  if (input.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(input)) return null;
  const pad = input.endsWith('==') ? 2 : input.endsWith('=') ? 1 : 0;
  const length = (input.length / 4) * 3 - pad;
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (let index = 0; index < input.length; index += 4) {
    const a = ALPHABET.indexOf(input[index] ?? '');
    const b = ALPHABET.indexOf(input[index + 1] ?? '');
    const c = input[index + 2] === '=' ? 0 : ALPHABET.indexOf(input[index + 2] ?? '');
    const d = input[index + 3] === '=' ? 0 : ALPHABET.indexOf(input[index + 3] ?? '');
    if (a < 0 || b < 0 || c < 0 || d < 0) return null;
    const chunk = (a << 18) | (b << 12) | (c << 6) | d;
    if (offset < length) bytes[offset++] = (chunk >> 16) & 0xff;
    if (offset < length) bytes[offset++] = (chunk >> 8) & 0xff;
    if (offset < length) bytes[offset++] = chunk & 0xff;
  }
  return bytes;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let text = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index] ?? 0;
    const b = bytes[index + 1] ?? 0;
    const c = bytes[index + 2] ?? 0;
    text += ALPHABET[a >> 2];
    text += ALPHABET[((a & 3) << 4) | (b >> 4)];
    if (index + 1 < bytes.length) text += ALPHABET[((b & 15) << 2) | (c >> 6)];
    if (index + 2 < bytes.length) text += ALPHABET[c & 63];
  }
  return text.replaceAll('+', '-').replaceAll('/', '_');
}

function base64UrlToBytes(value: string): Uint8Array | null {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/');
  const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4));
  return decodeBase64(padded + pad);
}
