import type { Content, MaterialLink, MaterialOwnerKind } from '@unfold/dto';
import type { CanvasApi } from '../workspace/api.js';
import { blankContent, type PlaceKind } from '../workspace/create.js';
import type { ContentService } from '../workspace/content.service.js';
import type { WorkspaceService, WriteScope } from '../workspace/workspace.service.js';
import { uploadCanvasFile } from './assets.js';
import { moveMaterial } from './ordering.js';

export type ContentActions = {
  api: CanvasApi;
  workspace: WorkspaceService;
  contents: ContentService;
};

type MaterialPlan = { ids: string[] } | { error: string } | { skip: true };

export function materialIds(workspace: WorkspaceService, ownerKind: MaterialOwnerKind, ownerId: string): string[] {
  return workspace.materialIdsOf(workspace.openedId, ownerKind, ownerId);
}

function started(actions: ContentActions): { scope: WriteScope; stamp: number } | null {
  const scope = actions.workspace.captureWrite();
  if (!scope) return null;
  return { scope, stamp: actions.contents.stamp() };
}

function alive(actions: ContentActions, scope: WriteScope, stamp: number): boolean {
  return actions.workspace.liveWrite(scope) && actions.contents.stamp() === stamp;
}

/** 正文没写上就停。写上之后如果又有新输入，再交一次，不把已经接受的材料丢掉。 */
async function saveContent(
  actions: ContentActions,
  id: string,
  scope: WriteScope,
  stamp: number,
): Promise<'ok' | 'abort' | 'failed'> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const flushed = await actions.contents.flush(id);
    if (!alive(actions, scope, stamp)) return 'abort';
    if (!flushed) return 'failed';
    if (!actions.contents.dirty(id)) return 'ok';
  }
  return actions.contents.dirty(id) ? 'failed' : 'ok';
}

function ownerRevision(actions: ContentActions, scope: WriteScope, ownerKind: MaterialOwnerKind, ownerId: string): number | null {
  if (ownerKind === 'content') return actions.contents.view(ownerId)?.revision ?? null;
  return actions.workspace.boardSnapshot(scope.boardId)?.relations.find((relation) => relation.id === ownerId)?.revision
    ?? null;
}

async function refreshOwner(
  actions: ContentActions,
  scope: WriteScope,
  stamp: number,
  ownerKind: MaterialOwnerKind,
  ownerId: string,
): Promise<void> {
  if (ownerKind === 'content') {
    const detail = await actions.api.getContent(ownerId);
    if (!alive(actions, scope, stamp) || !detail.ok) return;
    actions.contents.ingest([detail.data.content], stamp);
    return;
  }
  const detail = await actions.api.getRelation(ownerId);
  if (!alive(actions, scope, stamp) || !detail.ok) return;
  actions.workspace.noteRelation(detail.data.relation, scope);
}

async function commitMaterials(
  actions: ContentActions,
  scope: WriteScope,
  stamp: number,
  ownerKind: MaterialOwnerKind,
  ownerId: string,
  plan: (current: string[]) => MaterialPlan,
  extras: readonly Content[],
): Promise<string | null> {
  if (!alive(actions, scope, stamp)) return null;
  if (ownerKind === 'content') {
    const saved = await saveContent(actions, ownerId, scope, stamp);
    if (saved === 'abort') return null;
    if (saved === 'failed') return '正文还没保存';
  }
  const decision = plan(actions.workspace.materialIdsOf(scope.boardId, ownerKind, ownerId));
  if ('skip' in decision) return null;
  if ('error' in decision) return decision.error;
  const revision = ownerRevision(actions, scope, ownerKind, ownerId);
  if (revision === null) return '还没有这份内容的修订';
  const result = ownerKind === 'content'
    ? await actions.api.putContentMaterials(ownerId, { expectedRevision: revision, materialIds: decision.ids })
    : await actions.api.putRelationMaterials(ownerId, { expectedRevision: revision, materialIds: decision.ids });
  if (!alive(actions, scope, stamp)) return null;
  if (!result.ok) {
    if (result.code === 'conflict') await refreshOwner(actions, scope, stamp, ownerKind, ownerId);
    const pending = actions.workspace.pendingMaterial(ownerKind, ownerId);
    if (pending && alive(actions, scope, stamp)) {
      actions.workspace.holdPendingMaterial({ ...pending, error: result.message });
    }
    return result.message;
  }
  const returned = 'content' in result.data ? [result.data.content] : [];
  actions.contents.ingest([...returned, ...extras], stamp);
  actions.workspace.acceptWrite(result.data.history, result.data.tombstone, scope);
  actions.workspace.rememberMaterials(ownerKind, ownerId, result.data.materials, [...returned, ...extras], scope);
  const pending = actions.workspace.pendingMaterial(ownerKind, ownerId);
  if (pending && decision.ids.includes(pending.contentId)) actions.workspace.clearPendingMaterial(ownerKind, ownerId);
  return null;
}

