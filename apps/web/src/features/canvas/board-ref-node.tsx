import { observer, useService } from '@rabjs/react';
import type { NodeProps } from '@xyflow/react';
import { ArrowUpRight, PanelsTopLeft } from 'lucide-react';
import { useNavigate } from 'react-router';
import { WorkspaceService } from '../workspace/workspace.service.js';
import type { CanvasNode } from './flow.js';

export const BoardRefNode = observer(function BoardRefNode({ data }: NodeProps<CanvasNode>) {
  const workspace = useService(WorkspaceService);
  const navigate = useNavigate();
  const item = workspace.items.find((entry) => entry.id === data.itemId);
  if (!item || item.kind !== 'board_ref') return null;
  const target = workspace.boards.find((board) => board.id === item.targetBoardId);
  return (
    <button
      type="button"
      className="board-ref-node node-drag"
      aria-label={`打开画布 ${target?.title ?? '引用'}`}
      onClick={() => {
        if (workspace.openedId) sessionStorage.setItem('unfold-canvas-return', workspace.openedId);
        navigate(`/b/${item.targetBoardId}`);
      }}
    >
      <span className="board-ref-kind"><PanelsTopLeft size={15} strokeWidth={1.8} aria-hidden />画布</span>
      <span className="board-ref-title">
        <strong>{target?.title ?? '另一块画布'}</strong>
        <ArrowUpRight size={18} strokeWidth={1.8} aria-hidden />
      </span>
    </button>
  );
});
