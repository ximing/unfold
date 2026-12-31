import type { CanvasApi } from '../workspace/api.js';

const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_BYTES = 10 * 1024 * 1024;

export function imageFileIssue(file: File): string | null {
  if (file.type !== '' && !ALLOWED.has(file.type)) return '只能放入 JPEG、PNG、WebP 或 GIF';
  if (file.size > MAX_BYTES) return '图片不能超过 10 MB';
  return null;
}

export async function uploadCanvasFile(api: CanvasApi, file: File): Promise<{ id: string } | { error: string }> {
  const issue = imageFileIssue(file);
  if (issue) return { error: issue };
  const result = await api.createAsset(crypto.randomUUID(), file);
  if (!result.ok) return { error: result.message };
  return { id: result.data.asset.id };
}
