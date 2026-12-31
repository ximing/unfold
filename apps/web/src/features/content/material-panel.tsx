import { observer, useService } from '@rabjs/react';
import type { ContentSummary, ContentUsage, MaterialOwnerKind } from '@unfold/dto';
import { ArrowDown, ArrowUp, Code2, Image as ImageIcon, MapPin, Plus, Search, Sigma, Unlink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { MaterialPanelSlotProps } from '../canvas/slots.js';
import { CanvasApi } from '../workspace/api.js';
import { ContentService } from '../workspace/content.service.js';
import { WorkspaceService } from '../workspace/workspace.service.js';
import { addMaterial, linkMaterial, materialIds, reorderMaterial, unlinkMaterial } from './actions.js';
import { requestLocate } from './locate.js';
import { CodeSurface, FormulaSurface, ImageSurface } from './media-surface.js';
import { TextSurface } from './text-surface.js';

export const MaterialPanel = observer(function MaterialPanel({ ownerKind, ownerId }: MaterialPanelSlotProps) {
  const workspace = useService(WorkspaceService);
  const contents = useService(ContentService);
  const api = useRef(new CanvasApi()).current;
  const actions = { api, workspace, contents };
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<ContentSummary[]>([]);
  const [usage, setUsage] = useState<ContentUsage | null>(null);
  const searchTicket = useRef(0);
  const ids = materialIds(workspace, ownerKind, ownerId);
  const pending = workspace.pendingMaterial(ownerKind, ownerId);
  const links = (workspace.snapshot?.materials ?? [])
    .filter((link) => link.ownerKind === ownerKind && link.ownerId === ownerId)
    .sort((left, right) => left.order - right.order);

  async function run(task: Promise<string | null>) {
    setError((await task) ?? '');
  }

  function beside(): { x: number; y: number } {
    const items = workspace.items;
    const contentAnchor = ownerKind === 'content'
      ? items.find((item) => item.kind === 'content' && item.contentId === ownerId)
      : null;
    const relation = ownerKind === 'relation' ? workspace.snapshot?.relations.find((item) => item.id === ownerId) : null;
    const relationAnchor = relation
      ? items.find((item) => item.kind === 'content' && item.contentId === relation.fromContentId)
      : null;
    const anchor = contentAnchor ?? relationAnchor;
    if (anchor && anchor.kind !== 'region') return { x: anchor.position.x + anchor.size.width + 28, y: anchor.position.y };
    return { x: 140, y: 140 };
  }

  return (
    <div className="material-panel">
      <div className="material-panel-heading">
        <h3>{ownerKind === 'relation' ? '关系材料' : '材料'}</h3>
        <span>{links.length} 项</span>
      </div>
      {links.length === 0 && !(pending?.phase === 'link' && !links.some((link) => link.contentId === pending.contentId)) ? <p className="panel-empty">还没有材料，可以新建或关联已有内容。</p> : null}
      {pending ? (
        <p className="rich-error" role="status">
          {pending.phase === 'link'
            ? '材料已经创建，关联还没写上。再点添加会重试这一份，不会另建一份。'
            : '材料还没创建成功。再点添加会用同一次继续。'}
          {pending.error ? ` ${pending.error}` : ''}
        </p>
      ) : null}
      <ul className="material-list">
        {links.map((link) => (
          <li className="material-item" key={link.contentId}>
            <div className="material-row">
              <div className="material-heading">
                <strong>{contents.view(link.contentId)?.title || link.content.title}</strong>
                <span className="content-badge">{kindLabel(link.content.kind)}</span>
              </div>
              <div className="material-actions">
                <div className="material-order-actions" aria-label="材料排序">
                  <button type="button" className="panel-button quiet compact" aria-label="材料上移" onClick={() => void run(reorderMaterial(actions, ownerKind, ownerId, link.contentId, -1))}>
                    <ArrowUp size={13} aria-hidden />上移
                  </button>
                  <button type="button" className="panel-button quiet compact" aria-label="材料下移" onClick={() => void run(reorderMaterial(actions, ownerKind, ownerId, link.contentId, 1))}>
                    <ArrowDown size={13} aria-hidden />下移
                  </button>
                </div>
                <button
                  type="button"
                  className="panel-button quiet compact"
                  onClick={() => {
                    void (async () => {
                      const scope = workspace.captureWrite();
                      const stamp = contents.stamp();
                      if (!scope) return;
                      const result = await api.contentUsage(link.contentId);
                      if (!workspace.liveWrite(scope) || contents.stamp() !== stamp) return;
                      if (!result.ok) {
                        setError(result.message);
                        return;
                      }
                      setUsage(result.data);
                      const here = result.data.boards.find((board) => board.id === workspace.openedId);
                      const target = here?.itemIds[0] ? here : result.data.boards.find((board) => board.itemIds[0]);
                      const itemId = target?.itemIds[0];
                      if (itemId && target) requestLocate({ itemId, boardId: target.id });
                    })();
                  }}
                >
                  <MapPin size={13} aria-hidden />定位
                </button>
                <button type="button" className="panel-button secondary compact" onClick={() => void workspace.placeExisting(link.contentId, beside())}>放到旁边</button>
                <button type="button" className="panel-button danger-quiet compact" onClick={() => void run(unlinkMaterial(actions, ownerKind, ownerId, link.contentId))}>
                  <Unlink size={13} aria-hidden />解除
                </button>
              </div>
            </div>
            <MaterialBody contentId={link.contentId} />
          </li>
        ))}
        {pending?.phase === 'link' && !links.some((link) => link.contentId === pending.contentId) ? (
          <li className="material-item is-pending" key={pending.contentId}>
            <div className="material-row">
              <div className="material-heading">
                <strong>{contents.view(pending.contentId)?.title || '未关联的材料'}</strong>
                <span className="content-badge">尚未关联</span>
              </div>
              <div className="material-actions">
                <button type="button" className="panel-button primary compact" onClick={() => void run(addMaterial(actions, ownerKind, ownerId, pending.kind))}>重试关联</button>
              </div>
            </div>
            <MaterialBody contentId={pending.contentId} />
          </li>
        ) : null}
      </ul>
      {usage ? <UsageList usage={usage} /> : null}
      <section className="material-add-section" aria-labelledby={`material-add-${ownerId}`}>
        <div className="panel-subheading">
          <h4 id={`material-add-${ownerId}`}>添加材料</h4>
          <span>新建并关联</span>
        </div>
        <div className="material-add">
          <button type="button" className="panel-button secondary" onClick={() => void run(addMaterial(actions, ownerKind, ownerId, 'text'))}>
            <Plus size={14} aria-hidden />文本材料
          </button>
          <button type="button" className="panel-button secondary" onClick={() => void run(addMaterial(actions, ownerKind, ownerId, 'code'))}>
            <Code2 size={14} aria-hidden />代码材料
          </button>
          <button type="button" className="panel-button secondary" onClick={() => void run(addMaterial(actions, ownerKind, ownerId, 'formula'))}>
            <Sigma size={14} aria-hidden />公式材料
          </button>
          <label className="panel-button secondary material-upload">
            <ImageIcon size={14} aria-hidden />图片材料
            <input
              aria-label="添加图片材料"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void run(addMaterial(actions, ownerKind, ownerId, 'image', file));
                event.target.value = '';
              }}
            />
          </label>
        </div>
      </section>
      <section className="material-link-section" aria-labelledby={`material-link-${ownerId}`}>
        <div className="panel-subheading">
          <h4 id={`material-link-${ownerId}`}>关联已有内容</h4>
          <span>不会复制正文</span>
        </div>
        <form
          className="material-link"
          onSubmit={(event) => {
            event.preventDefault();
            void (async () => {
              const ticket = searchTicket.current + 1;
              searchTicket.current = ticket;
              const scope = workspace.captureWrite();
              const stamp = contents.stamp();
              const text = query.trim();
              if (!scope) return;
              const result = await api.listContents(text ? { q: text } : {});
              if (ticket !== searchTicket.current || !workspace.liveWrite(scope) || contents.stamp() !== stamp) return;
              if (!result.ok) {
                setError(result.message);
                return;
              }
              setFound(result.data.items.filter((item) => item.id !== ownerId && !ids.includes(item.id)));
            })();
          }}
        >
          <div className="material-link-search">
            <Search size={15} aria-hidden />
            <input aria-label="搜索要关联的内容" placeholder="搜索内容标题或正文" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => event.stopPropagation()} />
          </div>
          <button type="submit" className="panel-button primary">关联</button>
        </form>
        <ul className="material-search-results">
          {found.map((item) => (
            <li key={item.id}>
              <button type="button" className="material-search-result" onClick={() => void run(linkMaterial(actions, ownerKind, ownerId, item.id))}>
                <span className="content-badge">{kindLabel(item.kind)}</span>
                <span>
                  <strong>{item.title}</strong>
                  {item.summary ? <small>{item.summary}</small> : null}
                </span>
                <span className="material-result-action">关联</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {error !== '' ? <p className="rich-error" role="alert">{error}</p> : null}
    </div>
  );
});

const MaterialBody = observer(function MaterialBody({ contentId }: { contentId: string }) {
  const contents = useService(ContentService);
  const content = contents.view(contentId);
  useEffect(() => {
    if (!content) void contents.refresh(contentId);
  }, [content, contentId, contents]);
  if (!content) return <p className="panel-empty">正在读取材料</p>;
  return (
    <div className="material-body">
      {content.kind === 'text' ? <TextSurface contentId={contentId} /> : null}
      {content.kind === 'code' ? <CodeSurface contentId={contentId} /> : null}
      {content.kind === 'formula' ? <FormulaSurface contentId={contentId} /> : null}
      {content.kind === 'image' ? <ImageSurface contentId={contentId} /> : null}
    </div>
  );
});

function UsageList({ usage }: { usage: ContentUsage }) {
  return (
    <section className="usage-panel">
      <h4>用在哪些画布</h4>
      {usage.boards.length === 0 ? <p className="panel-empty">这块内容还没有放在画布上。</p> : (
        <ul className="usage-list">
          {usage.boards.map((board) => (
            <li key={board.id}>
              <button type="button" className="usage-link" onClick={() => requestLocate({ itemId: board.itemIds[0], boardId: board.id })}>
                <span>{board.title}</span><span>{board.itemIds.length} 处</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function kindLabel(kind: string): string {
  if (kind === 'code') return '代码';
  if (kind === 'formula') return '公式';
  if (kind === 'image') return '图片';
  return '文本';
}

export type { MaterialOwnerKind };
