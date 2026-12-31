import { memo } from 'react';
import { Handle, NodeResizer, Position } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';
import { ChevronDown, ChevronRight, Grip, Plus } from 'lucide-react';
import type { CanvasNode } from '../domain/model.js';
import { contentOf } from '../domain/model.js';
import { addBranch, layoutMindmaps } from '../domain/mindmap.js';
import { updateContent } from '../domain/operations.js';
import { useWorkspace, workspace } from '../state/workspace-store.js';
import { InlineText } from './inline-text.js';

export const ContentNode = memo(function ContentNode({ id, data, selected }: NodeProps<CanvasNode>) {
  const { document } = useWorkspace();
  const node = document.nodes.find((n) => n.id === id);
  const content = node && contentOf(document, node);
  if (!content) return null;
  const isBranch = data.treeParentId !== undefined;
  const children = document.nodes.filter((n) => n.data.treeParentId === id);
  const view = data.view ?? 'full';
  const references = document.nodes.filter((n) => n.data.contentId === content.id).length;
  const edit = (field: 'title' | 'body', value: string) => workspace.commit((doc) => updateContent(doc, id, { [field]: value }));
  const title = <InlineText id={id} field="title" value={content.title} onCommit={(value) => edit('title', value)} className="content-title" />;
  const body = <InlineText id={id} field="body" value={content.body} onCommit={(value) => edit('body', value)} multiline className="content-body" />;
  const inspect = () => window.document.dispatchEvent(new CustomEvent('unfold:inspect', { detail: id }));
  return <div className={`content-node kind-${content.kind} view-${view} tone-${data.tone ?? 'paper'} ${selected ? 'is-selected' : ''} ${data.treeParentId === null ? 'mind-root' : ''}`} data-content-id={content.id} data-placement-id={id}>
    <NodeResizer isVisible={selected && view !== 'compact'} color="#7c9c62" minWidth={160} minHeight={content.kind === 'text' ? 45 : 150}
      onResizeStart={workspace.beginGesture} onResizeEnd={() => workspace.endGesture(layoutMindmaps)} />
    <Handle type="target" position={Position.Left} id="left" />
    {content.kind === 'text' && view === 'full' ? <><div className="text-grip node-drag"><Grip size={16} /></div><div className={content.title === '小字' ? 'free-text secondary-text' : 'free-text'}>{body}</div></>
      : view === 'compact' ? <div className="topic-content node-drag"><span className="topic-dot" />{title}<span className="compact-kind">{content.kind === 'code' ? '</>' : content.kind === 'image' ? '图' : ''}</span></div>
      : <>
        <div className="content-eyebrow node-drag"><span>{({ note: '笔记', text: '文字', image: '图片', code: '代码' })[content.kind]}{view === 'summary' ? ' · 摘要' : ''}</span><Grip size={15} /></div>
        {title}
        <div className="content-scroll nodrag nowheel">
          {content.kind === 'image' ? <><img className="canvas-image" src={content.src} alt={content.title} draggable={false} />{view === 'full' && body}</> : body}
        </div>
      </>}
    {(content.materialIds.length > 0 || references > 1) && <button className="content-badge nodrag nopan" onClick={inspect} title="查看内容与材料">{content.materialIds.length > 0 ? `${content.materialIds.length} 份材料` : `${references} 处共享内容`}</button>}
    <Handle type="source" position={Position.Right} id="right" />
    {isBranch && children.length > 0 && <button className="branch-fold nodrag nopan" aria-label={data.collapsed ? `展开 ${children.length} 个子主题` : '折叠子主题'} title={data.collapsed ? '展开子主题' : '折叠子主题'}
      onClick={() => workspace.commit((doc) => updateContent(doc, id, { collapsed: !data.collapsed }))}>
      {data.collapsed ? <>{children.length}<ChevronRight size={12} /></> : <ChevronDown size={14} />}
    </button>}
    {isBranch && selected && <button className="branch-add nodrag nopan" aria-label="添加子主题" title="添加子主题 · Tab"
      onClick={() => workspace.commit((doc) => addBranch(doc, id, false))}><Plus size={15} /></button>}
  </div>;
});
