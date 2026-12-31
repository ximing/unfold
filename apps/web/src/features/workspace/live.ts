import { canvasLiveEventSchema, type CanvasLiveEvent } from '@unfold/dto';

const pullGapMs = 5000;
const coalesceMs = 200;

export type CanvasLiveHandlers = {
  clientId: string;
  onEvent: (event: CanvasLiveEvent) => void;
  onPull: () => void;
};

/** 同账号画布通知。掉线后大约每 5 秒补拉，不把旧账号的套接字留着。 */
export function startCanvasLive(handlers: CanvasLiveHandlers): () => void {
  let closed = false;
  let socket: WebSocket | null = null;
  let retryMs = 1000;
  let retryTimer = 0;
  let pullTimer = 0;
  let coalesceTimer = 0;

  const schedule = () => {
    if (closed || document.visibilityState !== 'visible') return;
    if (coalesceTimer !== 0) return;
    coalesceTimer = window.setTimeout(() => {
      coalesceTimer = 0;
      handlers.onPull();
    }, coalesceMs);
  };

  const connect = () => {
    if (closed) return;
    const url = new URL('/api/live', window.location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('client', handlers.clientId);
    const next = new WebSocket(url);
    socket = next;
    next.onopen = () => {
      retryMs = 1000;
      schedule();
    };
    next.onmessage = (event) => {
      let body: unknown;
      try {
        body = JSON.parse(String(event.data));
      } catch {
        return;
      }
      const parsed = canvasLiveEventSchema.safeParse(body);
      if (!parsed.success) {
        schedule();
        return;
      }
      if (parsed.data.clientId === handlers.clientId) return;
      handlers.onEvent(parsed.data);
    };
    next.onclose = () => {
      if (closed || socket !== next) return;
      retryTimer = window.setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, 15000);
      schedule();
    };
  };

  connect();
  pullTimer = window.setInterval(schedule, pullGapMs);
  const onVisible = () => {
    if (document.visibilityState === 'visible') schedule();
  };
  document.addEventListener('visibilitychange', onVisible);

  return () => {
    closed = true;
    window.clearTimeout(retryTimer);
    window.clearTimeout(coalesceTimer);
    window.clearInterval(pullTimer);
    document.removeEventListener('visibilitychange', onVisible);
    socket?.close();
    socket = null;
  };
}
