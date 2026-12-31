import { useCallback, useEffect } from 'react';
import type { ReactFlowInstance, XYPosition } from '@xyflow/react';
import type { CanvasEdge, CanvasNode } from '../domain/model.js';
import { absolutePosition, contentNode, regionNode, size } from '../domain/model.js';
import { addBranch, layoutMindmaps, reparentBranch } from '../domain/mindmap.js';
import { createMindmap, deleteNodes, detachFromGroup } from '../domain/operations.js';
import { useWorkspace, workspace } from '../state/workspace-store.js';
import { imageNodes } from '../storage/images.js';
import type { Tool } from './toolbar.js';

export function useCanvasActions(flow: ReactFlowInstance<CanvasNode, CanvasEdge>, tool: Tool, setTool: (tool: Tool) => void, chooseImage: () => void) {
  const { document } = useWorkspace();
  const center = useCallback(() => flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }), [flow]);
  const add = useCallback((kind: Exclude<Tool, 'select' | 'hand'>, position: XYPosition) => {
    workspace.commit((doc) => {
      if (kind === 'mindmap') return createMindmap(doc, position);
      const bundle = kind === 'frame' ? null : contentNode(kind, position);
      const node = bundle?.node ?? regionNode('free', position);
      node.selected = true;
      return { ...doc, contents: bundle ? [...doc.contents, bundle.content] : doc.contents, nodes: [...doc.nodes.map((n) => ({ ...n, selected: false })), node] };
    });
    setTool('select');
  }, [setTool]);
  const remove = useCallback(() => workspace.commit((doc) => {
    const selectedNodes = doc.nodes.filter((node) => node.selected && !node.hidden).map((node) => node.id);
    const next = deleteNodes(doc, selectedNodes);
    return { ...next, edges: next.edges.filter((edge) => !edge.selected) };
  }), []);
  const images = useCallback(async (files: File[], point = center()) => {
    try {
      const nodes = await imageNodes(files, point);
      if (!nodes.length) return;
      workspace.commit((doc) => ({ ...doc, contents: [...doc.contents, ...nodes.map((b) => b.content)], nodes: [...doc.nodes.map((n) => ({ ...n, selected: false })), ...nodes.map((b) => ({ ...b.node, selected: true }))] }));
      setTool('select');
    } catch (error) { workspace.notify(error instanceof Error ? error.message : '无法导入图片'); }
  }, [center, setTool]);
  const dragEnd = useCallback((dragged: CanvasNode) => {
    workspace.endGesture((doc) => {
      const node = doc.nodes.find((n) => n.id === dragged.id);
      if (!node || node.type === 'region') return doc;
      if (node.data.treeParentId !== undefined) {
        const middle = { x: node.position.x + size(node).width / 2, y: node.position.y + size(node).height / 2 };
        const target = doc.nodes.find((other) => other.id !== node.id && other.parentId === node.parentId && !other.hidden && middle.x >= other.position.x && middle.y >= other.position.y && middle.x <= other.position.x + size(other).width && middle.y <= other.position.y + size(other).height);
        return target ? reparentBranch(doc, node.id, target.id) : layoutMindmaps(doc);
      }
      const absolute = absolutePosition(node, doc.nodes);
      const middle = { x: absolute.x + size(node).width / 2, y: absolute.y + size(node).height / 2 };
      const group = doc.nodes.find((n) => n.data.layout === 'free' && middle.x >= n.position.x && middle.y >= n.position.y + 60 && middle.x <= n.position.x + size(n).width && middle.y <= n.position.y + size(n).height);
      if (!group && node.parentId) return detachFromGroup(doc, node.id);
      if (group && group.id !== node.parentId) return { ...doc, nodes: doc.nodes.map((n) => n.id === node.id ? { ...n, parentId: group.id, position: { x: absolute.x - group.position.x, y: absolute.y - group.position.y } } : n).sort((a, b) => Number(b.type === 'region') - Number(a.type === 'region')) };
      return doc;
    });
  }, []);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement).closest('input,textarea,[contenteditable],dialog') || window.document.querySelector('dialog[open]')) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) workspace.redo(); else workspace.undo(); return; }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void workspace.flush(); return; }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(); return; }
      if (event.key === 'Escape') { setTool('select'); return; }
      const selected = document.nodes.filter((node) => node.selected && !node.hidden);
      if ((event.target as HTMLElement).closest('.react-flow') && selected.length === 1 && selected[0].data.treeParentId !== undefined && (event.key === 'Tab' || event.key === 'Enter')) {
        if (event.shiftKey) return;
        event.preventDefault(); workspace.commit((doc) => addBranch(doc, selected[0].id, event.key === 'Enter')); return;
      }
      const hotkeys: Record<string, Tool> = { v: 'select', h: 'hand', n: 'note', t: 'text', c: 'code', m: 'mindmap', f: 'frame' };
      if (hotkeys[event.key.toLowerCase()]) setTool(hotkeys[event.key.toLowerCase()]);
      if (event.key.toLowerCase() === 'i') chooseImage();
    };
    const paste = (event: ClipboardEvent) => {
      if ((event.target as HTMLElement).closest('input,textarea,[contenteditable]') || window.document.querySelector('dialog[open]')) return;
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length) { event.preventDefault(); void images(files); }
    };
    window.addEventListener('keydown', keydown); window.addEventListener('paste', paste);
    return () => { window.removeEventListener('keydown', keydown); window.removeEventListener('paste', paste); };
  }, [document.nodes, images, chooseImage, remove, setTool]);
  return { add, remove, images, dragEnd, center, tool };
}
