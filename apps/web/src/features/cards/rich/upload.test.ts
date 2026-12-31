import type { Editor } from '@tiptap/core';
import { describe, expect, it, vi } from 'vitest';
import { docHasUploading, placeImages } from './upload.js';

function fakeEditor() {
  const inserts: unknown[] = [];
  const chain = () => {
    const api = {
      focus: () => api,
      insertContent: (content: unknown) => {
        inserts.push(content);
        return api;
      },
      insertContentAt: (_pos: number, content: unknown) => {
        inserts.push(content);
        return api;
      },
      run: () => true,
    };
    return api;
  };
  return {
    inserts,
    editor: {
      isDestroyed: false,
      chain,
      commands: { command: () => false },
    } as unknown as Editor,
  };
}

describe('placeImages', () => {
  it('上传完成时已经换了内容，不再插入图片，也不报错', async () => {
    const { editor, inserts } = fakeEditor();
    const onError = vi.fn();
    let open = true;
    const upload = vi.fn(async () => {
      open = false;
      return '00000000-0000-4000-8000-000000000009';
    });
    const file = new File([Uint8Array.from([1, 2, 3])], '图.png', { type: 'image/png' });
    await placeImages(editor, 'card', [file], undefined, onError, upload, () => open);
    expect(upload).toHaveBeenCalledOnce();
    expect(inserts).toEqual([expect.arrayContaining([expect.objectContaining({ type: 'uploading' })])]);
    expect(onError).not.toHaveBeenCalled();
  });

  it('还没开始上传就换了内容，则不上传', async () => {
    const { editor, inserts } = fakeEditor();
    const onError = vi.fn();
    const upload = vi.fn(async () => '00000000-0000-4000-8000-000000000009');
    const file = new File([Uint8Array.from([1, 2, 3])], '图.png', { type: 'image/png' });
    let checks = 0;
    await placeImages(editor, 'card', [file], undefined, onError, upload, () => {
      checks += 1;
      return checks === 1;
    });
    expect(upload).not.toHaveBeenCalled();
    expect(inserts).toHaveLength(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it('没传 still 时，占位替换失败仍插入当前文稿', async () => {
    const { editor, inserts } = fakeEditor();
    const onError = vi.fn();
    const src = '00000000-0000-4000-8000-000000000009';
    const upload = vi.fn(async () => src);
    const file = new File([Uint8Array.from([1, 2, 3])], '图.png', { type: 'image/png' });
    await placeImages(editor, 'card', [file], undefined, onError, upload);
    expect(inserts).toHaveLength(2);
    expect(inserts[1]).toEqual({ type: 'image', attrs: { src, alt: '图' } });
    expect(onError).toHaveBeenCalledWith('');
  });
});

describe('docHasUploading', () => {
  it('占位还在时不算可保存的正文', () => {
    expect(docHasUploading({ type: 'doc', content: [{ type: 'uploading', attrs: { key: 'a' } }] })).toBe(true);
    expect(docHasUploading({
      type: 'doc',
      content: [{ type: 'image', attrs: { src: '00000000-0000-4000-8000-000000000001' } }],
    })).toBe(false);
    expect(docHasUploading(null)).toBe(false);
  });
});
