import { observer, useService } from '@rabjs/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { MoreMenu } from '../shell/more-menu.js';
import { WorkspaceService } from './workspace.service.js';
import './boards-page.css';

const shortDate = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' });
const fullDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' });
const hitKindLabels = { board: '画布', content: '内容', relation: '关系' } as const;

export const BoardsPage = observer(function BoardsPage() {
  const workspace = useService(WorkspaceService);
  const navigate = useNavigate();
  const searchSequence = useRef(0);
  const [title, setTitle] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const closeCardMenu = useCallback(() => setOpenMenuId(null), []);

  useEffect(() => {
    if (!workspace.account) return;
    void workspace.loadBoards();
  }, [workspace, workspace.account]);

  async function create() {
    const name = title.trim();
    if (!name) return;
    const id = await workspace.createBoard(name);
    if (id) navigate(`/b/${id}`);
  }

  async function submitSearch() {
    const term = query.trim();
    const ticket = ++searchSequence.current;
    if (!term) {
      clearSearch();
      return;
    }
    setSubmittedQuery(term);
    setSearching(true);
    await workspace.search(term, 'account');
    if (ticket === searchSequence.current) setSearching(false);
  }

  function clearSearch() {
    searchSequence.current += 1;
    setQuery('');
    setSubmittedQuery(null);
    setSearching(false);
    void workspace.search('', 'account');
  }

  function openCreate() {
    setCreateOpen(true);
  }

  return (
    <div className="boards-page">
      <aside className="boards-sidebar">
        <Link className="boards-brand" to="/boards" aria-label="Unfold 画布库">
          <BrandMark />
          <span className="boards-brand-copy">
            <strong>Unfold</strong>
            <span>知识画布</span>
          </span>
        </Link>
        <nav className="boards-sidebar-nav" aria-label="画布库导航">
          <Link className="boards-nav-item" to="/boards" aria-current="page">
            <SvgIcon>
              <rect x="3" y="3" width="7" height="7" rx="1.5" />
              <rect x="14" y="3" width="7" height="7" rx="1.5" />
              <rect x="3" y="14" width="7" height="7" rx="1.5" />
              <rect x="14" y="14" width="7" height="7" rx="1.5" />
            </SvgIcon>
            <span>全部画布</span>
            <span className="boards-nav-count">{workspace.boards.length}</span>
          </Link>
        </nav>
      </aside>

      <div className="boards-workspace">
        <header className="boards-topbar">
          <form
            className="boards-search"
            onSubmit={(event) => {
              event.preventDefault();
              void submitSearch();
            }}
          >
            <span className="boards-search-icon">
              <SvgIcon>
                <circle cx="11" cy="11" r="6.5" />
                <path d="m16 16 4 4" />
              </SvgIcon>
            </span>
            <input
              aria-label="搜索画布、内容与关系"
              placeholder="搜索画布、内容与关系"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {query ? (
              <button type="button" className="boards-search-clear" aria-label="清空搜索" title="清空搜索" onClick={clearSearch}>
                <SvgIcon size={16}>
                  <path d="m6 6 12 12M18 6 6 18" />
                </SvgIcon>
              </button>
            ) : null}
          </form>
          <MoreMenu />
        </header>

        <main className="boards-main">
          <div className="boards-heading">
            <div className="boards-heading-copy">
              <p className="boards-kicker">画布工作室</p>
              <h1>我的画布</h1>
              <p className="boards-description">整理内容，连接想法，从一块画布开始。</p>
            </div>
            <button
              type="button"
              className={`boards-create-toggle${createOpen ? ' is-open' : ''}`}
              aria-expanded={createOpen}
              aria-controls="boards-create-form"
              onClick={() => setCreateOpen((open) => !open)}
            >
              <SvgIcon size={19}>
                <path d="M12 5v14M5 12h14" />
              </SvgIcon>
              <span>新建画布</span>
            </button>
          </div>

          {createOpen ? (
            <form
              id="boards-create-form"
              className="boards-create"
              onSubmit={(event) => {
                event.preventDefault();
                void create();
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                setCreateOpen(false);
              }}
            >
              <input
                aria-label="新画布名称"
                placeholder="给新画布起个名字"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                autoFocus
              />
              <button type="submit" className="boards-form-submit">创建画布</button>
              <button type="button" className="boards-form-cancel" onClick={() => setCreateOpen(false)}>取消</button>
            </form>
          ) : null}

          {workspace.error ? <p className="boards-error" role="alert">{workspace.error}</p> : null}

          {submittedQuery !== null ? (
            <section className="boards-results" aria-labelledby="boards-results-title">
              <header className="boards-results-header">
                <div>
                  <p className="boards-results-eyebrow">搜索结果</p>
                  <h2 id="boards-results-title">搜索 “{submittedQuery}”</h2>
                  <p className="boards-results-count">{searching ? '正在查找…' : `共 ${workspace.hits.length} 条结果`}</p>
                </div>
                <button type="button" className="boards-results-clear" onClick={clearSearch}>
                  <SvgIcon size={16}><path d="m6 6 12 12M18 6 6 18" /></SvgIcon>
                  清除搜索
                </button>
              </header>
              {searching ? (
                <p className="boards-search-empty" role="status">正在搜索画布、内容与关系。</p>
              ) : workspace.hits.length > 0 ? (
                <ul className="boards-hits">
                  {workspace.hits.map((hit) => {
                    const target = hit.kind === 'board' ? `/b/${hit.id}` : hit.boardId ? `/b/${hit.boardId}` : null;
                    return (
                      <li key={`${hit.kind}:${hit.id}`}>
                        <div className="boards-hit-heading">
                          <span className={`boards-hit-kind is-${hit.kind}`}>{hitKindLabels[hit.kind]}</span>
                          {target ? (
                            <Link className="boards-hit-title" to={target}>
                              {hit.title}
                              <SvgIcon size={15}><path d="M5 12h14m-5-5 5 5-5 5" /></SvgIcon>
                            </Link>
                          ) : <span className="boards-hit-title">{hit.title}</span>}
                        </div>
                        <p className="boards-hit-excerpt">{hit.excerpt || '没有可显示的摘要。'}</p>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="boards-search-empty">
                  <strong>没有找到相关内容</strong>
                  <p>换一个关键词，或检查输入是否正确。</p>
                </div>
              )}
            </section>
          ) : null}

          {workspace.listPhase === 'loading' || workspace.listPhase === 'idle' ? (
            <div className="boards-feedback" role="status">
              <span className="boards-feedback-icon"><CanvasIcon /></span>
              <h2>正在读取画布</h2>
              <p>你的画布很快就会出现在这里。</p>
            </div>
          ) : null}

          {workspace.listPhase === 'error' ? (
            <div className="boards-feedback is-error" role="alert">
              <span className="boards-feedback-icon"><CanvasIcon /></span>
              <h2>画布列表没有读出来</h2>
              <p>请检查连接后再试一次。</p>
              <button type="button" className="boards-feedback-action" onClick={() => void workspace.loadBoards()}>重新加载</button>
            </div>
          ) : null}

          {workspace.listPhase === 'empty' ? (
            <div className="boards-feedback boards-empty">
              <span className="boards-feedback-icon"><CanvasIcon /></span>
              <h2>从第一块画布开始</h2>
              <p>把文字、代码、公式和图片放进一个自由连接的空间。</p>
              <button type="button" className="boards-feedback-action" onClick={openCreate}>新建画布</button>
            </div>
          ) : null}

          {workspace.listPhase === 'ready' ? (
            <section className="boards-library" aria-labelledby="boards-library-title">
              <header className="boards-section-heading">
                <h2 id="boards-library-title">全部画布</h2>
                <span>{workspace.boards.length} 块</span>
              </header>
              <ul className="boards-grid">
                {workspace.boards.map((board, index) => (
                  <BoardCard
                    key={board.id}
                    id={board.id}
                    title={board.title}
                    updatedAt={board.updatedAt}
                    index={index}
                    menuOpen={openMenuId === board.id}
                    deleting={pendingDelete === board.id}
                    onToggleMenu={() => {
                      setOpenMenuId((current) => current === board.id ? null : board.id);
                      setPendingDelete(null);
                    }}
                    onCloseMenu={closeCardMenu}
                    onDeleteRequest={() => {
                      setPendingDelete(board.id);
                      setOpenMenuId(null);
                    }}
                    onDeleteCancel={() => setPendingDelete(null)}
                  />
                ))}
              </ul>
            </section>
          ) : null}
        </main>
      </div>
    </div>
  );
});

type BoardCardProps = {
  id: string;
  title: string;
  updatedAt: string;
  index: number;
  menuOpen: boolean;
  deleting: boolean;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onDeleteRequest: () => void;
  onDeleteCancel: () => void;
};

const BoardCard = observer(function BoardCard({
  id,
  title,
  updatedAt,
  index,
  menuOpen,
  deleting,
  onToggleMenu,
  onCloseMenu,
  onDeleteRequest,
  onDeleteCancel,
}: BoardCardProps) {
  const workspace = useService(WorkspaceService);
  const rootRef = useRef<HTMLLIElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const menuId = `boards-menu-${id}`;

  useEffect(() => {
    if (!menuOpen) return;
    rootRef.current?.querySelector<HTMLButtonElement>('.boards-card-menu button')?.focus();
    const onMouseDown = (event: MouseEvent) => {
      const root = rootRef.current;
      if (root && event.target instanceof Node && root.contains(event.target)) return;
      onCloseMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onCloseMenu();
      menuButtonRef.current?.focus();
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen, onCloseMenu]);

  if (deleting) {
    return (
      <li className="boards-card is-confirming" ref={rootRef}>
        <div
          className="boards-delete-confirm"
          role="group"
          aria-label={`确认删除画布 ${title}`}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            onDeleteCancel();
          }}
        >
          <span className="boards-delete-symbol"><SvgIcon><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" /></SvgIcon></span>
          <h3>删除“{title}”？</h3>
          <p>删除后将无法从画布库中打开。</p>
          <div className="boards-delete-actions">
            <button
              type="button"
              className="boards-danger-button"
              onClick={() => void workspace.deleteBoard(id).then((ok) => {
                if (ok) onDeleteCancel();
              })}
            >
              确认删除
            </button>
            <button type="button" className="boards-quiet-button" onClick={onDeleteCancel} autoFocus>取消</button>
          </div>
        </div>
      </li>
    );
  }

  if (draft !== null) {
    return (
      <li className="boards-card is-editing" ref={rootRef}>
        <div className="boards-card-edit">
          <BoardCover index={index} />
          <form
            className="boards-rename"
            onSubmit={(event) => {
              event.preventDefault();
              const next = draft.trim();
              if (next && next !== title) void workspace.renameListed(id, next);
              setDraft(null);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              event.preventDefault();
              setDraft(null);
            }}
          >
            <label htmlFor={`boards-name-${id}`}>画布名称</label>
            <input id={`boards-name-${id}`} value={draft} onChange={(event) => setDraft(event.target.value)} autoFocus />
            <div className="boards-rename-actions">
              <button type="button" className="boards-quiet-button" onClick={() => setDraft(null)}>取消</button>
              <button type="submit" className="boards-form-submit">保存</button>
            </div>
          </form>
        </div>
      </li>
    );
  }

  return (
    <li className={`boards-card${menuOpen ? ' is-menu-open' : ''}`} ref={rootRef}>
      <Link className="boards-card-link" to={`/b/${id}`} aria-label={`打开画布 ${title}`}>
        <BoardCover index={index} />
        <div className="boards-card-body">
          <h3 className="boards-card-title">{title}</h3>
          <div className="boards-card-meta">
            <span>最近编辑 · {formatBoardDate(updatedAt)}</span>
            <span className="boards-card-open">
              打开
              <SvgIcon size={15}><path d="M5 12h14m-5-5 5 5-5 5" /></SvgIcon>
            </span>
          </div>
        </div>
      </Link>
      <div className="boards-card-actions">
        <button
          type="button"
          className="boards-more"
          aria-label={`画布 ${title} 的更多操作`}
          title="更多操作"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          onClick={onToggleMenu}
          ref={menuButtonRef}
        >
          <SvgIcon size={19}>
            <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
            <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
            <circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" />
          </SvgIcon>
        </button>
        {menuOpen ? (
          <div className="boards-card-menu" id={menuId} role="menu" aria-label={`画布 ${title} 的操作`}>
            <button type="button" role="menuitem" onClick={() => {
              setDraft(title);
              onCloseMenu();
            }}>
              <SvgIcon size={16}><path d="m4 16-.8 4.8L8 20l11-11-4-4L4 16Zm9-9 4 4" /></SvgIcon>
              改名
            </button>
            <button type="button" role="menuitem" className="is-danger" onClick={onDeleteRequest}>
              <SvgIcon size={16}><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" /></SvgIcon>
              删除画布
            </button>
          </div>
        ) : null}
      </div>
    </li>
  );
});

function formatBoardDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '日期未知';
  return (date.getFullYear() === new Date().getFullYear() ? shortDate : fullDate).format(date);
}

function BoardCover({ index }: { index: number }) {
  const variant = index % 4;
  return (
    <div className={`boards-card-cover is-${variant}`} aria-hidden="true">
      <svg viewBox="0 0 320 150" preserveAspectRatio="xMidYMid slice" focusable="false">
        {variant === 0 ? (
          <>
            <path className="boards-cover-line" d="M45 105 102 55l82 33 83-49M184 88l54 39" />
            <circle className="boards-cover-node" cx="45" cy="105" r="10" />
            <circle className="boards-cover-node is-accent" cx="102" cy="55" r="13" />
            <rect className="boards-cover-node" x="169" y="73" width="30" height="30" rx="8" />
            <circle className="boards-cover-node" cx="267" cy="39" r="9" />
            <circle className="boards-cover-node is-soft" cx="238" cy="127" r="12" />
          </>
        ) : null}
        {variant === 1 ? (
          <>
            <path className="boards-cover-line" d="M56 42h62l22 32m-84 48h68l16-28m180-49h-57l-31 29m88 51h-64l-28-28" />
            <rect className="boards-cover-node is-accent" x="129" y="55" width="66" height="43" rx="11" />
            <rect className="boards-cover-node" x="34" y="29" width="43" height="26" rx="8" />
            <circle className="boards-cover-node is-soft" cx="45" cy="122" r="13" />
            <rect className="boards-cover-node" x="272" y="32" width="27" height="27" rx="13.5" />
            <circle className="boards-cover-node" cx="283" cy="125" r="11" />
          </>
        ) : null}
        {variant === 2 ? (
          <>
            <path className="boards-cover-line" d="M43 91c43-72 87-67 119-10s73 60 116-6" />
            <path className="boards-cover-line is-dashed" d="M44 119c55-29 93-25 130 4s73 20 102-10" />
            <circle className="boards-cover-node" cx="43" cy="91" r="9" />
            <circle className="boards-cover-node is-accent" cx="162" cy="81" r="15" />
            <circle className="boards-cover-node" cx="278" cy="75" r="9" />
            <rect className="boards-cover-node is-soft" x="92" y="31" width="26" height="26" rx="7" />
            <rect className="boards-cover-node" x="213" y="105" width="30" height="22" rx="7" />
          </>
        ) : null}
        {variant === 3 ? (
          <>
            <path className="boards-cover-line" d="M51 75h60m34 0h119M111 75l34-40m-34 40 34 41m67-41 30-26m-30 26 30 30" />
            <rect className="boards-cover-node is-accent" x="111" y="58" width="34" height="34" rx="10" />
            <circle className="boards-cover-node" cx="43" cy="75" r="11" />
            <rect className="boards-cover-node is-soft" x="132" y="20" width="27" height="27" rx="8" />
            <circle className="boards-cover-node" cx="145" cy="124" r="12" />
            <circle className="boards-cover-node" cx="274" cy="75" r="10" />
            <rect className="boards-cover-node" x="233" y="34" width="24" height="24" rx="7" />
            <rect className="boards-cover-node is-soft" x="235" y="96" width="28" height="22" rx="7" />
          </>
        ) : null}
      </svg>
    </div>
  );
}

function BrandMark() {
  return (
    <svg className="boards-brand-mark" viewBox="0 0 38 42" fill="none" aria-hidden="true" focusable="false">
      <path d="M7 9.5 19 4l12 5.5v23L19 38 7 32.5v-23Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="m7 9.5 12 6 12-6M19 15.5V38" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="m12 7 12 5.5v20" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity=".65" />
    </svg>
  );
}

function CanvasIcon() {
  return (
    <SvgIcon size={25}>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="m7 15 4-5 4 3 3-4" />
      <circle cx="7" cy="15" r="1" fill="currentColor" />
      <circle cx="11" cy="10" r="1" fill="currentColor" />
      <circle cx="15" cy="13" r="1" fill="currentColor" />
      <circle cx="18" cy="9" r="1" fill="currentColor" />
    </SvgIcon>
  );
}

function SvgIcon({ children, size = 18 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}
