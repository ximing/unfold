import { observer, useService } from '@rabjs/react';
import {
  Background,
  BackgroundVariant,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  applyNodeChanges,
  useReactFlow,
  useViewport,
  type Connection,
  type NodeChange,
  type OnSelectionChangeParams,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Maximize, Minus, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Point } from '@unfold/dto';
import { WorkspaceService } from '../workspace/workspace.service.js';
import { readViewport, writeViewport } from '../workspace/viewport.js';
import { BoardRefNode } from './board-ref-node.js';
import { ContentNode } from './content-node.js';
import { RelationEdge, TreeEdge } from './edges.js';
import { buildFlow, mergeFlowNodes, mindmapDropTarget, type CanvasNode } from './flow.js';
import { RegionNode } from './region-node.js';
import type { CanvasTool } from './tools.js';
import './canvas.css';

const nodeTypes = { content: ContentNode, region: RegionNode, boardRef: BoardRefNode };
const edgeTypes = { relation: RelationEdge, tree: TreeEdge };

export function CanvasSurface(props: {
  tool: CanvasTool;
  clearSelectionToken: number;
  onSelected: (ids: string[]) => void;
  onRelation: (id: string | null) => void;
  onPlace: (tool: CanvasTool, position: Point) => void;
}) {
  return (
    <ReactFlowProvider>
      <CanvasStage {...props} />
    </ReactFlowProvider>
  );
}

