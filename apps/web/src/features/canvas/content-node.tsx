import { observer, useService } from '@rabjs/react';
import { Handle, NodeResizer, Position, useStore, useStoreApi, type NodeProps } from '@xyflow/react';
import { Code2, FileText, Image as ImageIcon, Minus, Plus, Sigma, StickyNote, Type } from 'lucide-react';
import { useState } from 'react';
import type { ContentItem, DisplayMode, TextStyle } from '@unfold/dto';
import { ContentService } from '../workspace/content.service.js';
import { WorkspaceService } from '../workspace/workspace.service.js';
import type { CanvasNode } from './flow.js';
import { ContentPreview } from './preview.js';
import { ContentEditorSlot, contentEditorSlot } from './slots.js';

const displays: { id: DisplayMode; label: string }[] = [
  { id: 'compact', label: '主题' },
  { id: 'summary', label: '摘要' },
  { id: 'full', label: '正文' },
];

const styles: { id: TextStyle; label: string }[] = [
  { id: 'card', label: '卡片' },
  { id: 'sticky', label: '便签' },
  { id: 'free_text', label: '文字' },
];

export const ContentNode = observer(function ContentNode({ data, selected }: NodeProps<CanvasNode>) {
  const workspace = useService(WorkspaceService);
  const contents = useService(ContentService);
  const selectedNodeCount = useStore((state) => {
    let count = 0;
    for (const node of state.nodeLookup.values()) {
      if (node.selected) count += 1;
    }
    return count;
  });
  const item = workspace.items.find((entry) => entry.id === data.itemId);
  if (!item || item.kind !== 'content') return null;
  const content = contents.view(item.contentId);
  if (!content) return null;
  const region = item.regionId ? workspace.items.find((entry) => entry.id === item.regionId) : null;
  const inMindmap = region?.kind === 'region' && region.layout === 'mindmap';
  const Editor = contentEditorSlot();
  const active = selected && selectedNodeCount === 1 && item.display === 'full';
  const KindIcon = iconOf(content.kind, item.style);

  return (
    <article className={nodeClass(item, content.kind, selected)}>
      {!inMindmap ? (
        <NodeResizer
          isVisible={selected}
          minWidth={80}
          minHeight={40}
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
      <Handle type="target" position={Position.Left} id="in" aria-label="连入" />
      <div className="content-eyebrow">
        <span className="content-kind"><KindIcon size={13} strokeWidth={1.9} aria-hidden />{labelOf(content.kind, item.style)}</span>
        {selected ? (
          <span className="node-modes">
            <span className="node-mode-group" role="group" aria-label="展示模式">
              {displays.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  className="nodrag nopan"
                  aria-label={`展示为${mode.label}`}
                  aria-pressed={item.display === mode.id}
                  onClick={() => void workspace.present(item.id, mode.id, item.style)}
                >
                  {mode.label}
                </button>
              ))}
            </span>
            {content.kind === 'text' ? (
              <span className="node-mode-group node-style-group" role="group" aria-label="文字外观">
                {styles.map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    className="nodrag nopan"
                    aria-label={`使用${mode.label}外观`}
                    aria-pressed={item.style === mode.id}
                    onClick={() => void workspace.present(item.id, item.display, mode.id)}
                  >
                    {mode.label}
                  </button>
                ))}
              </span>
            ) : null}
          </span>
        ) : null}
      </div>
      <TitleField itemId={item.id} contentId={content.id} title={content.title} />
      {active && Editor ? (
        <ContentEditorSlot contentId={content.id} active />
      ) : (
        <>
          <ContentPreview content={content} display={item.display} />
          {active ? <BasicFields contentId={content.id} /> : null}
        </>
      )}
      {inMindmap ? (
        <button
          type="button"
          className="branch-fold nodrag nopan"
          aria-label={item.collapsed ? '展开分支' : '折叠分支'}
          title={item.collapsed ? '展开分支' : '折叠分支'}
          onClick={() => void workspace.collapse(item.id, !item.collapsed)}
        >
          {item.collapsed ? <Plus size={13} aria-hidden /> : <Minus size={13} aria-hidden />}
        </button>
      ) : null}
      <Handle type="source" position={Position.Right} id="out" aria-label="连出" />
    </article>
  );
});

function TitleField({ itemId, contentId, title }: { itemId: string; contentId: string; title: string }) {
  const contents = useService(ContentService);
  const store = useStoreApi();
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? title;
  return (
    <div className="topic-content node-drag">
      {draft === null ? (
        <h3
          className="content-title nopan"
          title="双击重命名"
          onClick={(event) => {
            event.stopPropagation();
            store.getState().addSelectedNodes([itemId]);
          }}
          onDoubleClick={() => setDraft(title)}
        >
          {title}
        </h3>
      ) : (
        <input
          className="inline-editor content-title nodrag nopan nowheel"
          aria-label="编辑标题"
          value={value}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (draft !== title) contents.edit(contentId, { title: draft });
            void contents.flush(contentId);
            setDraft(null);
          }}
          onKeyDown={(event) => event.stopPropagation()}
        />
      )}
      <span className="sr-only">{itemId}</span>
    </div>
  );
}

const BasicFields = observer(function BasicFields({ contentId }: { contentId: string }) {
  const contents = useService(ContentService);
  const content = contents.view(contentId);
  if (!content) return null;
  if (content.kind === 'code') {
    return (
      <textarea
        className="inline-editor nodrag nopan nowheel"
        aria-label="编辑代码"
        value={content.payload.source}
        onChange={(event) => contents.edit(contentId, { code: event.target.value })}
        onBlur={() => void contents.flush(contentId)}
        onKeyDown={(event) => event.stopPropagation()}
      />
    );
  }
  if (content.kind === 'formula') {
    return (
      <textarea
        className="inline-editor nodrag nopan nowheel"
        aria-label="编辑公式"
        value={content.payload.latex}
        onChange={(event) => contents.edit(contentId, { formula: event.target.value })}
        onBlur={() => void contents.flush(contentId)}
        onKeyDown={(event) => event.stopPropagation()}
      />
    );
  }
  if (content.kind === 'image') {
    return (
      <input
        className="inline-editor nodrag nopan nowheel"
        aria-label="编辑图片说明"
        value={content.payload.caption}
        onChange={(event) => contents.edit(contentId, { caption: event.target.value })}
        onBlur={() => void contents.flush(contentId)}
        onKeyDown={(event) => event.stopPropagation()}
      />
    );
  }
  return <p className="content-hint">双击标题可改名。正文编辑器接入后在这里打开。</p>;
});

function nodeClass(item: ContentItem, kind: string, selected: boolean): string {
  const names = ['content-node', 'node-drag', `kind-${kind}`, `view-${item.display}`];
  if (item.style === 'sticky') names.push('tone-yellow');
  if (item.style === 'free_text') names.push('style-free-text');
  if (item.display === 'compact') names.push('kind-topic');
  if (selected) names.push('is-selected');
  return names.join(' ');
}

function labelOf(kind: string, style: TextStyle | null): string {
  if (kind === 'code') return '代码';
  if (kind === 'formula') return '公式';
  if (kind === 'image') return '图片';
  if (style === 'free_text') return '文字';
  if (style === 'sticky') return '便签';
  return '文本';
}

function iconOf(kind: string, style: TextStyle | null): typeof FileText {
  if (kind === 'code') return Code2;
  if (kind === 'formula') return Sigma;
  if (kind === 'image') return ImageIcon;
  if (style === 'free_text') return Type;
  if (style === 'sticky') return StickyNote;
  return FileText;
}
