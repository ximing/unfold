import { describe, expect, it } from 'vitest';
import { canvasMessages } from '@unfold/dto';
import type { IdKind } from './index.js';
import { adaptPrototypeV2, backupFileIssue, remapBackup, validateBackup } from './index.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-11-24T00:00:00.000Z';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function allocateFrom(start: number) {
  let next = start;
  const seen = new Map<string, string>();
  return (kind: IdKind, oldId: string) => {
    const key = `${kind}:${oldId}`;
    const hit = seen.get(key);
    if (hit) return hit;
    const value = id(next);
    next += 1;
    seen.set(key, value);
    return value;
  };
}

describe('prototype adapter and backup', () => {
  it('turns a v2 note into RichDoc and maps the bundled inspiration asset', () => {
    const adapted = adaptPrototypeV2(
      {
        version: 2,
        title: '原型',
        viewport: { x: 1, y: 2, zoom: 1 },
        contents: [
          { id: 'note', kind: 'note', title: '想法', body: '第一行\n第二行', materialIds: [] },
          { id: 'pic', kind: 'image', title: '图', body: '', src: '/inspiration.svg', materialIds: [] },
        ],
        nodes: [
          { id: 'a', type: 'content', position: { x: 10, y: 20 }, data: { contentId: 'note', view: 'summary' } },
          { id: 'b', type: 'content', position: { x: 40, y: 50 }, style: { width: 120, height: 80 }, data: { contentId: 'pic', tone: 'yellow' } },
        ],
        edges: [],
      },
      allocateFrom(20),
      at,
    );
    expect(adapted.ok).toBe(true);
    if (!adapted.ok) return;
    expect(adapted.backup).not.toHaveProperty('viewport');
    expect(adapted.backup).not.toHaveProperty('userId');
    const note = adapted.backup.contents.find((content) => content.title === '想法');
    expect(note?.kind).toBe('text');
    if (note?.kind === 'text') expect(note.payload.plain).toBe('第一行\n第二行');
    expect(adapted.backup.assets).toEqual([{ source: 'builtin', id: expect.any(String), builtinKey: 'inspiration', mime: 'image/svg+xml', byteSize: 0 }]);
    expect(adapted.backup.items.find((item) => item.kind === 'content' && item.display === 'summary')).toBeTruthy();
  });

  it('rejects a self relation and an external image without returning a partial backup', () => {
    const self = adaptPrototypeV2(
      {
        version: 2,
        title: '原型',
        contents: [{ id: 'note', kind: 'text', title: '想法', body: '正文', materialIds: [] }],
        nodes: [
          { id: 'a', type: 'content', position: { x: 0, y: 0 }, data: { contentId: 'note' } },
          { id: 'b', type: 'content', position: { x: 200, y: 0 }, data: { contentId: 'note' } },
        ],
        edges: [{ id: 'e', source: 'a', target: 'b', label: '同', data: { kind: 'relation' } }],
      },
      allocateFrom(40),
      at,
    );
    expect(self.ok).toBe(false);
    if (!self.ok) {
      expect(self).not.toHaveProperty('backup');
      expect(self.issues.map((issue) => issue.message)).toContain(canvasMessages.prototypeSelf);
    }
    const remote = adaptPrototypeV2(
      {
        version: 2,
        title: '原型',
        contents: [{ id: 'pic', kind: 'image', title: '图', body: '', src: 'https://example.com/a.png', materialIds: [] }],
        nodes: [],
        edges: [],
      },
      allocateFrom(60),
      at,
    );
    expect(remote.ok).toBe(false);
    if (!remote.ok) expect(remote.issues[0]?.message).toBe(canvasMessages.imageUrl);
  });

  it('checks bytes, remaps ids, and keeps relation materials out of the content graph', () => {
    expect(backupFileIssue(40 * 1024 * 1024 + 1)?.message).toBe(canvasMessages.backupTooBig);
    const broken = validateBackup({
      format: 'unfold-canvas',
      version: 1,
      exportedAt: at,
      contents: [],
      materials: [],
      boards: [],
      items: [],
      relations: [],
      relationViews: [],
      assets: [{ source: 'embedded', id: id(8), mime: 'image/png', byteSize: 1, dataBase64: 'AA==' }],
    });
    expect(broken.ok).toBe(false);
    if (!broken.ok) expect(broken.issues.map((issue) => issue.message)).toContain(canvasMessages.imageType);
    const content = (n: number, title: string) => ({
      id: id(n),
      title,
      summary: '',
      kind: 'text' as const,
      payload: { doc: { type: 'doc' as const, content: [] }, plain: '' },
      template: null,
      attributes: {},
      revision: 1,
      createdAt: at,
      updatedAt: at,
    });
    const backup = validateBackup({
      format: 'unfold-canvas',
      version: 1,
      exportedAt: at,
      contents: [content(1, '甲'), content(2, '乙')],
      materials: [{ ownerKind: 'relation', ownerId: id(5), contentId: id(1), order: 0 }],
      boards: [{ id: id(3), title: '画布', revision: 1, appearance: { background: 'warm' }, createdAt: at, updatedAt: at }],
      items: [],
      relations: [{ id: id(5), fromContentId: id(1), toContentId: id(2), label: '', description: '', revision: 1, createdAt: at, updatedAt: at }],
      relationViews: [],
      assets: [],
    });
    expect(backup.ok).toBe(true);
    if (!backup.ok) return;
    const mapped = remapBackup(backup.backup, allocateFrom(70));
    expect(mapped.contents.map((entry) => entry.id)).not.toContain(id(1));
    expect(mapped.relations[0]?.fromContentId).toBe(mapped.contents[0]?.id);
    expect(mapped.materials[0]?.ownerId).toBe(mapped.relations[0]?.id);
    expect(validateBackup(mapped).ok).toBe(true);
    const embedded = adaptPrototypeV2(
      {
        version: 2,
        title: '图',
        contents: [{ id: 'pic', kind: 'image', title: '图', body: '说明', src: `data:image/png;base64,${png}`, materialIds: [] }],
        nodes: [{ id: 'n', type: 'content', position: { x: 0, y: 0 }, data: { contentId: 'pic' } }],
        edges: [],
      },
      allocateFrom(90),
      at,
    );
    expect(embedded.ok).toBe(true);
    if (!embedded.ok) return;
    expect(embedded.backup.assets[0]).toMatchObject({ source: 'embedded', mime: 'image/png' });
  });
});
