import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Background, BackgroundVariant, ConnectionMode, MarkerType, MiniMap, Position, ReactFlow, SelectionMode, useReactFlow, useViewport } from '@xyflow/react';
import type { Connection } from '@xyflow/react';
import { Check, Download, Expand, HelpCircle, Minus, MoreHorizontal, Plus, Redo2, Undo2, Upload, X } from 'lucide-react';
import type { CanvasEdge, CanvasNode } from '../domain/model.js';
import { newId, size } from '../domain/model.js';
import { branchEdges } from '../domain/mindmap.js';
import { emptyDocument, seedDocument } from '../domain/seed.js';
import { learningDocument } from '../domain/learning-seed.js';
import { ContentPanel } from './content-panel.js';
import { parseDocument, serializeDocument } from '../storage/document.js';
import { useWorkspace, workspace } from '../state/workspace-store.js';
import { ContentNode } from './content-node.js';
import { RegionNode } from './region-node.js';
import { Toolbar } from './toolbar.js';
import type { Tool } from './toolbar.js';
import { SelectionActions } from './selection-actions.js';
import { useCanvasActions } from './use-canvas-actions.js';
import { InlineText } from './inline-text.js';
import { Dialog } from './dialog.js';
import './content.css';

const nodeTypes = { content: ContentNode, region: RegionNode };
const saveLabels = { loading: '正在读取', pending: '等待保存', saving: '正在保存', saved: '已保存到本机', failed: '保存失败 · 点击重试' };

