import { Code2, Frame, GitFork, Hand, ImagePlus, MousePointer2, Sigma, StickyNote, Type } from 'lucide-react';
import type { CanvasTool } from './tools.js';

const tools: { id: CanvasTool; label: string; Icon: typeof MousePointer2 }[] = [
  { id: 'select', label: '选择 · V', Icon: MousePointer2 },
  { id: 'hand', label: '漫游 · H', Icon: Hand },
  { id: 'note', label: '便签 · N', Icon: StickyNote },
  { id: 'text', label: '自由文字 · T', Icon: Type },
  { id: 'code', label: '代码 · C', Icon: Code2 },
  { id: 'formula', label: '公式 · L', Icon: Sigma },
  { id: 'mindmap', label: '脑图区 · M', Icon: GitFork },
  { id: 'frame', label: '分组框 · F', Icon: Frame },
];

export function Toolbar({
  tool,
  onTool,
  onImage,
}: {
  tool: CanvasTool;
  onTool: (tool: CanvasTool) => void;
  onImage: () => void;
}) {
  const renderTool = (id: CanvasTool, label: string, Icon: typeof MousePointer2) => (
    <button
      key={id}
      type="button"
      className={tool === id ? 'tool active' : 'tool'}
      aria-label={label}
      title={label}
      aria-pressed={tool === id}
      onClick={() => onTool(id)}
    >
      <Icon size={19} strokeWidth={1.8} aria-hidden />
    </button>
  );

  return (
    <nav className="canvas-toolbar" aria-label="画布工具">
      <div className="tool-group">
        {tools.slice(0, 2).map(({ id, label, Icon }) => renderTool(id, label, Icon))}
      </div>
      <span className="toolbar-divider" aria-hidden />
      <div className="tool-group">
        {tools.slice(2, 6).map(({ id, label, Icon }) => renderTool(id, label, Icon))}
        <button type="button" className="tool" aria-label="放入图片" title="放入图片" onClick={onImage}>
          <ImagePlus size={19} strokeWidth={1.8} aria-hidden />
        </button>
      </div>
      <span className="toolbar-divider" aria-hidden />
      <div className="tool-group">
        {tools.slice(6).map(({ id, label, Icon }) => renderTool(id, label, Icon))}
      </div>
    </nav>
  );
}
