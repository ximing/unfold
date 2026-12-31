import { observer, useService } from '@rabjs/react';
import { GitFork, GitMerge, Group, Trash2, X } from 'lucide-react';
import type { BoardItem, KnowledgeRelation, RelationAppearance } from '@unfold/dto';
import { defaultRelationAppearance } from '@unfold/dto';

import { ContentMeta } from '../content/content-meta.js';
import { ContentService } from '../workspace/content.service.js';
import { WorkspaceService } from '../workspace/workspace.service.js';
import { MaterialPanelSlot, RelationPanelSlot, materialPanelSlot, relationPanelSlot } from './slots.js';

export const SidePanels = observer(function SidePanels({
  itemId,
  relationId,
  onClose,
}: {
  itemId: string | null;
  relationId: string | null;
  onClose: () => void;
}) {
  const workspace = useService(WorkspaceService);
  const relation = relationId ? workspace.snapshot?.relations.find((item) => item.id === relationId) ?? null : null;
  const item = itemId ? workspace.items.find((entry) => entry.id === itemId) ?? null : null;
  if (!relation && (!item || item.kind !== 'content')) return null;
  return (
    <aside className="canvas-panel" aria-label={relation ? '关系详情' : '内容详情'}>
      <header className="panel-header">
        <div>
          <span className="panel-eyebrow">当前画布</span>
          <h2>{relation ? '关系详情' : '内容详情'}</h2>
        </div>
        <button type="button" className="panel-close" aria-label="关闭详情面板" title="关闭" onClick={onClose}>
          <X size={18} strokeWidth={1.8} aria-hidden />
        </button>
      </header>
      <div className="panel-scroll">
        {item && item.kind === 'content' ? <ContentPanel item={item} /> : null}
        {relation ? <RelationPanel relation={relation} /> : null}
      </div>
    </aside>
  );
});

const ContentPanel = observer(function ContentPanel({ item }: { item: Extract<BoardItem, { kind: 'content' }> }) {
  const workspace = useService(WorkspaceService);
  const contents = useService(ContentService);
  const content = contents.view(item.contentId);
  const materials = workspace.snapshot?.materials.filter((link) => link.ownerKind === 'content' && link.ownerId === item.contentId) ?? [];
  const conflict = contents.conflictOf(item.contentId);
  if (!content) return null;
  const Registered = materialPanelSlot();
  return (
    <div className="panel-content">
      <h2 className="panel-document-title">{content.title}</h2>
      <p className="panel-kind">{kindLabel(content.kind)}</p>
      {conflict ? (
        <div className="conflict-box" role="alert">
          <p>这份内容和别处的版本不一致。本地草稿还在。</p>
          <p>服务端标题：{conflict.title}</p>
          <button type="button" onClick={() => void contents.retry(item.contentId)}>用草稿重试</button>
          <button type="button" onClick={() => contents.acceptServer(item.contentId)}>采用服务端</button>
        </div>
      ) : null}
      <label className="panel-field">
        摘要
        <textarea
          aria-label="编辑摘要"
          value={content.summary}
          onChange={(event) => contents.edit(item.contentId, { summary: event.target.value })}
          onBlur={() => void contents.flush(item.contentId)}
        />
      </label>
      <section className="panel-section">
        {Registered ? null : <h3>材料</h3>}
        {Registered ? (
          <MaterialPanelSlot ownerKind="content" ownerId={item.contentId} />
        ) : materials.length === 0 ? (
          <p className="panel-empty">还没有材料。添加和排序从这里接入。</p>
        ) : (
          <ul>
            {materials.map((link) => (
              <li key={link.contentId}>{link.content.title}</li>
            ))}
          </ul>
        )}
      </section>
      <ContentMeta contentId={item.contentId} />
    </div>
  );
});