const CanvasStage = observer(function CanvasStage({
  tool,
  clearSelectionToken,
  onSelected,
  onRelation,
  onPlace,
}: {
  tool: CanvasTool;
  clearSelectionToken: number;
  onSelected: (ids: string[]) => void;
  onRelation: (id: string | null) => void;
  onPlace: (tool: CanvasTool, position: Point) => void;
}) {
  const workspace = useService(WorkspaceService);
  const flow = useReactFlow();
  const built = useMemo(
    () => buildFlow(workspace.items, workspace.projections),
    [workspace.snapshot],
  );
  const [nodes, setNodes] = useState<CanvasNode[]>(built.nodes);
  const [edges, setEdges] = useState(built.edges);
  const [link, setLink] = useState<{ fromId: string; toId: string; fromContentId: string; toContentId: string } | null>(null);
  const [label, setLabel] = useState('相关');
  const gesture = useRef(crypto.randomUUID());
  const pending = useRef(new Map<string, { id: string; position: Point; size: { width: number; height: number } }>());
  const finishing = useRef(false);
  const saved = workspace.account && workspace.openedId ? readViewport(workspace.account, workspace.openedId) : null;
  const focusId = workspace.focusItemId;
  const focusToken = `${workspace.focusSeq}:${focusId ?? ''}`;
  const fitted = useRef<string | null>(null);
  const handledSelectionReset = useRef(clearSelectionToken);
  const suppressSelectionChange = useRef(false);

  useEffect(() => {
    if (!focusId) {
      fitted.current = null;
      return;
    }
    if (fitted.current === focusToken) return;
    if (!nodes.some((node) => node.id === focusId)) return;
    fitted.current = focusToken;
    void flow.fitView({ nodes: [{ id: focusId }], duration: 200, padding: 0.3 });
  }, [flow, focusId, focusToken, nodes]);

  useEffect(() => {
    setNodes((current) => mergeFlowNodes(current, built.nodes));
    setEdges(built.edges);
  }, [built]);

  useEffect(() => {
    if (handledSelectionReset.current === clearSelectionToken) return;
    handledSelectionReset.current = clearSelectionToken;
    suppressSelectionChange.current = true;
    setNodes((current) => {
      let changed = false;
      const next = current.map((node) => {
        if (!node.selected) return node;
        changed = true;
        return { ...node, selected: false };
      });
      return changed ? next : current;
    });
    const frame = window.requestAnimationFrame(() => {
      suppressSelectionChange.current = false;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [clearSelectionToken]);

  function remember(next: CanvasNode[]) {
    for (const node of next) {
      const item = workspace.items.find((entry) => entry.id === node.id);
      if (!item) continue;
      const region = item.regionId ? workspace.items.find((entry) => entry.id === item.regionId) : null;
      if (region?.kind === 'region' && region.layout === 'mindmap' && item.kind !== 'region') continue;
      const width = node.width ?? item.size.width;
      const height = node.height ?? item.size.height;
      const size = item.kind === 'region' && item.layout === 'mindmap' ? item.size : { width, height };
      pending.current.set(node.id, { id: node.id, position: { ...node.position }, size });
    }
    if (finishing.current) return;
    finishing.current = true;
    queueMicrotask(() => {
      finishing.current = false;
      const id = gesture.current;
      for (const item of pending.current.values()) workspace.stageMove(id, item);
      pending.current.clear();
      void workspace.commitGesture(id);
      gesture.current = crypto.randomUUID();
    });
  }

  function onNodesChange(changes: NodeChange<CanvasNode>[]) {
    if (changes.length === 0) return;
    setNodes((current) => {
      const next = applyNodeChanges(changes, current);
      // 测量值和现有宽高相同时不换数组。否则节点高度和测量值会互相追，选中后更新深到 React 上限。
      if (sameNodeLayout(current, next)) return current;
      return next;
    });
  }

  function onSelection(params: OnSelectionChangeParams) {
    if (suppressSelectionChange.current) {
      suppressSelectionChange.current = false;
      return;
    }
    onSelected(params.nodes.map((node) => node.id));
  }

  function connect(connection: Connection) {
    const source = workspace.items.find((item) => item.id === connection.source);
    const target = workspace.items.find((item) => item.id === connection.target);
    if (source?.kind !== 'content' || target?.kind !== 'content') return;
    if (source.contentId === target.contentId) return;
    setLabel('相关');
    setLink({
      fromId: source.id,
      toId: target.id,
      fromContentId: source.contentId,
      toContentId: target.contentId,
    });
  }

  return (
    <div className={`canvas-surface tool-${tool}`}>
      <svg className="canvas-defs" aria-hidden>
        <defs>
          <marker id="canvas-arrow" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto">
            <path d="M0,0 L8,4 L0,8 Z" fill="var(--board-muted)" />
          </marker>
          <marker id="canvas-arrow-selected" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto">
            <path d="M0,0 L8,4 L0,8 Z" fill="var(--board-green)" />
          </marker>
        </defs>
      </svg>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        deleteKeyCode={null}
        selectionOnDrag={tool === 'select'}
        panOnDrag={tool === 'hand'}
        panOnScroll
        selectionMode={SelectionMode.Partial}
        multiSelectionKeyCode="Shift"
        nodesDraggable={tool === 'select'}
        elementsSelectable={tool === 'select'}
        minZoom={0.2}
        maxZoom={2.5}
        fitView={!saved}
        defaultViewport={saved ?? undefined}
        onMoveEnd={(_event, viewport) => {
          if (workspace.account && workspace.openedId) writeViewport(workspace.account, workspace.openedId, viewport);
        }}
        onSelectionChange={onSelection}
        onPaneClick={(event) => {
          onRelation(null);
          if (tool === 'select' || tool === 'hand' || tool === 'frame') return;
          onPlace(tool, flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
        }}
        onNodeDragStop={(_event, _node, dragging) => {
          const moved = dragging as CanvasNode[];
          if (moved.length === 1) {
            const parentId = mindmapDropTarget(moved[0], nodes, workspace.items);
            if (parentId) {
              void workspace.reparent(moved[0].id, parentId);
              return;
            }
          }
          remember(moved);
        }}
        onSelectionDragStop={(_event, dragging) => remember(dragging as CanvasNode[])}
        onNodeClick={(_event, node) => onSelected([node.id])}
        onEdgeClick={(_event, edge) => onRelation(edge.data?.relationId || null)}
        onConnect={connect}
        proOptions={{ hideAttribution: false }}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.25} color="#cbd3c9" />
        <MiniMap
          ariaLabel="画布缩略图"
          position="bottom-left"
          bgColor="#ffffff"
          nodeColor="#c7d3c8"
          nodeStrokeColor="#8aa091"
          nodeBorderRadius={4}
          maskColor="rgba(243, 244, 239, 0.68)"
        />
        <ZoomBar />
      </ReactFlow>
      {workspace.items.length === 0 && workspace.boardPhase === 'empty' ? (
        <div className="empty-canvas">
          <div className="empty-canvas-symbol" aria-hidden>
            <span className="empty-paper" />
            <span className="empty-node empty-node-one" />
            <span className="empty-node empty-node-two" />
          </div>
          <span>从一张白纸开始</span>
          <h1>把第一个想法放在这里</h1>
          <p>从下方选择便签、文字、代码、公式或图片。之后可以用脑图和分组慢慢整理。</p>
        </div>
      ) : null}
      {link ? (
        <form
          className="link-dialog"
          onSubmit={(event) => {
            event.preventDefault();
            const current = link;
            setLink(null);
            if (!label.trim()) return;
            void workspace.createRelation({
              fromContentId: current.fromContentId,
              toContentId: current.toContentId,
              fromItemId: current.fromId,
              toItemId: current.toId,
              label: label.trim(),
            });
          }}
        >
          <div className="link-dialog-heading">
            <span className="link-dialog-kicker">新建连接</span>
            <h2>这两份内容有什么关系？</h2>
            <p>用一个简短标签说明连接，之后仍可在关系详情中调整。</p>
          </div>
          <label className="link-dialog-field">
            关系标签
            <input aria-label="关系标签" value={label} placeholder="例如：支持、延伸、相关" onChange={(event) => setLabel(event.target.value)} autoFocus />
          </label>
          <div className="link-dialog-actions">
            <button type="button" className="secondary" onClick={() => setLink(null)}>取消</button>
            <button type="submit" className="primary">创建关系</button>
          </div>
        </form>
      ) : null}
    </div>
  );
});

function ZoomBar() {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  const percentage = Math.round(zoom * 100);
  return (
    <Panel position="bottom-right" className="zoom-bar" role="group" aria-label="画布缩放">
      <button type="button" aria-label="缩小" title="缩小" onClick={() => void flow.zoomOut()}>
        <Minus size={16} strokeWidth={1.8} aria-hidden />
      </button>
      <span className="zoom-level" aria-label={`当前缩放 ${percentage}%`}>{percentage}%</span>
      <button type="button" aria-label="放大" title="放大" onClick={() => void flow.zoomIn()}>
        <Plus size={16} strokeWidth={1.8} aria-hidden />
      </button>
      <span className="zoom-divider" aria-hidden />
      <button type="button" aria-label="适应画面" title="适应画面" onClick={() => void flow.fitView()}>
        <Maximize size={16} strokeWidth={1.8} aria-hidden />
      </button>
    </Panel>
  );
}

function sameNodeLayout(current: CanvasNode[], next: CanvasNode[]): boolean {
  if (current.length !== next.length) return false;
  return next.every((node, index) => {
    const previous = current[index];
    if (!previous || previous.id !== node.id) return false;
    if (previous.selected !== node.selected) return false;
    if (previous.parentId !== node.parentId) return false;
    if (previous.position.x !== node.position.x || previous.position.y !== node.position.y) return false;
    if (previous.width !== node.width || previous.height !== node.height) return false;
    return previous.measured?.width === node.measured?.width && previous.measured?.height === node.measured?.height;
  });
}