function enqueue(
  actions: ContentActions,
  ownerKind: MaterialOwnerKind,
  ownerId: string,
  job: (scope: WriteScope, stamp: number) => Promise<string | null>,
): Promise<string | null> {
  const begin = started(actions);
  if (!begin) return Promise.resolve(null);
  return actions.workspace.runOwner(ownerKind, ownerId, () => job(begin.scope, begin.stamp));
}

export function addMaterial(
  actions: ContentActions,
  ownerKind: MaterialOwnerKind,
  ownerId: string,
  kind: 'text' | 'code' | 'formula' | 'image',
  file?: File,
): Promise<string | null> {
  const image = file;
  return enqueue(actions, ownerKind, ownerId, async (scope, stamp) => {
    const pending = actions.workspace.pendingMaterial(ownerKind, ownerId);
    if (pending?.phase === 'link') {
      const error = await commitMaterials(
        actions,
        scope,
        stamp,
        ownerKind,
        ownerId,
        (current) => (current.includes(pending.contentId) ? { ids: current } : { ids: [...current, pending.contentId] }),
        [],
      );
      if (alive(actions, scope, stamp)) void actions.workspace.loadUnplaced();
      return error;
    }
    if (ownerKind === 'content') {
      const saved = await saveContent(actions, ownerId, scope, stamp);
      if (saved === 'abort') return null;
      if (saved === 'failed') return '正文还没保存';
    }
    const contentId = pending?.phase === 'create' ? pending.contentId : crypto.randomUUID();
    let assetId = pending?.assetId;
    if ((pending?.kind ?? kind) === 'image' && !assetId) {
      if (!image) return '先选择一张图片';
      const uploaded = await uploadCanvasFile(actions.api, image);
      if (!alive(actions, scope, stamp)) return null;
      if ('error' in uploaded) return uploaded.error;
      assetId = uploaded.id;
    }
    if (!alive(actions, scope, stamp)) return null;
    actions.workspace.holdPendingMaterial({
      ownerKind,
      ownerId,
      contentId,
      kind: pending?.kind ?? kind,
      phase: 'create',
      ...(assetId ? { assetId } : {}),
      error: '',
    });
    const placeKind: PlaceKind = (pending?.kind ?? kind) === 'text' ? 'note' : (pending?.kind ?? kind);
    const created = await actions.api.createContent(blankContent(contentId, placeKind, assetId));
    if (!alive(actions, scope, stamp)) return null;
    if (!created.ok) {
      if (created.code === 'conflict') {
        const detail = await actions.api.getContent(contentId);
        if (!alive(actions, scope, stamp)) return null;
        if (!detail.ok) {
          actions.workspace.holdPendingMaterial({
            ownerKind,
            ownerId,
            contentId,
            kind: pending?.kind ?? kind,
            phase: 'create',
            ...(assetId ? { assetId } : {}),
            error: detail.message,
          });
          return detail.message;
        }
        actions.contents.ingest([detail.data.content], stamp);
      } else {
        actions.workspace.holdPendingMaterial({
          ownerKind,
          ownerId,
          contentId,
          kind: pending?.kind ?? kind,
          phase: 'create',
          ...(assetId ? { assetId } : {}),
          error: created.message,
        });
        return created.message;
      }
    } else {
      actions.workspace.acceptWrite(created.data.history, created.data.tombstone, scope);
      actions.contents.ingest([created.data.content], stamp);
    }
    const linked = created.ok ? created.data.content : actions.contents.view(contentId);
    actions.workspace.holdPendingMaterial({
      ownerKind,
      ownerId,
      contentId,
      kind: pending?.kind ?? kind,
      phase: 'link',
      ...(assetId ? { assetId } : {}),
      error: '',
    });
    const error = await commitMaterials(
      actions,
      scope,
      stamp,
      ownerKind,
      ownerId,
      (current) => (current.includes(contentId) ? { ids: current } : { ids: [...current, contentId] }),
      linked ? [linked] : [],
    );
    if (alive(actions, scope, stamp)) void actions.workspace.loadUnplaced();
    return error;
  });
}

