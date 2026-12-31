import { observer, useService } from '@rabjs/react';
import { NodeResizer, type NodeProps } from '@xyflow/react';
import { ChevronDown, ChevronRight, Ungroup } from 'lucide-react';
import { useState } from 'react';
import { WorkspaceService } from '../workspace/workspace.service.js';
import type { CanvasNode } from './flow.js';

export const RegionNode = observer(function RegionNode({ data, selected }: NodeProps<CanvasNode>) {
  const workspace = useService(WorkspaceService);
  const item = workspace.items.find((entry) => entry.id === data.itemId);
  if (!item || item.kind !== 'region') return null;
  const members = workspace.items.filter((entry) => entry.regionId === item.id).length;
  return (
    <div className={item.layout === 'mindmap' ? 'region-node' : 'region-node free-region'}>
      {item.layout === 'free' ? (
        <NodeResizer
          isVisible={selected}
          minWidth={160}
          minHeight={120}
          onResizeEnd={(_event, size) => {
            const gestureId = crypto.randomUUID();
            workspace.stageMove(gestureId, {
              id: item.id,
              position: { x: size.x, y: size.y },
              size: { width: size.width, height: size.height },
            });
            void workspace.commitGesture(gestureId);
          }}
        />
      ) : null}
      <div className="region-heading region-drag">
        <RegionTitle id={item.id} title={item.title} />
        <div className="region-tools">
          <span className="region-kind">{item.layout === 'mindmap' ? '脑图' : '分组'}</span>
          <span className="region-count">{members} 项</span>
          <button
            type="button"
            className="region-action nodrag nopan"
            aria-label={item.collapsed ? '展开区域' : '折叠区域'}
            title={item.collapsed ? '展开区域' : '折叠区域'}
            onClick={() => void workspace.collapse(item.id, !item.collapsed)}
          >
            {item.collapsed ? <ChevronRight size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
          </button>
          <button
            type="button"
            className="region-action nodrag nopan"
            aria-label="解散区域"
            title="解散区域"
            onClick={() => void workspace.dissolve(item.id)}
          >
            <Ungroup size={15} aria-hidden />
          </button>
        </div>
      </div>
      {item.collapsed ? <p className="region-caption">已折叠，里面的内容先藏起来。</p> : null}
    </div>
  );
});

function RegionTitle({ id, title }: { id: string; title: string }) {
  const workspace = useService(WorkspaceService);
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) {
    return (
      <button
        type="button"
        className="region-title nodrag nopan"
        aria-label="编辑区域标题"
        title="双击重命名区域"
        onDoubleClick={() => setDraft(title)}
      >
        {title}
      </button>
    );
  }
  return (
    <input
      className="inline-editor nodrag nopan nowheel"
      aria-label="编辑区域标题"
      value={draft}
      autoFocus
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft.trim() && draft !== title) void workspace.renameRegion(id, draft.trim());
        setDraft(null);
      }}
      onKeyDown={(event) => event.stopPropagation()}
    />
  );
}
