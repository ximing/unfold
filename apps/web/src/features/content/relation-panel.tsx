import { observer, useService } from '@rabjs/react';
import type { BoardItem, RelationAppearance } from '@unfold/dto';
import { defaultRelationAppearance } from '@unfold/dto';
import { useState } from 'react';
import type { RelationPanelSlotProps } from '../canvas/slots.js';
import { ContentService } from '../workspace/content.service.js';
import { WorkspaceService } from '../workspace/workspace.service.js';
import { MaterialPanel } from './material-panel.js';

export const RelationPanel = observer(function RelationPanel({ relationId, boardId }: RelationPanelSlotProps) {
  const workspace = useService(WorkspaceService);
  const contents = useService(ContentService);
  const relation = workspace.snapshot?.relations.find((item) => item.id === relationId) ?? null;
  const draft = workspace.relationTick >= 0 ? workspace.relationText(relationId) : null;
  const [confirming, setConfirming] = useState(false);

  if (!relation || !workspace.snapshot || workspace.snapshot.board.id !== boardId) return null;
  const current = relation;
  const label = draft?.label ?? current.label;
  const description = draft?.description ?? current.description;
  const error = draft?.error ?? '';
  const view = workspace.snapshot.relationViews.find((item) => item.relationId === current.id);
  const appearance = view?.appearance ?? defaultRelationAppearance;
  const fromItems = endpoints(workspace.items, current.fromContentId);
  const toItems = endpoints(workspace.items, current.toContentId);
  const fromTitle = contents.view(current.fromContentId)?.title ?? '未命名内容';
  const toTitle = contents.view(current.toContentId)?.title ?? '未命名内容';

  const apply = (patch: Partial<{ hidden: boolean; appearance: RelationAppearance | null; fromItemId: string | null; toItemId: string | null }>) => {
    void workspace.setRelationView({
      relationId: current.id,
      hidden: patch.hidden ?? view?.hidden ?? false,
      appearance: patch.appearance === undefined ? (view?.appearance ?? null) : patch.appearance,
      fromItemId: patch.fromItemId === undefined ? (view?.fromItemId ?? null) : patch.fromItemId,
      toItemId: patch.toItemId === undefined ? (view?.toItemId ?? null) : patch.toItemId,
    });
  };

  return (
    <div className="relation-work" onKeyDown={(event) => event.stopPropagation()}>
      <header className="relation-header">
        <span className="panel-eyebrow">知识关系</span>
        <h2>{current.label}</h2>
        <p className="panel-kind">从 {fromTitle} 指向 {toTitle}</p>
        <p className="panel-empty">方向在创建时确定。隐藏只影响当前画布，删除会从所有画布去掉这条关系。</p>
        {fromItems.length > 1 || toItems.length > 1 ? (
          <p className="panel-note">这份内容在这块画布上有多处展示，可以选择连到哪一处。</p>
        ) : null}
      </header>
      <section className="panel-section relation-text-section" aria-labelledby={`relation-text-${current.id}`}>
        <h3 className="panel-section-title" id={`relation-text-${current.id}`}>标签与说明</h3>
        <label className="panel-field">
          标签
          <input
            aria-label="关系标签"
            value={label}
            onChange={(event) => workspace.editRelationText(current.id, { label: event.target.value })}
            onBlur={() => void workspace.flushRelation(current.id)}
          />
        </label>
        <label className="panel-field">
          说明
          <textarea
            aria-label="关系说明"
            placeholder="补充这条关系的含义"
            value={description}
            onChange={(event) => workspace.editRelationText(current.id, { description: event.target.value })}
            onBlur={() => void workspace.flushRelation(current.id)}
          />
        </label>
        {draft?.failed ? (
          <button type="button" className="panel-button primary" onClick={() => void workspace.flushRelation(current.id)}>重试保存</button>
        ) : null}
      </section>
      <section className="panel-section relation-view-section" aria-labelledby={`relation-view-${current.id}`}>
        <h3 className="panel-section-title" id={`relation-view-${current.id}`}>当前画布显示</h3>
        <button type="button" className="panel-button secondary" onClick={() => apply({ hidden: !(view?.hidden ?? false) })}>
          {view?.hidden ? '在这块画布显示' : '在当前画布隐藏'}
        </button>
        <div className="relation-view-grid">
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
                <option key={item.id} value={item.id}>{endpointLabel(contents, item)}</option>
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
                <option key={item.id} value={item.id}>{endpointLabel(contents, item)}</option>
              ))}
            </select>
          </label>
        </div>
        <button type="button" className="panel-button quiet" onClick={() => void workspace.clearRelationView(current.id)}>恢复默认显示</button>
      </section>
      <section className="panel-section relation-material-section">
        <MaterialPanel ownerKind="relation" ownerId={current.id} />
      </section>
      <section className="panel-section panel-danger-zone" aria-labelledby={`relation-danger-${current.id}`}>
        <h3 className="panel-section-title" id={`relation-danger-${current.id}`}>危险操作</h3>
        {confirming ? (
          <div className="conflict-box">
            <h4>确认全局删除</h4>
            <p>全局删除后，每块画布上的这条关系都会去掉。当前画布上的隐藏不会删掉关系本身。</p>
            <div className="conflict-actions">
              <button type="button" className="panel-button danger" onClick={() => void workspace.deleteRelation(current.id)}>确认全局删除</button>
              <button type="button" className="panel-button secondary" onClick={() => setConfirming(false)}>取消</button>
            </div>
          </div>
        ) : (
          <button type="button" className="panel-button danger-quiet" onClick={() => setConfirming(true)}>全局删除关系</button>
        )}
      </section>
      {error !== '' ? <p className="rich-error" role="alert">{error}</p> : null}
    </div>
  );
});

function endpoints(items: readonly BoardItem[], contentId: string): Extract<BoardItem, { kind: 'content' }>[] {
  return items.filter((item): item is Extract<BoardItem, { kind: 'content' }> => item.kind === 'content' && item.contentId === contentId);
}

function endpointLabel(contents: ContentService, item: Extract<BoardItem, { kind: 'content' }>): string {
  const title = contents.view(item.contentId)?.title ?? '未命名';
  return `${title} · ${item.id.slice(0, 4)}`;
}
