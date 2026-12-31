import { observer, useService } from '@rabjs/react';
import { ArrowLeft, LibraryBig, Redo2, Search, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import type { Point } from '@unfold/dto';
import { Finder } from '../content/finder.js';
import type { HitAction } from '../content/locate.js';
import { MoreMenu } from '../shell/more-menu.js';
import { ContentService } from '../workspace/content.service.js';
import { canvasSaveLabel, WorkspaceService, type OwnerSavePhase } from '../workspace/workspace.service.js';
import '../workspace/boards-page.css';
import { CanvasSurface } from './canvas-view.js';
import { keptSelection } from './flow.js';
import { canvasShortcut } from './keys.js';
import { SelectionBar, SidePanels } from './panels.js';
import { Toolbar } from './toolbar.js';
import type { CanvasTool } from './tools.js';

const returnKey = 'unfold-canvas-return';

export const BoardPage = observer(function BoardPage() {
  const workspace = useService(WorkspaceService);
  const contents = useService(ContentService);
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const placeCursor = useRef<Point>({ x: 120, y: 120 });
  const [tool, setTool] = useState<CanvasTool>('select');
  const [selected, setSelected] = useState<string[]>([]);
  const [clearSelectionToken, setClearSelectionToken] = useState(0);
  const [relationId, setRelationId] = useState<string | null>(null);
  const [hint, setHint] = useState('');
  const [finder, setFinder] = useState<'search' | 'library' | null>(null);
  const location = useLocation();
  const located = useRef<string | null>(null);

  const reveal = useCallback((itemId: string) => {
    setSelected([itemId]);
    setRelationId(null);
    const item = workspace.items.find((entry) => entry.id === itemId);
    if (item?.kind === 'content' && item.display !== 'full') void workspace.present(item.id, 'full', item.style);
    workspace.focus(itemId);
    setFinder(null);
  }, [workspace]);

  useEffect(() => {
    if (!id || !workspace.account) return;
    setSelected([]);
    setRelationId(null);
    workspace.focus(null);
    void workspace.openBoard(id);
  }, [id, workspace, workspace.account]);

  useEffect(() => {
    const live = new Set(workspace.items.map((item) => item.id));
    setSelected((current) => {
      const next = keptSelection(current, live);
      return next.length === current.length ? current : next;
    });
  }, [workspace.snapshot, workspace]);

  useEffect(() => {
    const state = location.state as { itemId?: string | null; relationId?: string | null } | null;
    if (!state || workspace.openedId !== id) return;
    if (workspace.boardPhase !== 'ready' && workspace.boardPhase !== 'empty') return;
    const key = `${id}:${state.itemId ?? ''}:${state.relationId ?? ''}`;
    if (located.current === key) return;
    located.current = key;
    if (state.relationId) {
      setRelationId(state.relationId);
      setSelected([]);
      setFinder(null);
    } else if (state.itemId) {
      reveal(state.itemId);
    }
    navigate(`/b/${id}`, { replace: true, state: null });
  }, [id, location.state, navigate, reveal, workspace, workspace.boardPhase, workspace.openedId]);

  useEffect(() => {
    const onLocate = (event: Event) => {
      const detail = (event as CustomEvent<{ itemId?: string; relationId?: string; boardId?: string }>).detail ?? {};
      if (detail.boardId && detail.boardId !== id) {
        navigate(`/b/${detail.boardId}`, { state: { itemId: detail.itemId ?? null, relationId: detail.relationId ?? null } });
        return;
      }
      if (detail.relationId) {
        setRelationId(detail.relationId);
        setSelected([]);
        setFinder(null);
        return;
      }
      if (detail.itemId) reveal(detail.itemId);
    };
    window.addEventListener('unfold-locate', onLocate);
    return () => window.removeEventListener('unfold-locate', onLocate);
  }, [id, navigate, reveal]);

  const chooseTool = useCallback((next: CanvasTool) => {
    if (next === 'frame') {
      if (selected.length > 0) void workspace.group(selected, 'free');
      else setHint('先选中要放进分组的内容');
      setTool('select');
      return;
    }
    setHint('');
    setTool(next);
  }, [selected, workspace]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = canvasShortcut(event);
      if (!action) return;
      if (action.type === 'tool') {
        event.preventDefault();
        chooseTool(action.tool);
        return;
      }
      if (action.type === 'undo') {
        event.preventDefault();
        void workspace.undo();
        return;
      }
      if (action.type === 'redo') {
        event.preventDefault();
        void workspace.redo();
        return;
      }
      if (action.type === 'delete') {
        event.preventDefault();
        void workspace.remove(selected);
        setSelected([]);
        return;
      }
      if (action.type === 'child' || action.type === 'sibling') {
        const anchor = selected[0];
        if (!anchor) return;
        event.preventDefault();
        void workspace.addTopic(anchor, action.type);
        return;
      }
      if (action.type === 'collapse') {
        const anchor = selected[0];
        const item = anchor ? workspace.items.find((entry) => entry.id === anchor) : null;
        if (!item || item.kind === 'board_ref') return;
        event.preventDefault();
        void workspace.collapse(item.id, !item.collapsed);
        return;
      }
      setTool('select');
      setSelected([]);
      setRelationId(null);
      setHint('');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chooseTool, selected, workspace]);

  function onPlace(next: CanvasTool, position: Point) {
    placeCursor.current = position;
    if (next === 'mindmap') {
      void workspace.placeRegion('mindmap', position);
      return;
    }
    if (next === 'note' || next === 'text' || next === 'code' || next === 'formula') {
      void workspace.placeAt(next, position);
    }
  }

  function goBack() {
    const previous = sessionStorage.getItem(returnKey);
    sessionStorage.removeItem(returnKey);
    navigate(previous ? `/b/${previous}` : '/boards');
  }

  const itemId = relationId || selected.length !== 1 ? null : selected[0] ?? null;
  const ownerPhase = workspace.ownerSavePhase();

  return (
    <div className="canvas-app board-page">
      <header className="board-header">
        <div className="header-left">
          <button type="button" className="header-icon-button" aria-label="返回上一块画布" title="返回" onClick={goBack}>
            <ArrowLeft size={19} strokeWidth={1.8} aria-hidden />
          </button>
          <Link className="header-breadcrumb" to="/boards">画布库</Link>
          <span className="header-divider" aria-hidden />
          <BoardTitle />
          <span className={saveClass(workspace.saveState, contents.saveState, contents.dirty(), ownerPhase)} role="status">
            <span className="save-dot" aria-hidden />
            {canvasSaveLabel(workspace.saveState, contents.saveState, contents.dirty(), ownerPhase)}
          </span>
        </div>
        <div className="header-right">
          <div className="header-history" role="group" aria-label="历史操作">
            <button type="button" className="icon-button" aria-label="撤销" title="撤销 ⌘Z" disabled={!workspace.canUndo} onClick={() => void workspace.undo()}>
              <Undo2 size={16} strokeWidth={1.8} aria-hidden />
            </button>
            <button type="button" className="icon-button" aria-label="重做" title="重做 ⌘⇧Z" disabled={!workspace.canRedo} onClick={() => void workspace.redo()}>
              <Redo2 size={16} strokeWidth={1.8} aria-hidden />
            </button>
          </div>
          <button type="button" className="header-button" aria-label="搜索这块画布" title="搜索" aria-pressed={finder === 'search'} onClick={() => setFinder((value) => value === 'search' ? null : 'search')}>
            <Search size={16} strokeWidth={1.8} aria-hidden /><span className="header-button-label">搜索</span>
          </button>
          <button
            type="button"
            className="header-button"
            aria-label="打开内容库"
            title="内容库"
            aria-pressed={finder === 'library'}
            onClick={() => {
              setFinder((value) => value === 'library' ? null : 'library');
              void workspace.loadUnplaced();
            }}
          >
            <LibraryBig size={16} strokeWidth={1.8} aria-hidden /><span className="header-button-label">内容库</span>
          </button>
          <MoreMenu />
        </div>
      </header>
      {finder ? (
        <Finder
          mode={finder}
          boardId={id}
          onClose={() => setFinder(null)}
          onHit={(action: HitAction) => {
            if (action.type === 'item') reveal(action.itemId);
            else if (action.type === 'relation') {
              setRelationId(action.relationId);
              setSelected([]);
              setFinder(null);
            } else if (action.type === 'unplaced') setFinder('library');
            else navigate(`/b/${action.boardId}`, { state: { itemId: action.itemId, relationId: action.relationId } });
          }}
        />
      ) : null}
      {workspace.retryMessage ? (
        <div className="board-banner" role="alert">
          <p>{workspace.retryMessage}</p>
          <button type="button" onClick={() => void workspace.retryBoard()}>重试这次操作</button>
          <button type="button" onClick={() => workspace.discardRetry()}>放弃并刷新</button>
        </div>
      ) : null}
      {workspace.remoteNote ? (
        <div className="board-banner" role="status">
          <p>{workspace.remoteNote}</p>
          <button type="button" onClick={() => { workspace.remoteNote = ''; }}>知道了</button>
        </div>
      ) : null}
      {hint ? <p className="tool-prompt">{hint}</p> : null}
      {workspace.boardPhase === 'loading' ? <div className="canvas-loading" role="status">正在打开画布</div> : null}
      {workspace.boardPhase === 'error' ? (
        <div className="canvas-loading" role="alert">
          <p>{workspace.error || '这块画布没有打开。'}</p>
          <button type="button" onClick={() => void workspace.openBoard(id)}>重试</button>
        </div>
      ) : null}
      {workspace.boardPhase === 'missing' ? (
        <div className="canvas-loading" role="status">
          <p>这块画布不在了。</p>
          <Link to="/boards">回画布库</Link>
        </div>
      ) : null}
      <CanvasSurface
        tool={tool}
        clearSelectionToken={clearSelectionToken}
        onSelected={(ids) => {
          setSelected((current) => current.length === ids.length && current.every((id, index) => id === ids[index]) ? current : ids);
          // 点选中关系时会先清掉节点。空的节点选择不能把刚打开的关系面板关掉。
          if (ids.length > 0) setRelationId(null);
        }}
        onRelation={(next) => {
          setRelationId(next);
          if (next) setSelected([]);
        }}
        onPlace={onPlace}
      />
      <Toolbar
        tool={tool}
        onTool={chooseTool}
        onImage={() => fileRef.current?.click()}
      />
      <SelectionBar
        ids={selected}
        onClear={() => {
          setSelected([]);
          setClearSelectionToken((token) => token + 1);
        }}
      />
      <SidePanels
        itemId={itemId}
        relationId={relationId}
        onClose={() => {
          setRelationId(null);
          setSelected([]);
          setClearSelectionToken((token) => token + 1);
        }}
      />
      <input
        ref={fileRef}
        className="sr-only"
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        aria-label="选择图片"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          const position = { ...placeCursor.current };
          placeCursor.current = { x: position.x + 28, y: position.y + 28 };
          void workspace.placeImage(file, position);
        }}
      />
    </div>
  );
});

const BoardTitle = observer(function BoardTitle() {
  const workspace = useService(WorkspaceService);
  const [draft, setDraft] = useState<string | null>(null);
  const title = workspace.snapshot?.board.title ?? '画布';
  if (draft === null) {
    return (
      <button
        type="button"
        className="document-title"
        aria-label={`画布名称：${title}，双击重命名`}
        title="双击重命名画布"
        onDoubleClick={() => setDraft(title)}
      >
        {title}
      </button>
    );
  }
  return (
    <form
      className="board-title-form"
      onSubmit={(event) => event.preventDefault()}
    >
      <input
        aria-label="画布名称"
        value={draft}
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          const next = draft.trim();
          if (next && next !== title) void workspace.renameBoard(next);
          setDraft(null);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </form>
  );
});

function saveClass(board: string, content: string, dirty: boolean, owner: OwnerSavePhase): string {
  const label = canvasSaveLabel(board, content, dirty, owner);
  if (label === '已保存') return 'save-status is-saved';
  if (label === '保存中') return 'save-status is-saving';
  if (label === '未保存') return 'save-status is-warn';
  return 'save-status is-error';
}