export function WorkspaceView() {
  const snapshot = useWorkspace();
  const { document, status, error, notice } = snapshot;
  const flow = useReactFlow<CanvasNode, CanvasEdge>();
  const { zoom } = useViewport();
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [help, setHelp] = useState(false);
  const [hint, setHint] = useState(true);
  const [mapVisible, setMapVisible] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);
  const [edgeEdit, setEdgeEdit] = useState<{ id: string; label: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [canvasSize, setCanvasSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight - (window.innerWidth <= 780 ? 64 : 74) }));
  const imageInput = useRef<HTMLInputElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const chooseImage = useCallback(() => imageInput.current?.click(), []);
  const actions = useCanvasActions(flow, tool, setTool, chooseImage);
  const initialized = useRef(false);
  useEffect(() => { initialized.current = false; void workspace.load(); }, [workspace]);
  useEffect(() => {
    const inspect = (event: Event) => { const id = (event as CustomEvent<string>).detail; workspace.select(id); setInspectedId(id); };
    window.document.addEventListener('unfold:inspect', inspect);
    return () => window.document.removeEventListener('unfold:inspect', inspect);
  }, []);
  useEffect(() => {
    const resize = () => setCanvasSize({ width: window.innerWidth, height: window.innerHeight - (window.innerWidth <= 780 ? 64 : 74) });
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  useEffect(() => {
    if (!ready || initialized.current || status === 'loading') return;
    initialized.current = true;
    if (document.viewport) void flow.setViewport(document.viewport);
    else void flow.fitView({ padding: .14, maxZoom: .95 });
  }, [ready, status, document.viewport, flow]);
  useEffect(() => {
    const flush = () => { void workspace.flush(); };
    const visibility = () => { if (window.document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush); window.document.addEventListener('visibilitychange', visibility);
    return () => { window.removeEventListener('pagehide', flush); window.document.removeEventListener('visibilitychange', visibility); };
  }, []);
  const visibleIds = useMemo(() => new Set(document.nodes.filter((n) => !n.hidden).map((n) => n.id)), [document.nodes]);
  // Fixed-size content has known geometry. Initial rendering need not wait for DOM measurement.
  const nodes = useMemo(() => document.nodes.map((node) => {
    const { width, height } = size(node);
    return { ...node, width, height, handles: node.type === 'region' ? [] : [
      { id: 'left', type: 'target' as const, position: Position.Left, x: -5, y: height / 2 - 5, width: 10, height: 10 },
      { id: 'right', type: 'source' as const, position: Position.Right, x: width - 5, y: height / 2 - 5, width: 10, height: 10 },
    ] };
  }), [document.nodes]);
  const edges = useMemo(() => [
    ...branchEdges(document.nodes),
    ...document.edges.map((edge) => ({ ...edge, hidden: !visibleIds.has(edge.source) || !visibleIds.has(edge.target), type: 'default', className: 'relation-edge', markerEnd: { type: MarkerType.ArrowClosed, color: '#a99569' }, style: { stroke: '#a99569', strokeWidth: 1.5, strokeDasharray: '5 5' }, labelStyle: { fill: '#7f775e', fontSize: 13 }, labelBgStyle: { fill: '#faf9f1' }, labelBgPadding: [8, 5] as [number, number], labelBgBorderRadius: 6 })),
  ], [document.edges, document.nodes, visibleIds]);
  const connect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target || connection.source === connection.target) return;
    workspace.commit((doc) => ({ ...doc, edges: [...doc.edges, { ...connection, id: newId(), label: '', data: { kind: 'relation' } }] }));
  }, []);
  const replace = (empty: boolean, learning = false) => {
    if (!window.confirm(empty ? '新建空白画布？当前内容建议先导出。此操作可撤销。' : learning ? '打开动态规划示例？当前画布可通过撤销恢复，也可以先导出。' : '恢复示例画布？此操作可撤销。')) return;
    workspace.replace(empty ? emptyDocument() : learning ? learningDocument() : seedDocument());
    setInspectedId(null);
    window.setTimeout(() => { void flow.fitView({ padding: .14, maxZoom: .95 }); }, 80);
  };
  const exportFile = () => {
    const blob = new Blob([serializeDocument(document)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), a = window.document.createElement('a');
    a.href = url; a.download = `${document.title.replace(/[\\/:*?"<>|]/g, '-')}.unfold.json`; a.click(); URL.revokeObjectURL(url);
    workspace.notify('已导出画布，包含图片和脑图层级。');
  };
  const importFile = async (file: File) => {
    try {
      if (file.size > 40 * 1024 * 1024) throw new Error('备份文件不能超过 40 MB');
      const next = parseDocument(JSON.parse(await file.text()));
      workspace.replace(next);
      setInspectedId(null);
      window.setTimeout(() => { if (next.viewport) void flow.setViewport(next.viewport); else void flow.fitView({ padding: .15 }); }, 80);
      workspace.notify('已导入画布。可以撤销，返回导入前的内容。');
    } catch (failure) { workspace.notify(`导入失败，当前画布保留：${failure instanceof Error ? failure.message : '文件无效'}`); }
  };
  const panelOpen = !!inspectedId && document.nodes.some((n) => n.id === inspectedId);
  return <div className={`prototype-app${panelOpen ? ' has-content-panel' : ''}`}>
    <header className="app-header">
      <div className="header-left"><div className="brand"><span className="brand-symbol" /><strong>unfold</strong><span className="lab-label">LAB</span></div><span className="header-divider" /><InlineText id="document" field="title" value={document.title} className="document-title" onCommit={(title) => workspace.commit((doc) => ({ ...doc, title: title.trim() || '未命名画布' }))} /><span className="prototype-badge">原型实验室</span></div>
      <div className="header-right"><button className="example-button" onClick={() => replace(false, true)}>体验动态规划示例</button><button className={`save-status status-${status}`} onClick={() => void workspace.flush()} aria-label={saveLabels[status]}><Check size={13} />{saveLabels[status]}</button><div className="history-controls"><button title="撤销 · ⌘ Z" aria-label="撤销" disabled={!snapshot.canUndo} onClick={workspace.undo}><Undo2 size={18} /></button><button title="重做 · ⌘ ⇧ Z" aria-label="重做" disabled={!snapshot.canRedo} onClick={workspace.redo}><Redo2 size={18} /></button></div><button className="header-button" onClick={exportFile}><Download size={16} /><span>导出</span></button><button className="icon-button" aria-label="使用说明" onClick={() => setHelp(true)}><HelpCircle size={19} /></button>
        <details className="workspace-menu"><summary aria-label="更多画布操作"><MoreHorizontal size={20} /></summary><div><button onClick={() => importInput.current?.click()}><Upload size={15} />导入画布</button><button onClick={() => replace(true)}>新建空白画布</button><button onClick={() => replace(false)}>恢复示例</button><button onClick={() => setMapVisible((value) => !value)}>{mapVisible ? '隐藏' : '显示'}缩略图</button></div></details><span className="avatar">席</span></div>
    </header>
    <main className={`canvas-surface tool-${tool}`} aria-label="无限思考画布"
      onDragOver={(event) => { event.preventDefault(); if (event.dataTransfer.types.includes('Files')) setDraggingFile(true); }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDraggingFile(false); }}
      onDrop={(event) => { event.preventDefault(); setDraggingFile(false); void actions.images(Array.from(event.dataTransfer.files), flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })); }}
      onDoubleClick={(event) => { if (tool === 'select' && (event.target as HTMLElement).classList.contains('react-flow__pane')) actions.add('note', flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })); }}>
      <ReactFlow<CanvasNode> nodes={nodes} edges={edges} nodeTypes={nodeTypes} width={canvasSize.width - (panelOpen && canvasSize.width >= 1000 ? 400 : 0)} height={canvasSize.height}
        onInit={() => setReady(true)} onNodesChange={workspace.onNodesChange} onEdgesChange={workspace.onEdgesChange}
        onNodeClick={(_event, node) => { if (inspectedId && node.type === 'content') setInspectedId(node.id); }}
        onConnect={connect} connectionMode={ConnectionMode.Loose} onNodeDragStart={workspace.beginGesture}
        onNodeDragStop={(_event, node) => actions.dragEnd(node)}
        onEdgeDoubleClick={(_event, edge) => { if (!edge.id.startsWith('branch:')) setEdgeEdit({ id: edge.id, label: String(edge.label ?? '') }); }}
        onMoveEnd={(_event, viewport) => { if (initialized.current) workspace.setViewport(viewport); }}
        onPaneClick={(event) => { if (!['select', 'hand'].includes(tool)) actions.add(tool as Exclude<Tool, 'select' | 'hand'>, flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })); }}
        fitView={false} minZoom={.15} maxZoom={3} panOnScroll zoomOnScroll={false} zoomOnDoubleClick={false}
        panOnDrag={tool === 'hand' ? [0, 1, 2] : [1, 2]} panActivationKeyCode="Space" selectionOnDrag={tool === 'select'} selectionMode={SelectionMode.Partial}
        multiSelectionKeyCode={['Meta', 'Control']} deleteKeyCode={null} nodesDraggable={tool === 'select'} nodesConnectable={tool === 'select'}
        defaultEdgeOptions={{ type: 'default' }} onlyRenderVisibleElements={false}>
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.1} color="#c6d0bd" />
        {mapVisible && <MiniMap pannable zoomable position="bottom-left" nodeColor={(node) => node.type === 'region' ? '#e0e7d5' : '#9aad87'} maskColor="rgba(246,248,241,.7)" />}
      </ReactFlow>
      {!document.nodes.length && <div className="empty-canvas"><span>从一个念头开始</span><h1>这里，没有预设的结构。</h1><p>放下一段文字，或用一小块脑图展开问题。</p><div><button className="button primary" onClick={() => actions.add('note', actions.center())}>写下一个想法</button><button className="button" onClick={() => actions.add('mindmap', actions.center())}>创建脑图区</button></div></div>}
      {draggingFile && <div className="drop-overlay">松开，把图片放到这里</div>}
    </main>
    <div className="canvas-caption">OPEN CANVAS <span>/</span> 想法可以往任何方向生长</div>
    <SelectionActions onDelete={actions.remove} onInspect={setInspectedId} />
    {inspectedId && <ContentPanel key={inspectedId} nodeId={inspectedId} onClose={() => setInspectedId(null)} />}
    {hint && !inspectedId && <aside className="canvas-hint"><button aria-label="关闭提示" onClick={() => setHint(false)}><X size={15} /></button><strong>内容可以收起，也可以摊开。</strong><p>选中内容，切换主题、摘要或正文。<br />在「内容与材料」里，把补充材料放到旁边。</p></aside>}
    <Toolbar tool={tool} onTool={(next) => { setTool(next); if (!['select', 'hand'].includes(next)) workspace.notify('点击画布空白处放入内容。'); }} onImage={chooseImage} />
    <div className="canvas-legend"><span className="legend-line" />脑图层级<span className="legend-line relation" />自由联系</div>
    <div className="zoom-bar"><button aria-label="缩小" onClick={() => void flow.zoomOut()}><Minus size={16} /></button><button aria-label="恢复百分之百缩放" onClick={() => void flow.zoomTo(1)}>{Math.round(zoom * 100)}%</button><button aria-label="放大" onClick={() => void flow.zoomIn()}><Plus size={16} /></button><span /><button aria-label="查看全部内容" onClick={() => void flow.fitView({ padding: .15, maxZoom: 1.1 })}><Expand size={17} /></button></div>
    {notice && <div className="toast" role="status">{notice}</div>}
    {tool !== 'select' && tool !== 'hand' && <div className="tool-prompt">点击放置 · Esc 取消</div>}
    <input ref={imageInput} className="hidden-input" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple onChange={(event) => { void actions.images(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
    <input ref={importInput} className="hidden-input" type="file" accept="application/json,.json" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file); event.target.value = ''; }} />
    {(status === 'loading' || error) && <div className="loading-overlay"><div><h2>{error ? '本机画布没有读取成功' : '正在展开你的画布…'}</h2>{error && <><p>{error}</p><button className="button" onClick={() => importInput.current?.click()}>导入备份</button><button className="button" onClick={() => replace(false)}>明确重置为示例</button></>}</div></div>}
    {help && <Dialog title="在一张画布上思考" onClose={() => setHelp(false)}><p>内容和组织方式分开：同一张画布可以有自由材料、分组与多个脑图区。</p><dl className="shortcut-list"><dt>移动视野</dt><dd>滚动 / 空格 + 拖动</dd><dt>缩放</dt><dd>触控板捏合 / ⌘ + 滚轮</dd><dt>选择多个内容</dt><dd>拖空白框选 / ⌘ 点击</dd><dt>添加子主题 / 同级</dt><dd>选中主题后 Tab / Enter</dd><dt>调整脑图层级</dt><dd>把分支拖到另一个主题上</dd><dt>编辑文字</dt><dd>双击正文，失焦保存</dd><dt>普通关系</dt><dd>拖动内容两侧圆点；双击线条改说明</dd></dl><p>拖动标题或抓手移动内容。脑图父子分支线独立于普通关系线。解散区域保留内容，删除区域连同内容删除；操作均可撤销。</p><p className="muted">仅本机存储，尚未接入后端。可通过导出保留每一版讨论结果。</p><button className="button primary" onClick={() => setHelp(false)}>开始体验</button></Dialog>}
    {edgeEdit && <Dialog title="这两部分之间，有什么联系？" onClose={() => setEdgeEdit(null)}><form onSubmit={(event) => { event.preventDefault(); workspace.commit((doc) => ({ ...doc, edges: doc.edges.map((edge) => edge.id === edgeEdit.id ? { ...edge, label: edgeEdit.label } : edge) })); setEdgeEdit(null); }}><p>可以写一句话，也可以留空。普通关系不改变脑图层级。</p><input aria-label="关系说明" autoFocus value={edgeEdit.label} maxLength={500} onChange={(event) => setEdgeEdit({ ...edgeEdit, label: event.target.value })} /><footer><button className="button primary" type="submit">保存</button></footer></form></Dialog>}
  </div>;
}