const RelationPanel = observer(function RelationPanel({ relation }: { relation: KnowledgeRelation }) {
  const workspace = useService(WorkspaceService);
  const Registered = relationPanelSlot();
  if (!workspace.snapshot) return null;
  if (Registered) {
    return <RelationPanelSlot relationId={relation.id} boardId={workspace.snapshot.board.id} />;
  }
  const view = workspace.snapshot.relationViews.find((item) => item.relationId === relation.id);
  const appearance = view?.appearance ?? defaultRelationAppearance;
  const fromItems = endpoints(workspace.items, relation.fromContentId);
  const toItems = endpoints(workspace.items, relation.toContentId);
  const apply = (patch: Partial<{ hidden: boolean; appearance: RelationAppearance | null; fromItemId: string | null; toItemId: string | null }>) => {
    void workspace.setRelationView({
      relationId: relation.id,
      hidden: patch.hidden ?? view?.hidden ?? false,
      appearance: patch.appearance === undefined ? (view?.appearance ?? null) : patch.appearance,
      fromItemId: patch.fromItemId === undefined ? (view?.fromItemId ?? null) : patch.fromItemId,
      toItemId: patch.toItemId === undefined ? (view?.toItemId ?? null) : patch.toItemId,
    });
  };
  return (
    <div className="panel-content">
      <h2 className="panel-document-title">{relation.label}</h2>
      <p className="panel-kind">{relation.description || '这条关系属于账号，换一块画布也能看见。'}</p>
      <button type="button" onClick={() => apply({ hidden: !(view?.hidden ?? false) })}>
        {view?.hidden ? '在这块画布显示' : '在当前画布隐藏'}
      </button>
      <label className="panel-field">
        线型
        <select
          aria-label="关系线型"
          value={appearance.dash}
          onChange={(event) => apply({ appearance: { ...appearance, dash: event.target.value as RelationAppearance['dash'] } })}
        >
          <option value="solid">实线</option>
          <option value="dashed">虚线</option>
          <option value="dotted">点线</option>
        </select>
      </label>
      <label className="panel-field">
        起点
        <select
          aria-label="关系起点"
          value={view?.fromItemId ?? ''}
          onChange={(event) => apply({ fromItemId: event.target.value || null })}
        >
          <option value="">自动</option>
          {fromItems.map((item) => (
            <option key={item.id} value={item.id}>{item.id.slice(0, 8)}</option>
          ))}
        </select>
      </label>
      <label className="panel-field">
        终点
        <select
          aria-label="关系终点"
          value={view?.toItemId ?? ''}
          onChange={(event) => apply({ toItemId: event.target.value || null })}
        >
          <option value="">自动</option>
          {toItems.map((item) => (
            <option key={item.id} value={item.id}>{item.id.slice(0, 8)}</option>
          ))}
        </select>
      </label>
      <button type="button" onClick={() => void workspace.clearRelationView(relation.id)}>恢复默认显示</button>
      <section className="panel-section">
        <h3>关系材料</h3>
        <MaterialList ownerId={relation.id} />
      </section>
    </div>
  );
});

function MaterialList({ ownerId }: { ownerId: string }) {
  const workspace = useService(WorkspaceService);
  const materials = workspace.snapshot?.materials.filter((link) => link.ownerKind === 'relation' && link.ownerId === ownerId) ?? [];
  if (materials.length === 0) return <p className="panel-empty">还没有关系材料。</p>;
  return (
    <ul>
      {materials.map((link) => (
        <li key={link.contentId}>{link.content.title}</li>
      ))}
    </ul>
  );
}

function endpoints(items: readonly BoardItem[], contentId: string): Extract<BoardItem, { kind: 'content' }>[] {
  return items.filter((item): item is Extract<BoardItem, { kind: 'content' }> => item.kind === 'content' && item.contentId === contentId);
}

function kindLabel(kind: string): string {
  if (kind === 'code') return '代码';
  if (kind === 'formula') return '公式';
  if (kind === 'image') return '图片';
  return '文本';
}

export const SelectionBar = observer(function SelectionBar({
  ids,
  onClear,
}: {
  ids: string[];
  onClear: () => void;
}) {
  const workspace = useService(WorkspaceService);
  if (ids.length === 0) return null;
  const picked = ids.flatMap((id) => {
    const item = workspace.items.find((entry) => entry.id === id);
    return item ? [item] : [];
  });
  const contents = picked.filter((item) => item.kind !== 'region' && item.regionId === null);
  const mind = picked.find((item) => item.kind !== 'region' && item.regionId);
  return (
    <div className="selection-actions" role="toolbar" aria-label="选中操作">
      <span className="selection-count"><strong>{ids.length}</strong><span>项已选</span></span>
      {contents.length >= 1 ? (
        <button type="button" onClick={() => void workspace.group(contents.map((item) => item.id), 'free')}>
          <Group size={15} aria-hidden />分组
        </button>
      ) : null}
      {contents.length >= 1 ? (
        <button type="button" onClick={() => void workspace.group(contents.map((item) => item.id), 'mindmap')}>
          <GitFork size={15} aria-hidden />收成脑图
        </button>
      ) : null}
      {mind && mind.kind !== 'region' ? (
        <button type="button" onClick={() => void workspace.detach(mind.id)}>移出</button>
      ) : null}
      {mind && contents[0] && mind.kind !== 'region' && contents[0].id !== mind.id ? (
        <button type="button" onClick={() => void workspace.join(contents[0].id, mind.id)}>
          <GitMerge size={15} aria-hidden />加入脑图
        </button>
      ) : null}
      <span className="selection-divider" aria-hidden />
      <button type="button" className="danger" onClick={() => void workspace.remove(ids)}>
        <Trash2 size={15} aria-hidden />移除展示
      </button>
      <button type="button" className="selection-clear" aria-label="取消选择" title="取消选择" onClick={onClear}>
        <X size={16} aria-hidden />
      </button>
    </div>
  );
});
