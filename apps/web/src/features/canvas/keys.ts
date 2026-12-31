import { isTypingTarget, type CanvasTool } from './tools.js';

export type CanvasAction =
  | { type: 'tool'; tool: CanvasTool }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'delete' }
  | { type: 'child' }
  | { type: 'sibling' }
  | { type: 'escape' }
  | { type: 'collapse' };

type KeyEvent = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  target: EventTarget | null;
};

const tools: Record<string, CanvasTool> = {
  v: 'select',
  h: 'hand',
  n: 'note',
  t: 'text',
  c: 'code',
  l: 'formula',
  m: 'mindmap',
  f: 'frame',
};

/** 编辑器里的按键留给正文。画布快捷键只在焦点不在输入框时生效。 */
export function canvasShortcut(event: KeyEvent): CanvasAction | null {
  if (isTypingTarget(event.target)) return null;
  const key = event.key.toLowerCase();
  const command = event.metaKey || event.ctrlKey;
  if (command && key === 'z') return { type: event.shiftKey ? 'redo' : 'undo' };
  if (command || event.altKey) return null;
  if (key === 'escape') return { type: 'escape' };
  if (key === 'backspace' || key === 'delete') return { type: 'delete' };
  if (key === 'tab') return { type: 'child' };
  if (key === 'enter') return { type: 'sibling' };
  if (key === ' ') return { type: 'collapse' };
  const tool = tools[key];
  if (!tool || event.shiftKey) return null;
  return { type: 'tool', tool };
}
