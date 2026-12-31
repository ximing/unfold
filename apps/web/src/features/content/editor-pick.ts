import type { Editor } from '@tiptap/core';
import type { EditorView } from '@tiptap/pm/view';

/** 粘贴打到的是视图上的编辑器。ref 可能还指着上一次创建、没有挂到页面上的实例。 */
export function pickLiveEditor(primary: Editor | null, secondary: Editor | null, view: EditorView | null): Editor | null {
  const candidates = [primary, secondary];
  if (view) {
    for (const candidate of candidates) {
      if (candidate && !candidate.isDestroyed && candidate.view === view) return candidate;
    }
  }
  for (const candidate of candidates) {
    if (candidate && !candidate.isDestroyed) return candidate;
  }
  return null;
}
