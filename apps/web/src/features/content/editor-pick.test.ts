import type { Editor } from '@tiptap/core';
import type { EditorView } from '@tiptap/pm/view';
import { describe, expect, it } from 'vitest';
import { pickLiveEditor } from './editor-pick.js';

function editor(view: EditorView, destroyed = false): Editor {
  return { isDestroyed: destroyed, view } as Editor;
}

describe('pickLiveEditor', () => {
  it('选用接到这次粘贴的视图，而不是另一份还活着的实例', () => {
    const visible = {} as EditorView;
    const detached = {} as EditorView;
    const onScreen = editor(visible);
    const other = editor(detached);
    expect(pickLiveEditor(onScreen, other, visible)).toBe(onScreen);
    expect(pickLiveEditor(other, onScreen, visible)).toBe(onScreen);
  });

  it('没有对上视图时，跳过已销毁的实例', () => {
    const view = {} as EditorView;
    const gone = editor(view, true);
    const live = editor({} as EditorView);
    expect(pickLiveEditor(gone, live, null)).toBe(live);
    expect(pickLiveEditor(gone, null, view)).toBeNull();
  });
});
