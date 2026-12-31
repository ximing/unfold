import { randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.js';

export class AssetFileBusy extends Error {
  constructor() {
    super('asset file exists');
  }
}

const assetIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function canvasAssetPath(id: string): string {
  if (!assetIdPattern.test(id)) throw new Error('invalid asset id');
  const root = path.resolve(loadConfig().assetDir, 'canvas');
  const full = path.join(root, id);
  if (path.dirname(full) !== root) throw new Error('invalid asset id');
  return full;
}

export async function writeCanvasAsset(id: string, bytes: Buffer): Promise<void> {
  const finalPath = canvasAssetPath(id);
  await mkdir(path.dirname(finalPath), { recursive: true });
  const temporary = `${finalPath}.${randomUUID()}.tmp`;
  await writeFile(temporary, bytes, { flag: 'wx' });
  try {
    await link(temporary, finalPath);
  } catch (error) {
    await rm(temporary, { force: true });
    if (isCode(error, 'EEXIST')) throw new AssetFileBusy();
    throw error;
  }
  await rm(temporary, { force: true });
}

export async function readCanvasAsset(id: string): Promise<Buffer> {
  return readFile(canvasAssetPath(id));
}

export async function removeCanvasAssets(ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    try {
      await unlink(canvasAssetPath(id));
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
}

export function readInspiration(): Promise<Buffer> {
  return readFile(fileURLToPath(new URL('./inspiration.svg', import.meta.url)));
}

function isMissing(error: unknown): boolean {
  return isCode(error, 'ENOENT');
}

function isCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}
