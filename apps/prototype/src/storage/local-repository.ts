import type { CanvasDocument } from '../domain/model.js';
import { parseDocument } from './document.js';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('unfold-canvas-prototype', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('documents');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('无法打开本地存储'));
    request.onblocked = () => reject(new Error('本地存储被其他窗口占用'));
  });
}
export async function readDocument(): Promise<CanvasDocument | null> {
  const db = await openDatabase();
  try {
    const value: unknown = await new Promise((resolve, reject) => {
      const request = db.transaction('documents').objectStore('documents').get('current');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return value ? parseDocument(value) : null;
  } finally { db.close(); }
}
export async function writeDocument(document: CanvasDocument): Promise<void> {
  const normalized = parseDocument(document);
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('documents', 'readwrite');
      tx.objectStore('documents').put(normalized, 'current');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('写入失败'));
      tx.onabort = () => reject(tx.error ?? new Error('写入中断'));
    });
  } finally { db.close(); }
}
