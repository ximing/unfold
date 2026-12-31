import { describe, expect, it } from 'vitest';
import { dynamicProgrammingExample } from './dp-example.js';
import { readImport } from './import-file.js';

describe('readImport', () => {
  it('正式备份可以通过，带账号的原型文件在本地被拒绝', () => {
    const backup = readImport(JSON.stringify(dynamicProgrammingExample()));
    expect(backup.ok).toBe(true);
    if (backup.ok) expect(backup.source).toBe('backup');

    const rejected = readImport(JSON.stringify({
      version: 2,
      userId: 'someone',
      title: '画布',
      contents: [],
      nodes: [],
      edges: [],
    }));
    expect(rejected).toEqual({ ok: false, message: '文件里的账号不会被采用' });
  });

  it('原型 v2 形状可以交给服务端，坏 JSON 不会继续', () => {
    const prototype = readImport(JSON.stringify({
      version: 2,
      title: '草稿',
      contents: [],
      nodes: [],
      edges: [],
    }));
    expect(prototype.ok).toBe(true);
    if (prototype.ok) expect(prototype.source).toBe('prototype-v2');
    expect(readImport('{').ok).toBe(false);
    expect(readImport('{"version":1}').ok).toBe(false);
  });

  it('超过大小的文件停在本地', () => {
    expect(readImport('{"version":2}', 4)).toEqual({ ok: false, message: '文件超过大小限制' });
  });
});
