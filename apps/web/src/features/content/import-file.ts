import { CANVAS_BACKUP_MAX_BYTES, canvasBackupSchema } from '@unfold/dto';

export type ImportDocument =
  | { ok: true; source: 'backup'; document: ReturnType<typeof canvasBackupSchema.parse> }
  | { ok: true; source: 'prototype-v2'; document: Record<string, unknown> }
  | { ok: false; message: string };

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** 读导入文件。不合格的文件停在本地，不会发给服务端。 */
export function readImport(text: string, maxBytes = CANVAS_BACKUP_MAX_BYTES): ImportDocument {
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    return { ok: false, message: '文件超过大小限制' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { ok: false, message: '这份文件不是 JSON' };
  }
  const backup = canvasBackupSchema.safeParse(parsed);
  if (backup.success) return { ok: true, source: 'backup', document: backup.data };
  const body = record(parsed);
  if (!body) return { ok: false, message: '认不出这份画布文件' };
  if ('userId' in body) return { ok: false, message: '文件里的账号不会被采用' };
  if (
    body.version === 2 &&
    typeof body.title === 'string' &&
    Array.isArray(body.contents) &&
    Array.isArray(body.nodes) &&
    Array.isArray(body.edges)
  ) {
    return { ok: true, source: 'prototype-v2', document: body };
  }
  return { ok: false, message: '认不出这份画布文件' };
}
