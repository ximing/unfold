import { memo } from 'react';
import { NodeResizer } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';
import { ChevronDown, ChevronRight, GitFork, Grip } from 'lucide-react';
import type { CanvasNode } from '../domain/model.js';
import { updateContent } from '../domain/operations.js';
import { useWorkspace, workspace } from '../state/workspace-store.js';
import { InlineText } from './inline-text.js';

export const RegionNode = memo(function RegionNode({ id, data, selected }: NodeProps<CanvasNode>) {
  const { document } = useWorkspace();
  const mindmap = data.layout === 'mindmap';
  const count = document.nodes.filter((n) => n.parentId === id).length;
  return <div className={`region-node ${mindmap ? 'mindmap-region' : 'free-region'} ${data.collapsed ? 'collapsed' : ''}`} data-region-id={id}>
    <NodeResizer isVisible={selected && !mindmap} minWidth={250} minHeight={180} color="#8ba576" onResizeStart={workspace.beginGesture} onResizeEnd={() => workspace.endGesture()} />
    <div className="region-heading region-drag">
      <div className="region-heading-title">{mindmap && <GitFork size={17} />}<InlineText id={id} field="title" value={data.title ?? ''} onCommit={(title) => workspace.commit((doc) => updateContent(doc, id, { title }))} /></div>
      <div className="region-tools"><span>{count} {mindmap ? '个主题' : '份内容'}</span>{mindmap ? <button className="nodrag nopan" aria-label={data.collapsed ? '展开脑图区' : '折叠脑图区'} onClick={() => workspace.commit((doc) => updateContent(doc, id, { collapsed: !data.collapsed }))}>{data.collapsed ? <ChevronRight size={18} /> : <ChevronDown size={18} />}</button> : <Grip size={16} />}</div>
    </div>
    <div className="region-caption">{data.collapsed ? '脑图已收起，点击右上角展开' : mindmap ? '选中主题 · Tab 子主题 · Enter 同级 · 拖到另一主题上调整层级' : '自由摆放 · 拖动标题，整体移动这一组'}</div>
  </div>;
});
