import { bindServices, observer, useService } from '@rabjs/react';
import { useEffect } from 'react';
import { Navigate, Outlet } from 'react-router';
import { setRichAssetHref } from '../cards/rich/rich-image.js';
import '../content/install.js';
import { SessionService } from '../session/session.service.js';
import '../shell/shell.css';
import { canvasAssetUrl } from './api.js';
import { ContentService } from './content.service.js';
import { WorkspaceService } from './workspace.service.js';

const CanvasShellView = observer(function CanvasShellView() {
  const session = useService(SessionService);
  const workspace = useService(WorkspaceService);
  const contents = useService(ContentService);

  useEffect(() => {
    setRichAssetHref(canvasAssetUrl);
    return () => setRichAssetHref(null);
  }, []);

  useEffect(() => {
    void (async () => {
      if (!session.username) await session.restore();
    })();
  }, [session]);

  useEffect(() => {
    workspace.attach(session.username, contents);
    if (!session.username) return;
    return workspace.listen();
  }, [contents, session.username, workspace]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      void workspace.flushShortcut();
    };
    const onLeave = (event: BeforeUnloadEvent) => {
      if (!workspace.leaveBlocked()) return;
      void workspace.flushShortcut();
      event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('beforeunload', onLeave);
    };
  }, [workspace]);

  if (session.ready && !session.username) return <Navigate to="/login" replace />;
  return <Outlet />;
});

export const CanvasShell = bindServices(CanvasShellView, [WorkspaceService, ContentService]);
