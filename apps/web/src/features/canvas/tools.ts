export type CanvasTool = 'select' | 'hand' | 'note' | 'text' | 'code' | 'formula' | 'mindmap' | 'frame';

export function isTypingTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('.tiptap, [contenteditable="true"]'));
}
