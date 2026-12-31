import { observer, useService } from '@rabjs/react';
import { LibraryBig, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { CanvasApi } from '../workspace/api.js';
import { ContentService } from '../workspace/content.service.js';
import { WorkspaceService } from '../workspace/workspace.service.js';
import { dynamicProgrammingExample } from './dp-example.js';
import { readImport } from './import-file.js';
import { hitAction, type HitAction } from './locate.js';

export const Finder = observer(function Finder({
  mode,
  boardId,
  onHit,
  onClose,
}: {
  mode: 'search' | 'library';
  boardId: string;
  onHit: (action: HitAction) => void;
  onClose: () => void;
}) {
  const workspace = useService(WorkspaceService);
  const contents = useService(ContentService);
  const navigate = useNavigate();
  const api = useRef(new CanvasApi()).current;
  const fileRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'board' | 'account'>('board');
  const [picked, setPicked] = useState<string | null>(null);
  const [targetBoard, setTargetBoard] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!picked) return;
    void contents.refresh(picked);
  }, [contents, picked]);

  useEffect(() => {
    if (mode !== 'library') return;
    void workspace.loadUnplaced();
    void workspace.loadLibrary();
    void workspace.loadBoards();
  }, [mode, workspace, workspace.account]);

  async function place(contentId: string, nextBoardId: string) {
    await workspace.placeOnBoard(nextBoardId, contentId, { x: 140, y: 140 });
    if (nextBoardId === boardId) {
      const placed = workspace.items.filter((item) => item.kind === 'content' && item.contentId === contentId);
      const last = placed[placed.length - 1];
      if (last) onHit({ type: 'item', itemId: last.id });
      return;
    }
    const title = workspace.boards.find((board) => board.id === nextBoardId)?.title ?? '另一块画布';
    setNotice(`已引用到「${title}」。当前画布没有被改写。`);
  }

  async function importText(text: string, sourceLabel: string) {
    const read = readImport(text);
    if (!read.ok) {
      setError(read.message);
      return;
    }
    const created = window.confirm(`${sourceLabel}会新建画布，不改当前内容和已有画布。`);
    if (!created) return;
    const write = workspace.captureWrite();
    const stamp = contents.stamp();
    if (!write) return;
    const result = read.source === 'backup'
      ? await api.importCanvas({ source: 'backup', document: read.document })
      : await api.importCanvas({ source: 'prototype-v2', document: read.document });
    if (!workspace.liveWrite(write) || contents.stamp() !== stamp) return;
    if (!result.ok) {
      setError(result.message);
      return;
    }
    await workspace.loadBoards();
    if (!workspace.liveWrite(write) || contents.stamp() !== stamp) return;
    const next = result.data.boardIds[0];
    if (next) navigate(`/b/${next}`);
  }

  const pickedContent = picked ? contents.view(picked) : null;

  return (
    <aside className="board-popover content-finder" aria-label={mode === 'search' ? '搜索' : '内容库'}>
      <header className="finder-header">
        <div className="finder-title">
          <span className="finder-title-icon" aria-hidden>
            {mode === 'search' ? <Search size={17} /> : <LibraryBig size={17} />}
          </span>
          <h2>{mode === 'search' ? '搜索' : '内容库'}</h2>
        </div>
        <button type="button" className="finder-close" aria-label="关闭" title="关闭" onClick={onClose}>
          <X size={17} aria-hidden />
        </button>
      </header>
      <div className="finder-main">
        {mode === 'search' ? (
          <form
            className="finder-search-form"
            onSubmit={(event) => {
              event.preventDefault();
              void workspace.search(query, scope);
            }}
          >
            <div className="finder-scope" role="group" aria-label="搜索范围">
              <button type="button" aria-pressed={scope === 'board'} onClick={() => setScope('board')}>当前画布</button>
              <button type="button" aria-pressed={scope === 'account'} onClick={() => setScope('account')}>全部内容</button>
            </div>
            <div className="finder-searchbox">
              <Search size={16} aria-hidden />
              <input
                aria-label="搜索内容"
                placeholder="搜索标题、正文或关系"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => event.stopPropagation()}
              />
              <button type="submit" className="finder-submit">搜索</button>
            </div>
            <ul className="finder-hits finder-results">
              {workspace.hits.map((hit) => (
                <li className="finder-item" key={`${hit.kind}:${hit.id}:${hit.itemId ?? ''}`}>
                  <button
                    type="button"
                    className="finder-hit-main"
                    onClick={() => {
                      const action = hitAction(hit, boardId);
                      if (action.type === 'unplaced') setPicked(action.contentId);
                      onHit(action);
                    }}
                  >
                    <span className="finder-hit-heading">
                      <span className="content-badge">{hitKindLabel(hit.kind)}</span>
                      <strong>{hit.title}</strong>
                    </span>
                    {hit.excerpt ? <small>{hit.excerpt}</small> : null}
                  </button>
                </li>
              ))}
            </ul>
          </form>
        ) : (
          <div className="finder-library">
            <section className="finder-section" aria-labelledby="finder-unplaced-title">
              <div className="finder-section-heading">
                <h3 id="finder-unplaced-title">未放置</h3>
                <span>{workspace.unplaced.length} 项</span>
              </div>
              {workspace.unplaced.length === 0 ? <p className="panel-empty">没有未放置的内容。</p> : null}
              <ul className="finder-hits">
                {workspace.unplaced.map((item) => (
                  <li className="finder-item finder-library-item" key={item.id}>
                    <button type="button" className="finder-hit-main" onClick={() => setPicked(item.id)}>
                      <span className="finder-hit-heading">
                        <span className="content-badge">{kindLabel(item.kind)}</span>
                        <strong>{item.title}</strong>
                      </span>
                      {item.summary || item.excerpt ? <small>{item.summary || item.excerpt}</small> : null}
                    </button>
                    <button type="button" className="panel-button secondary compact" onClick={() => void place(item.id, boardId)}>放置</button>
                  </li>
                ))}
              </ul>
              {workspace.unplacedCursor ? (
                <button type="button" className="panel-button quiet finder-more" onClick={() => void workspace.loadMoreUnplaced()} disabled={workspace.unplacedLoading}>
                  加载更多未放置
                </button>
              ) : null}
              {workspace.unplacedError !== '' ? <p className="rich-error" role="alert">{workspace.unplacedError}</p> : null}
            </section>
            <section className="finder-section" aria-labelledby="finder-library-title">
              <div className="finder-section-heading">
                <h3 id="finder-library-title">全部内容</h3>
                <span>{workspace.library.length} 项</span>
              </div>
              <ul className="finder-hits">
                {workspace.library.map((item) => (
                  <li className="finder-item finder-library-item" key={item.id}>
                    <button type="button" className="finder-hit-main" onClick={() => setPicked(item.id)}>
                      <span className="finder-hit-heading">
                        <span className="content-badge">{kindLabel(item.kind)}</span>
                        <strong>{item.title}</strong>
                      </span>
                      {item.summary || item.excerpt ? <small>{item.summary || item.excerpt}</small> : null}
                    </button>
                    <button type="button" className="panel-button secondary compact" onClick={() => void place(item.id, boardId)}>放置</button>
                  </li>
                ))}
              </ul>
              {workspace.libraryCursor ? (
                <button type="button" className="panel-button quiet finder-more" onClick={() => void workspace.loadMoreLibrary()} disabled={workspace.libraryLoading}>
                  加载更多内容
                </button>
              ) : null}
              {workspace.libraryError !== '' ? <p className="rich-error" role="alert">{workspace.libraryError}</p> : null}
            </section>
            {picked ? (
              <div className="finder-picked">
                <span className="panel-eyebrow">引用内容</span>
                <strong>{pickedContent?.title ?? '这份内容'}</strong>
                <p>{pickedContent?.summary || '可以引用到当前画布，或另一块画布。'}</p>
                <button type="button" className="panel-button primary" onClick={() => void place(picked, boardId)}>引用到当前画布</button>
                <label className="panel-field">
                  其他画布
                  <select aria-label="引用到其他画布" value={targetBoard} onChange={(event) => setTargetBoard(event.target.value)}>
                    <option value="">选择画布</option>
                    {workspace.boards.filter((board) => board.id !== boardId).map((board) => (
                      <option key={board.id} value={board.id}>{board.title}</option>
                    ))}
                  </select>
                </label>
                <button type="button" className="panel-button secondary" disabled={targetBoard === ''} onClick={() => void place(picked, targetBoard)}>引用到所选画布</button>
              </div>
            ) : null}
          </div>
        )}
      </div>
      <footer className="finder-footer">
        {notice !== '' ? <p className="panel-notice" role="status">{notice}</p> : null}
        {error !== '' ? <p className="rich-error" role="alert">{error}</p> : null}
        <div className="finder-footer-actions">
          <button
            type="button"
            className="panel-button quiet"
            onClick={() => {
              void (async () => {
                const write = workspace.captureWrite();
                if (!write) return;
                const result = await api.exportBoard(boardId);
                if (!workspace.liveWrite(write)) return;
                if (!result.ok) {
                  setError(result.message);
                  return;
                }
                const title = workspace.boardSnapshot(write.boardId)?.board.title ?? '画布';
                download(`${title}.unfold.json`, JSON.stringify(result.data, null, 2));
              })();
            }}
          >
            导出 JSON
          </button>
          <button type="button" className="panel-button quiet" onClick={() => fileRef.current?.click()}>导入文件</button>
          <button
            type="button"
            className="panel-button quiet"
            onClick={() => void importText(JSON.stringify(dynamicProgrammingExample()), '动态规划示例')}
          >
            导入示例
          </button>
        </div>
        <input
          ref={fileRef}
          className="sr-only"
          type="file"
          accept="application/json,.json"
          aria-label="选择画布文件"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            void file.text().then((text) => importText(text, '这份文件'));
          }}
        />
      </footer>
    </aside>
  );
});

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function kindLabel(kind: string): string {
  if (kind === 'code') return '代码';
  if (kind === 'formula') return '公式';
  if (kind === 'image') return '图片';
  return '文本';
}

function hitKindLabel(kind: string): string {
  if (kind === 'board') return '画布';
  if (kind === 'relation') return '关系';
  return '内容';
}
