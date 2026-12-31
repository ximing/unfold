import { useState } from 'react';
import { useReactFlow } from '@xyflow/react';
import { ArrowUpRight, Link, Plus, X } from 'lucide-react';
import type { CanvasNode, DisplayMode } from '../domain/model.js';
import { contentOf } from '../domain/model.js';
import { addMaterial, attachMaterial, canAttach, detachMaterial, editRecord, placeMaterial, setDisplay } from '../domain/content.js';
import { useWorkspace, workspace } from '../state/workspace-store.js';
import { InlineText } from './inline-text.js';
import { Dialog } from './dialog.js';

const views: { mode: DisplayMode; label: string }[] = [{ mode: 'compact', label: '主题' }, { mode: 'summary', label: '摘要' }, { mode: 'full', label: '正文' }];
export function DisplaySwitch({ node }: { node: CanvasNode }) {
  return <div className="display-switch" role="group" aria-label="展示方式">{views.map(({ mode, label }) => <button key={mode} aria-pressed={(node.data.view ?? 'full') === mode} onClick={() => workspace.commit((doc) => setDisplay(doc, node.id, mode))}>{label}</button>)}</div>;
}
export function ContentPanel({ nodeId, onClose }: { nodeId: string; onClose: () => void }) {
  const { document } = useWorkspace();
  const flow = useReactFlow();
  const [linking, setLinking] = useState(false);
  const node = document.nodes.find((n) => n.id === nodeId);
  const content = node && contentOf(document, node);
  if (!node || !content) return null;
  const materials = content.materialIds.flatMap((id) => document.contents.find((c) => c.id === id) ?? []);
  const owners = document.contents.filter((c) => c.materialIds.includes(content.id));
  const candidates = document.contents.filter((c) => canAttach(document, content.id, c.id) && document.nodes.some((n) => n.data.contentId === c.id));
  const showMaterial = (id: string) => {
    workspace.commit((doc) => placeMaterial(doc, node.id, id));
    const next = workspace.getSnapshot().document;
    const target = next.nodes.find((n) => n.data.contentId === id && !n.hidden);
    if (target) window.setTimeout(() => { void flow.fitView({ nodes: [{ id: node.id }, { id: target.id }], padding: .45, maxZoom: 1 }); }, 60);
  };
  return <aside className="content-panel" aria-label="内容与材料">
    <header><div><span className="panel-kicker">CONTENT & MATERIALS</span><h2>内容与材料</h2></div><button className="icon-button" aria-label="关闭内容与材料" onClick={onClose}><X size={19} /></button></header>
    <div className="panel-scroll nowheel">
      <section className={`record-editor record-${content.kind}`}>
        <InlineText id={`panel:${content.id}`} field="title" value={content.title} className="panel-title" onCommit={(title) => workspace.commit((doc) => editRecord(doc, content.id, { title }))} />
        {content.kind === 'image' && <img src={content.src} alt={content.title} />}
        <InlineText id={`panel:${content.id}`} field="body" value={content.body} multiline className="panel-body" placeholder="双击，补充这份内容" onCommit={(body) => workspace.commit((doc) => editRecord(doc, content.id, { body }))} />
        <p className="panel-meta">双击编辑 · 所有引用同步更新</p>
        <DisplaySwitch node={node} />
      </section>
      {owners.length > 0 && <p className="reference-context"><Link size={13} />也是 {owners.map((c) => `「${c.title}」`).join('、')} 的材料</p>}
      <section className="materials-section"><div className="section-title"><h3>补充材料 <span>{materials.length}</span></h3><span>需要时，放到旁边</span></div>
        {!materials.length && <p className="material-empty">把解释、实现或参考材料留在这里，按需摊开。</p>}
        {materials.map((material) => {
          const visible = document.nodes.some((n) => n.data.contentId === material.id && !n.hidden);
          return <article className={`material-card record-${material.kind}`} key={material.id} data-material-id={material.id}>
            <div className="material-label"><span>{material.kind === 'code' ? '代码' : material.kind === 'image' ? '图片' : '笔记'}</span><button aria-label={`解除关联 ${material.title}`} title="解除关联，保留内容" onClick={() => workspace.commit((doc) => detachMaterial(doc, content.id, material.id))}><X size={13} /></button></div>
            <InlineText id={`material:${material.id}`} field="title" value={material.title} className="material-title" onCommit={(title) => workspace.commit((doc) => editRecord(doc, material.id, { title }))} />
            {material.kind === 'image' && <img src={material.src} alt={material.title} />}
            <InlineText id={`material:${material.id}`} field="body" value={material.body} multiline className="material-body" onCommit={(body) => workspace.commit((doc) => editRecord(doc, material.id, { body }))} />
            <button className="place-material" onClick={() => showMaterial(material.id)}><ArrowUpRight size={15} />{visible ? '定位到画布' : '放到旁边'}</button>
          </article>;
        })}
        <div className="add-material-actions"><button onClick={() => workspace.commit((doc) => addMaterial(doc, content.id, 'note'))}><Plus size={14} />笔记</button><button onClick={() => workspace.commit((doc) => addMaterial(doc, content.id, 'code'))}><Plus size={14} />代码</button><button onClick={() => setLinking(true)}><Link size={14} />关联已有内容</button></div>
      </section>
    </div>
    {linking && <Dialog title="关联画布上的内容" onClose={() => setLinking(false)}><p>关联后保持同一份内容，原来的位置不变。</p><div className="choice-list">{candidates.map((candidate) => <button key={candidate.id} onClick={() => { workspace.commit((doc) => attachMaterial(doc, content.id, candidate.id)); setLinking(false); }}>{candidate.title || '未命名内容'}</button>)}{!candidates.length && <p>目前没有可以关联的内容。</p>}</div></Dialog>}
  </aside>;
}
