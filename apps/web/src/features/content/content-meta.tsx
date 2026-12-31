import { observer, useService } from '@rabjs/react';
import type { ContentUsage, TemplateKind } from '@unfold/dto';
import { useRef, useState } from 'react';
import { UDateField } from '../../shared/ui/date-field/date-field.js';
import { EXPLAIN_TEMPLATES, explainTemplateDoc, type ExplainTemplateId } from '../cards/explain-template.js';
import { CanvasApi } from '../workspace/api.js';
import { ContentService } from '../workspace/content.service.js';
import { WorkspaceService } from '../workspace/workspace.service.js';
import { duplicateOwned } from './actions.js';
import { requestLocate } from './locate.js';
import { attributeValue, emptyPresentation, presentationWith, TEMPLATE_OPTIONS, templateFields } from './templates.js';

export const ContentMeta = observer(function ContentMeta({ contentId }: { contentId: string }) {
  const workspace = useService(WorkspaceService);
  const contents = useService(ContentService);
  const api = useRef(new CanvasApi()).current;
  const content = contents.view(contentId);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [usage, setUsage] = useState<ContentUsage | null>(null);
  if (!content) return null;
  const current = content;
  const actions = { api, workspace, contents };
  const fields = current.template ? templateFields(current.template) : [];

  function changeTemplate(next: TemplateKind | '') {
    const filled = current.template
      ? templateFields(current.template).some((field) => attributeValue(current, field.key).trim() !== '')
      : false;
    if (filled && !window.confirm('换模板会清掉当前属性。')) return;
    contents.edit(contentId, { presentation: emptyPresentation(next === '' ? null : next) });
    void contents.flush(contentId);
  }

  function applyExplain(id: ExplainTemplateId) {
    if (current.kind !== 'text') return;
    if (current.payload.plain.trim() !== '' && !window.confirm('套用模板会替换当前正文。')) return;
    contents.edit(contentId, { doc: explainTemplateDoc(id) });
    contents.applyExternal(contentId);
    void contents.flush(contentId);
  }

  async function copy() {
    const scope = workspace.captureWrite();
    const stamp = contents.stamp();
    if (!scope) return;
    const result = await duplicateOwned(actions, contentId);
    if (!workspace.liveWrite(scope) || contents.stamp() !== stamp || 'aborted' in result) return;
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setError('');
    setNotice('已做成独立副本。正文分开保存，材料仍引用原来的内容。');
    const sameBoard = workspace.openedId === scope.boardId;
    const anchor = sameBoard
      ? workspace.items.find((item) => item.kind === 'content' && item.contentId === contentId)
      : null;
    const position = anchor && anchor.kind !== 'region'
      ? { x: anchor.position.x + anchor.size.width + 28, y: anchor.position.y }
      : { x: 140, y: 140 };
    await workspace.placeOnBoard(scope.boardId, result.id, position);
  }

  async function loadUsage() {
    const scope = workspace.captureWrite();
    const stamp = contents.stamp();
    if (!scope) return;
    const result = await api.contentUsage(contentId);
    if (!workspace.liveWrite(scope) || contents.stamp() !== stamp) return;
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setUsage(result.data);
  }

  async function remove() {
    const scope = workspace.captureWrite();
    if (!scope) return;
    const ok = await workspace.deleteContent(contentId);
    if (!workspace.liveWrite(scope) || workspace.openedId !== scope.boardId) return;
    if (!ok) setError(workspace.error || '没有删除');
  }

  return (
    <div className="content-meta" onKeyDown={(event) => event.stopPropagation()}>
      <section className="panel-section meta-template-section" aria-labelledby={`meta-template-${contentId}`}>
        <h3 className="panel-section-title" id={`meta-template-${contentId}`}>模板与属性</h3>
        <label className="panel-field">
          模板
          <select
            aria-label="内容模板"
            value={current.template ?? ''}
            onChange={(event) => changeTemplate(event.target.value as TemplateKind | '')}
          >
            {TEMPLATE_OPTIONS.map((option) => (
              <option key={option.label} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        {fields.map((field) => {
          const value = attributeValue(current, field.key);
          if (field.kind === 'date') {
            return (
              <label className="panel-field" key={field.key}>
                {field.label}
                <UDateField
                  ariaLabel={field.label}
                  value={value}
                  onCommit={(next) => {
                    const presentation = presentationWith(current, field.key, next);
                    if (!presentation) return;
                    contents.edit(contentId, { presentation });
                    void contents.flush(contentId);
                  }}
                />
              </label>
            );
          }
          const Input = field.kind === 'area' ? 'textarea' : 'input';
          return (
            <label className="panel-field" key={field.key}>
              {field.label}
              <Input
                aria-label={field.label}
                value={value}
                onChange={(event) => {
                  const presentation = presentationWith(current, field.key, event.target.value);
                  if (!presentation) return;
                  contents.edit(contentId, { presentation });
                }}
                onBlur={() => void contents.flush(contentId)}
              />
            </label>
          );
        })}
        {current.kind === 'text' ? (
          <div className="meta-explain">
            <div className="panel-subheading">
              <h4>正文模板</h4>
              <span>套用前会确认</span>
            </div>
            <div className="meta-actions">
              {EXPLAIN_TEMPLATES.map((template) => (
                <button key={template.id} type="button" className="panel-button secondary" onClick={() => applyExplain(template.id)}>{template.title}</button>
              ))}
            </div>
          </div>
        ) : (
          <p className="panel-empty">模板只补充属性，不限制这种内容的关系和材料。</p>
        )}
      </section>
      <section className="panel-section meta-content-section" aria-labelledby={`meta-content-${contentId}`}>
        <h3 className="panel-section-title" id={`meta-content-${contentId}`}>副本与用途</h3>
        <div className="meta-actions">
          <button type="button" className="panel-button secondary" onClick={() => void copy()}>做成独立副本</button>
          <button type="button" className="panel-button quiet" onClick={() => void loadUsage()}>查看用在哪里</button>
        </div>
        {notice !== '' ? <p className="panel-notice" role="status">{notice}</p> : null}
        {usage ? (
          <div className="conflict-box">
            <h4>确认全局删除</h4>
            <p>全局删除会去掉所有画布上的展示，以及相关关系。材料引用也会一起解除。</p>
            {usage.boards.length === 0 ? <p>还没有放在画布上。</p> : (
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
            <p>关系 {usage.relationIds.length} 条，材料主人 {usage.materialOwners.length} 个。</p>
            <div className="conflict-actions">
              <button type="button" className="panel-button danger" onClick={() => void remove()}>确认全局删除</button>
              <button type="button" className="panel-button secondary" onClick={() => setUsage(null)}>取消</button>
            </div>
          </div>
        ) : null}
      </section>
      {error !== '' ? <p className="rich-error" role="alert">{error}</p> : null}
    </div>
  );
});
