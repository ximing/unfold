import { Code2, Frame, GitFork, Hand, ImagePlus, MousePointer2, StickyNote, Type } from 'lucide-react';
export type Tool = 'select' | 'hand' | 'note' | 'text' | 'code' | 'mindmap' | 'frame';
const tools = [
  { id: 'select', label: '选择 · V', Icon: MousePointer2 },
  { id: 'hand', label: '漫游 · H', Icon: Hand },
  { id: 'note', label: '笔记 · N', Icon: StickyNote },
  { id: 'text', label: '自由文字 · T', Icon: Type },
  { id: 'code', label: '代码 · C', Icon: Code2 },
  { id: 'mindmap', label: '脑图区 · M', Icon: GitFork },
  { id: 'frame', label: '分组框 · F', Icon: Frame },
] as const;
export function Toolbar({ tool, onTool, onImage }: { tool: Tool; onTool: (tool: Tool) => void; onImage: () => void }) {
  return <nav className="canvas-toolbar" aria-label="画布工具">{tools.map(({ id, label, Icon }, index) => <div className={index === 2 || index === 5 ? 'tool-cell separated' : 'tool-cell'} key={id}>
    <button aria-label={label} title={label} aria-pressed={tool === id} className={tool === id ? 'tool active' : 'tool'} onClick={() => onTool(id)}><Icon size={21} /></button>
  </div>)}<div className="tool-cell separated"><button className="tool" aria-label="放入图片 · I" title="放入图片 · I" onClick={onImage}><ImagePlus size={21} /></button></div></nav>;
}