export function linkMaterial(
  actions: ContentActions,
  ownerKind: MaterialOwnerKind,
  ownerId: string,
  contentId: string,
): Promise<string | null> {
  return enqueue(actions, ownerKind, ownerId, async (scope, stamp) => {
    if (ownerKind === 'content' && contentId === ownerId) return '材料不能指向自己';
    const detail = await actions.api.getContent(contentId);
    if (!alive(actions, scope, stamp)) return null;
    if (!detail.ok) return detail.message;
    actions.contents.ingest([detail.data.content], stamp);
    return commitMaterials(
      actions,
      scope,
      stamp,
      ownerKind,
      ownerId,
      (current) => (current.includes(contentId) ? { error: '已经关联过了' } : { ids: [...current, contentId] }),
      [detail.data.content],
    );
  });
}

export function reorderMaterial(
  actions: ContentActions,
  ownerKind: MaterialOwnerKind,
  ownerId: string,
  contentId: string,
  direction: -1 | 1,
): Promise<string | null> {
  return enqueue(actions, ownerKind, ownerId, (scope, stamp) => commitMaterials(
    actions,
    scope,
    stamp,
    ownerKind,
    ownerId,
    (current) => {
      const next = moveMaterial(current, contentId, direction);
      return next ? { ids: next } : { skip: true };
    },
    [],
  ));
}

export function unlinkMaterial(
  actions: ContentActions,
  ownerKind: MaterialOwnerKind,
  ownerId: string,
  contentId: string,
): Promise<string | null> {
  return enqueue(actions, ownerKind, ownerId, (scope, stamp) => commitMaterials(
    actions,
    scope,
    stamp,
    ownerKind,
    ownerId,
    (current) => ({ ids: current.filter((id) => id !== contentId) }),
    [],
  ));
}

export function duplicateOwned(
  actions: ContentActions,
  sourceId: string,
): Promise<{ id: string; materials: MaterialLink[] } | { error: string } | { aborted: true }> {
  const begin = started(actions);
  if (!begin) return Promise.resolve({ aborted: true });
  return actions.workspace.runOwner('content', sourceId, async () => {
    const saved = await saveContent(actions, sourceId, begin.scope, begin.stamp);
    if (saved === 'abort') return { aborted: true };
    if (saved === 'failed') return { error: '正文还没保存' };
    const source = actions.contents.view(sourceId);
    if (!source) return { error: '找不到这份内容' };
    const id = crypto.randomUUID();
    const result = await actions.api.duplicateContent(sourceId, { id, expectedRevision: source.revision });
    if (!alive(actions, begin.scope, begin.stamp)) return { aborted: true };
    if (!result.ok) return { error: result.message };
    actions.workspace.acceptWrite(result.data.history, result.data.tombstone, begin.scope);
    actions.contents.ingest([result.data.content], begin.stamp);
    actions.workspace.rememberMaterials('content', result.data.content.id, result.data.materials, [result.data.content], begin.scope);
    return { id: result.data.content.id, materials: result.data.materials };
  });
}
