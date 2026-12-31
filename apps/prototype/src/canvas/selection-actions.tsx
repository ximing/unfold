import { useState } from 'react';
import { ChevronDown, Copy, GitFork, Layers, Plus, Trash2, Ungroup } from 'lucide-react';
import { useWorkspace, workspace } from '../state/workspace-store.js';
import { addBranch } from '../domain/mindmap.js';
import { contentOf } from '../domain/model.js';
import { joinMindmap, leaveMindmap } from '../domain/membership.js';
import { detachFromGroup, dissolveRegion, duplicateNode, groupNodes, updateContent } from '../domain/operations.js';
import { requestEdit } from './inline-text.js';
import { DisplaySwitch } from './content-panel.js';
import { Dialog } from './dialog.js';

export function SelectionActions({ onDelete, onInspect }: { onDelete: () => void; onInspect: (id: string) => void }) {
  const { document } = useWorkspace();
  const [joining, setJoining] = useState(false);
  const nodes = document.nodes.filter((n) => n.selected && !n.hidden);
  const node = nodes.length === 1 ? nodes[0] : undefined;
  if (!nodes.length) return null;
  const free = nodes.every((n) => !n.parentId && n.type !== 'region');
  const branch = node?.data.treeParentId !== undefined;
  const parents = document.nodes.filter((n) => n.data.treeParentId !== undefined);
  return <div className="selection-actions" aria-label="选中内容操作">
    <span className="selection-count">{nodes.length > 1 ? `${nodes.length} 项` : node?.type === 'region' ? '局部区域' : branch ? '脑图中的内容' : '内容'}</span>
    {node?.type === 'region' && <button onClick={() => requestEdit(node.id, 'title')}>编辑</button>}
    {node?.type === 'content' && <><DisplaySwitch node={node} /><button onClick={() => onInspect(node.id)}>内容与材料</button></>}
    {branch && node && <>
      <button onClick={() => workspace.commit((doc) => addBranch(doc, node.id, false))}><Plus size={15} />子主题</button>
      <button disabled={node.data.treeParentId === null} onClick={() => workspace.commit((doc) => addBranch(doc, node.id, true))}>同级</button>
      <button onClick={() => workspace.commit((doc) => updateContent(doc, node.id, { collapsed: !node.data.collapsed }))}><ChevronDown size={15} />{node.data.collapsed ? '展开' : '折叠'}</button>
      <button title={node.data.treeParentId === null ? '中心移出时解散脑图区，保留所有内容' : '子主题提升到原父级，保留内容与关系'} onClick={() => workspace.commit((doc) => leaveMindmap(doc, node.id))}>移出脑图</button>
    </>}
    {free && <><button onClick={() => workspace.commit((doc) => groupNodes(doc, nodes.map((n) => n.id), 'free'))}><Layers size={15} />分组</button><button onClick={() => workspace.commit((doc) => groupNodes(doc, nodes.map((n) => n.id), 'mindmap'))}><GitFork size={15} />组织成脑图</button></>}
    {node?.type === 'content' && !branch && parents.length > 0 && <button onClick={() => setJoining(true)}>加入脑图</button>}
    {node?.type === 'region' && <button onClick={() => workspace.commit((doc) => dissolveRegion(doc, node.id))}><Ungroup size={15} />解散，保留内容</button>}
    {node?.parentId && !branch && <button onClick={() => workspace.commit((doc) => detachFromGroup(doc, node.id))}>移出分组</button>}
    {node?.type === 'content' && <button aria-label="创建独立副本" title="独立副本：正文独立，材料仍共享" onClick={() => workspace.commit((doc) => duplicateNode(doc, node.id))}><Copy size={15} /></button>}
    <button className="danger" title={branch ? '移除分支及子主题的展示，可撤销' : '移除选中展示，可撤销'} aria-label="删除选中内容" onClick={onDelete}><Trash2 size={15} /></button>
    {joining && node && <Dialog title="选择脑图父主题" onClose={() => setJoining(false)}><p>保留正文和展示方式，只改变这份内容的组织位置。</p><div className="choice-list">{parents.map((parent) => <button key={parent.id} onClick={() => { workspace.commit((doc) => joinMindmap(doc, node.id, parent.id)); setJoining(false); }}><span>{contentOf(document, parent)?.title || '未命名主题'}</span><small>{document.nodes.find((n) => n.id === parent.parentId)?.data.title}</small></button>)}</div></Dialog>}
  </div>;
}
