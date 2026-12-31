import type { BoardItem, BoardRefItem, Content, DomainOperation, KnowledgeRelation, MaterialLink, ResourceRevision } from '@unfold/dto';
import { canvasMessages, defaultBoardAppearance } from '@unfold/dto';
import { applyBoardCommand, exciseContentDisplays, exciseDisplay, materializeContent } from './board-command.js';
import { cloneData } from './clone.js';
import { canonicalJson } from './json.js';
import { inspectContentMaterials } from './materials.js';
import { deriveRichPlain, payloadAssetIds, payloadIssue } from './plain.js';
import { accountPatch } from './snapshot.js';
import type { ApplyContext, ApplyResult, CanvasAccount, CoreIssue } from './types.js';
import { contentUsageOf } from './usage.js';
import { validateBoard } from './validate.js';

export function applyDomainOperation(account: CanvasAccount, operation: DomainOperation, ctx: ApplyContext & { boardId?: string }): ApplyResult {
  if (isBoardCommand(operation)) {
    if (!ctx.boardId) return failure(canvasMessages.dangling);
    return applyBoardCommand(account, ctx.boardId, operation, ctx);
  }
  const next = cloneData(account);
  const applied = applyAccount(next, operation, ctx);
  if (!applied.ok) return applied;
  return {
    ok: true,
    account: next,
    inverse: applied.inverse,
    resources: applied.resources,
    label: applied.label,
    patch: accountPatch(account, next),
    snapshot: null,
  };
}

function applyAccount(
  account: CanvasAccount,
  operation: Exclude<DomainOperation, { type: BoardCommandType }>,
  ctx: ApplyContext,
): { ok: true; inverse: DomainOperation; resources: ResourceRevision[]; label: string } | { ok: false; issues: CoreIssue[] } {
  switch (operation.type) {
    case 'create_content':
      return createContent(account, operation, ctx);
    case 'patch_content':
      return patchContent(account, operation, ctx);
    case 'delete_content':
      return deleteContent(account, operation, ctx);
    case 'put_content_materials':
      return putMaterials(account, 'content', operation.contentId, operation.expectedRevision, operation.materialIds, ctx);
    case 'duplicate_content':
      return duplicateContent(account, operation, ctx);
    case 'create_relation':
      return createRelation(account, operation, ctx);
    case 'patch_relation':
      return patchRelation(account, operation, ctx);
    case 'delete_relation':
      return deleteRelation(account, operation, ctx);
    case 'put_relation_materials':
      return putMaterials(account, 'relation', operation.relationId, operation.expectedRevision, operation.materialIds, ctx);
    case 'restore_deleted_content':
      return restoreContent(account, operation, ctx);
    case 'restore_deleted_relation':
      return restoreRelation(account, operation, ctx);
    case 'create_board':
      return createBoard(account, operation, ctx);
    case 'patch_board':
      return patchBoard(account, operation, ctx);
    case 'delete_board':
      return deleteBoard(account, operation, ctx);
    case 'restore_deleted_board':
      return restoreBoard(account, operation, ctx);
    default:
      return failure(canvasMessages.invalidBody);
  }
}

type BoardCommandType =
  | 'create_content_and_place'
  | 'place_content'
  | 'move_resize'
  | 'group'
  | 'dissolve_region'
  | 'add_mindmap_item'
  | 'reparent_mindmap'
  | 'join_mindmap'
  | 'detach_mindmap'
  | 'set_collapsed'
  | 'remove_items'
  | 'place_board_ref'
  | 'set_relation_view'
  | 'clear_relation_view'
  | 'set_item_presentation'
  | 'update_region'
  | 'revert_created_content'
  | 'restore_items'
  | 'restore_grouped_region'
  | 'restore_item_fields'
  | 'revert_items';

function isBoardCommand(operation: DomainOperation): operation is Extract<DomainOperation, { type: BoardCommandType }> {
  return boardTypes.has(operation.type);
}

const boardTypes = new Set<string>([
  'create_content_and_place',
  'place_content',
  'move_resize',
  'group',
  'dissolve_region',
  'add_mindmap_item',
  'reparent_mindmap',
  'join_mindmap',
  'detach_mindmap',
  'set_collapsed',
  'remove_items',
  'place_board_ref',
  'set_relation_view',
  'clear_relation_view',
  'set_item_presentation',
  'update_region',
  'revert_created_content',
  'restore_items',
  'restore_grouped_region',
  'restore_item_fields',
  'revert_items',
]);

function createContent(account: CanvasAccount, operation: Extract<DomainOperation, { type: 'create_content' }>, ctx: ApplyContext) {
  if (account.contents.some((content) => content.id === operation.content.id)) return failure(canvasMessages.duplicateId, 'conflict');
  const created = materializeContent(operation.content, ctx);
  if (!created.ok) return created;
  account.contents.push(created.content);
  return {
    ok: true as const,
    inverse: {
      type: 'delete_content' as const,
      contentId: created.content.id,
      expectedRevision: 1,
      fingerprint: contentUsageOf(account, created.content.id).fingerprint,
    },
    resources: [{ kind: 'content' as const, id: created.content.id, before: null, after: 1 }],
    label: '新建内容',
  };
}

function patchContent(account: CanvasAccount, operation: Extract<DomainOperation, { type: 'patch_content' }>, ctx: ApplyContext) {
  const content = account.contents.find((item) => item.id === operation.contentId);
  if (!content) return failure(canvasMessages.notFound, 'not_found');
  if (content.revision !== operation.expectedRevision) return failure(canvasMessages.contentRevision, 'conflict');
  if (operation.payload && !payloadMatches(content, operation.payload)) return failure(canvasMessages.invalidBody);
  const size = operation.payload ? payloadIssue(operation.payload) : null;
  if (size) return { ok: false as const, issues: [size] };
  if (operation.payload && ctx.assetIds) {
    const ids = content.kind === 'text' && 'doc' in operation.payload ? payloadAssetIds({ ...content, payload: operation.payload }) : content.kind === 'image' && 'assetId' in operation.payload ? [operation.payload.assetId] : [];
    if (ids.some((id) => !ctx.assetIds?.has(id))) return failure(canvasMessages.dangling);
  }
  const inverse = {
    type: 'patch_content' as const,
    contentId: content.id,
    expectedRevision: content.revision + 1,
    ...(operation.title !== undefined ? { title: content.title } : {}),
    ...(operation.summary !== undefined ? { summary: content.summary } : {}),
    ...(operation.payload !== undefined ? { payload: writePayload(content) } : {}),
    ...(operation.presentation !== undefined ? { presentation: templateState(content) } : {}),
  };
  const updated = applyPatch(content, operation, ctx.now);
  account.contents = account.contents.map((item) => (item.id === content.id ? updated : item));
  return {
    ok: true as const,
    inverse,
    resources: [{ kind: 'content' as const, id: content.id, before: content.revision, after: content.revision + 1 }],
    label: '编辑内容',
  };
}

function deleteContent(account: CanvasAccount, operation: Extract<DomainOperation, { type: 'delete_content' }>, ctx: ApplyContext) {
  const content = account.contents.find((item) => item.id === operation.contentId);
  if (!content) return failure(canvasMessages.notFound, 'not_found');
  if (content.revision !== operation.expectedRevision) return failure(canvasMessages.contentRevision, 'conflict');
  const usage = contentUsageOf(account, content.id);
  if (usage.fingerprint !== operation.fingerprint) return failure(canvasMessages.usageChanged, 'conflict');
  const beforeItems = cloneData(account.items);
  const removedRelations = account.relations.filter((relation) => relation.fromContentId === content.id || relation.toContentId === content.id);
  const relationIds = new Set(removedRelations.map((relation) => relation.id));
  const removedViews = account.relationViews.filter((view) => relationIds.has(view.relationId));
  const removedMaterials = account.materials.filter(
    (link) =>
      (link.ownerKind === 'content' && (link.ownerId === content.id || link.contentId === content.id)) ||
      (link.ownerKind === 'relation' && relationIds.has(link.ownerId)),
  );
  const excised = exciseContentDisplays(account, content.id);
  if (excised) return { ok: false as const, issues: [excised] };
  account.contents = account.contents.filter((item) => item.id !== content.id);
  account.items = account.items.filter((item) => !(item.kind === 'content' && item.contentId === content.id));
  account.relations = account.relations.filter((relation) => !relationIds.has(relation.id));
  account.relationViews = account.relationViews.filter((view) => !relationIds.has(view.relationId));
  account.materials = account.materials.filter((link) => !removedMaterials.some((removed) => materialKey(removed) === materialKey(link)));
  const restoreItems = changedItems(beforeItems, account.items);
  const affected = new Set(restoreItems.map((item) => item.boardId));
  for (const view of removedViews) affected.add(view.boardId);
  const boards = [...affected].map((id) => {
    const board = account.boards.find((item) => item.id === id);
    return { id, expectedRevision: (board?.revision ?? 0) + 1 };
  });
  for (const boardId of affected) bump(account, boardId, ctx.now);
  return {
    ok: true as const,
    inverse: {
      type: 'restore_deleted_content' as const,
      content,
      items: restoreItems,
      relations: removedRelations,
      relationViews: removedViews,
      materials: removedMaterials,
      boards,
    },
    resources: [
      { kind: 'content' as const, id: content.id, before: content.revision, after: null },
      ...removedRelations.map((relation) => ({ kind: 'relation' as const, id: relation.id, before: relation.revision, after: null })),
      ...[...affected].map((id) => {
        const board = account.boards.find((item) => item.id === id);
        return { kind: 'board' as const, id, before: (board?.revision ?? 1) - 1, after: board?.revision ?? null };
      }),
    ],
    label: '删除内容',
  };
}

function restoreContent(account: CanvasAccount, operation: Extract<DomainOperation, { type: 'restore_deleted_content' }>, ctx: ApplyContext) {
  if (account.contents.some((content) => content.id === operation.content.id)) return failure(canvasMessages.duplicateId, 'conflict');
  for (const expected of operation.boards) {
    const board = account.boards.find((item) => item.id === expected.id);
    if (!board || board.revision !== expected.expectedRevision) return failure(canvasMessages.boardRevision, 'conflict');
  }
  if (operation.relations.some((relation) => account.relations.some((current) => current.id === relation.id))) {
    return failure(canvasMessages.duplicateId, 'conflict');
  }
  if (
    operation.relations.some((relation) =>
      account.relations.some(
        (current) =>
          current.fromContentId === relation.fromContentId && current.toContentId === relation.toContentId && current.label === relation.label,
      ),
    )
  ) {
    return failure(canvasMessages.duplicateRelation, 'conflict');
  }
  account.contents.push({ ...operation.content, revision: operation.content.revision + 1, updatedAt: ctx.now });
  for (const item of operation.items) {
    const index = account.items.findIndex((current) => current.id === item.id);
    if (index < 0) {
      account.items.push(item);
      continue;
    }
    const current = account.items[index];
    if (!current || current.boardId !== item.boardId) return failure(canvasMessages.crossBoard);
    account.items[index] = item;
  }
  account.relations.push(...operation.relations.map((relation) => ({ ...relation, revision: relation.revision + 1, updatedAt: ctx.now })));
  account.relationViews.push(...operation.relationViews);
  account.materials.push(...operation.materials);
  for (const boardId of new Set(operation.boards.map((board) => board.id))) {
    const issues = validateBoard(account, boardId);
    if (issues.length) return { ok: false as const, issues };
  }
  for (const expected of operation.boards) bump(account, expected.id, ctx.now);
  return {
    ok: true as const,
    inverse: {
      type: 'delete_content' as const,
      contentId: operation.content.id,
      expectedRevision: operation.content.revision + 1,
      fingerprint: contentUsageOf(account, operation.content.id).fingerprint,
    },
    resources: [
      { kind: 'content' as const, id: operation.content.id, before: null, after: operation.content.revision + 1 },
      ...operation.relations.map((relation) => ({ kind: 'relation' as const, id: relation.id, before: null, after: relation.revision + 1 })),
      ...operation.boards.map((board) => ({ kind: 'board' as const, id: board.id, before: board.expectedRevision, after: board.expectedRevision + 1 })),
    ],
    label: '恢复内容',
  };
}

function createBoard(account: CanvasAccount, operation: Extract<DomainOperation, { type: 'create_board' }>, ctx: ApplyContext) {
  if (account.boards.some((board) => board.id === operation.id)) return failure(canvasMessages.duplicateId, 'conflict');
  const board = {
    id: operation.id,
    title: operation.title,
    revision: 1,
    appearance: operation.appearance ?? defaultBoardAppearance,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  account.boards.push(board);
  return {
    ok: true as const,
    inverse: { type: 'delete_board' as const, boardId: board.id, expectedRevision: 1 },
    resources: [{ kind: 'board' as const, id: board.id, before: null, after: 1 }],
    label: '新建画布',
  };
}

function patchBoard(account: CanvasAccount, operation: Extract<DomainOperation, { type: 'patch_board' }>, ctx: ApplyContext) {
  const board = account.boards.find((item) => item.id === operation.boardId);
  if (!board) return failure(canvasMessages.notFound, 'not_found');
  if (board.revision !== operation.expectedRevision) return failure(canvasMessages.boardRevision, 'conflict');
  if (operation.title === undefined && operation.appearance === undefined) return failure(canvasMessages.emptyPatch);
  account.boards = account.boards.map((item) =>
    item.id === board.id
      ? {
          ...item,
          title: operation.title ?? item.title,
          appearance: operation.appearance ?? item.appearance,
          revision: item.revision + 1,
          updatedAt: ctx.now,
        }
      : item,
  );
  return {
    ok: true as const,
    inverse: {
      type: 'patch_board' as const,
      boardId: board.id,
      expectedRevision: board.revision + 1,
      ...(operation.title !== undefined ? { title: board.title } : {}),
      ...(operation.appearance !== undefined ? { appearance: board.appearance } : {}),
    },
    resources: [{ kind: 'board' as const, id: board.id, before: board.revision, after: board.revision + 1 }],
    label: '编辑画布',
  };
}

function deleteBoard(account: CanvasAccount, operation: Extract<DomainOperation, { type: 'delete_board' }>, ctx: ApplyContext) {
  const board = account.boards.find((item) => item.id === operation.boardId);
  if (!board) return failure(canvasMessages.notFound, 'not_found');
  if (board.revision !== operation.expectedRevision) return failure(canvasMessages.boardRevision, 'conflict');
  const beforeItems = cloneData(account.items);
  const boardItems = beforeItems.filter((item) => item.boardId === board.id);
  const references = beforeItems.filter(
    (item): item is BoardRefItem => item.kind === 'board_ref' && item.targetBoardId === board.id && item.boardId !== board.id,
  );
  const relationViews = cloneData(account.relationViews.filter((view) => view.boardId === board.id));
  for (const reference of references) {
    const issue = exciseDisplay(account, reference.id);
    if (issue) return { ok: false as const, issues: [issue] };
  }
  const referenceIds = new Set(references.map((item) => item.id));
  const boardItemIds = new Set(boardItems.map((item) => item.id));
  account.boards = account.boards.filter((item) => item.id !== board.id);
  account.items = account.items.filter((item) => !boardItemIds.has(item.id) && !referenceIds.has(item.id));
  account.relationViews = account.relationViews.filter((view) => view.boardId !== board.id);
  const changedItems = beforeItems.filter((item) => {
    if (referenceIds.has(item.id) || boardItemIds.has(item.id)) return false;
    const current = account.items.find((candidate) => candidate.id === item.id);
    return current !== undefined && canonicalJson(current) !== canonicalJson(item);
  });
  const removedItems = beforeItems.filter((item) => {
    if (referenceIds.has(item.id) || boardItemIds.has(item.id)) return false;
    return !account.items.some((candidate) => candidate.id === item.id);
  });
  const affected = [...new Set([...references, ...changedItems, ...removedItems].map((item) => item.boardId))].sort();
  for (const boardId of affected) {
    const issues = validateBoard(account, boardId);
    if (issues.length) return { ok: false as const, issues };
  }
  const boards = affected.map((id) => ({ id, expectedRevision: (account.boards.find((item) => item.id === id)?.revision ?? 0) + 1 }));
  for (const boardId of affected) bump(account, boardId, ctx.now);
  return {
    ok: true as const,
    inverse: {
      type: 'restore_deleted_board' as const,
      board,
      items: boardItems,
      relationViews,
      references,
      removedItems,
      changedItems,
      boards,
    },
    resources: [
      { kind: 'board' as const, id: board.id, before: board.revision, after: null },
      ...affected.map((id) => {
        const current = account.boards.find((item) => item.id === id);
        return { kind: 'board' as const, id, before: (current?.revision ?? 1) - 1, after: current?.revision ?? null };
      }),
    ],
    label: '删除画布',
  };
}

function restoreBoard(account: CanvasAccount, operation: Extract<DomainOperation, { type: 'restore_deleted_board' }>, ctx: ApplyContext) {
  const boardId = operation.board.id;
  if (account.boards.some((item) => item.id === boardId)) return failure(canvasMessages.duplicateId, 'conflict');
  for (const expected of operation.boards) {
    if (expected.id === boardId) return failure(canvasMessages.invalidBody);
    const current = account.boards.find((item) => item.id === expected.id);
    if (!current || current.revision !== expected.expectedRevision) return failure(canvasMessages.boardRevision, 'conflict');
  }
  if (operation.items.some((item) => item.boardId !== boardId)) return failure(canvasMessages.crossBoard);
  if (operation.relationViews.some((view) => view.boardId !== boardId)) return failure(canvasMessages.crossBoard);
  if (operation.references.some((item) => item.targetBoardId !== boardId || item.boardId === boardId)) return failure(canvasMessages.crossBoard);
  if ([...operation.removedItems, ...operation.changedItems].some((item) => item.boardId === boardId)) return failure(canvasMessages.crossBoard);
  const planted = [...operation.items, ...operation.references, ...operation.removedItems];
  if (planted.some((item) => account.items.some((current) => current.id === item.id))) return failure(canvasMessages.duplicateId, 'conflict');
  if (
    operation.relationViews.some((view) =>
      account.relationViews.some((current) => current.boardId === view.boardId && current.relationId === view.relationId),
    )
  ) {
    return failure(canvasMessages.duplicateId, 'conflict');
  }
  const replacements = new Map(operation.changedItems.map((item) => [item.id, item]));
  if ([...replacements.values()].some((item) => !account.items.some((current) => current.id === item.id && current.boardId === item.boardId))) {
    return failure(canvasMessages.dangling);
  }
  account.boards.push({ ...operation.board, revision: operation.board.revision + 1, updatedAt: ctx.now });
  account.items = account.items.map((item) => replacements.get(item.id) ?? item);
  account.items.push(...operation.removedItems, ...operation.references, ...operation.items);
  account.relationViews.push(...operation.relationViews);
  for (const id of [boardId, ...operation.boards.map((item) => item.id)]) {
    const issues = validateBoard(account, id);
    if (issues.length) return { ok: false as const, issues };
  }
  for (const expected of operation.boards) bump(account, expected.id, ctx.now);
  return {
    ok: true as const,
    inverse: { type: 'delete_board' as const, boardId, expectedRevision: operation.board.revision + 1 },
    resources: [
      { kind: 'board' as const, id: boardId, before: null, after: operation.board.revision + 1 },
      ...operation.boards.map((item) => ({
        kind: 'board' as const,
        id: item.id,
        before: item.expectedRevision,
        after: item.expectedRevision + 1,
      })),
    ],
    label: '恢复画布',
  };
}

function duplicateContent(account: CanvasAccount, operation: Extract<DomainOperation, { type: 'duplicate_content' }>, ctx: ApplyContext) {
  const source = account.contents.find((content) => content.id === operation.sourceId);
  if (!source) return failure(canvasMessages.notFound, 'not_found');
  if (source.revision !== operation.expectedRevision) return failure(canvasMessages.contentRevision, 'conflict');
  if (account.contents.some((content) => content.id === operation.id)) return failure(canvasMessages.duplicateId, 'conflict');
  const copy: Content = { ...source, id: operation.id, revision: 1, createdAt: ctx.now, updatedAt: ctx.now };
  const materials = account.materials
    .filter((link) => link.ownerKind === 'content' && link.ownerId === source.id)
    .map((link) => ({ ...link, ownerId: copy.id }));
  account.contents.push(copy);
  account.materials.push(...materials);
  return {
    ok: true as const,
    inverse: {
      type: 'delete_content' as const,
      contentId: copy.id,
      expectedRevision: 1,
      fingerprint: contentUsageOf({ ...account }, copy.id).fingerprint,
    },
    resources: [{ kind: 'content' as const, id: copy.id, before: null, after: 1 }],
    label: '复制内容',
  };
}

function createRelation(account: CanvasAccount, operation: Extract<DomainOperation, { type: 'create_relation' }>, ctx: ApplyContext) {
  if (operation.fromContentId === operation.toContentId) return failure(canvasMessages.selfRelation);
  if (!account.contents.some((content) => content.id === operation.fromContentId) || !account.contents.some((content) => content.id === operation.toContentId)) {
    return failure(canvasMessages.notFound, 'not_found');
  }
  if (account.relations.some((relation) => relation.id === operation.id)) return failure(canvasMessages.duplicateId, 'conflict');
  if (
    account.relations.some(
      (relation) =>
        relation.fromContentId === operation.fromContentId &&
        relation.toContentId === operation.toContentId &&
        relation.label === operation.label,
    )
  ) {
    return failure(canvasMessages.duplicateRelation, 'conflict');
  }
  const relation: KnowledgeRelation = {
    id: operation.id,
    fromContentId: operation.fromContentId,
    toContentId: operation.toContentId,
    label: operation.label,
    description: operation.description,
    revision: 1,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  const resources: ResourceRevision[] = [{ kind: 'relation', id: relation.id, before: null, after: 1 }];
  if (operation.board) {
    const board = account.boards.find((item) => item.id === operation.board?.boardId);
    if (!board) return failure(canvasMessages.notFound, 'not_found');
    if (board.revision !== operation.board.expectedRevision) return failure(canvasMessages.boardRevision, 'conflict');
    const items = account.items.filter((item) => item.boardId === board.id);
    if (!endpointOk(items, operation.board.fromItemId, relation.fromContentId) || !endpointOk(items, operation.board.toItemId, relation.toContentId)) {
      return failure(canvasMessages.wrongEndpoint);
    }
    account.relationViews.push({
      boardId: board.id,
      relationId: relation.id,
      fromItemId: operation.board.fromItemId,
      toItemId: operation.board.toItemId,
      hidden: operation.board.hidden,
      appearance: operation.board.appearance,
    });
    bump(account, board.id, ctx.now);
    resources.push({ kind: 'board', id: board.id, before: board.revision, after: board.revision + 1 });
  }
  account.relations.push(relation);
  return {
    ok: true as const,
    inverse: { type: 'delete_relation' as const, relationId: relation.id, expectedRevision: 1 },
    resources,
    label: '新建关系',
  };
}

function patchRelation(account: CanvasAccount, operation: Extract<DomainOperation, { type: 'patch_relation' }>, ctx: ApplyContext) {
  const relation = account.relations.find((item) => item.id === operation.relationId);
  if (!relation) return failure(canvasMessages.notFound, 'not_found');
  if (relation.revision !== operation.expectedRevision) return failure(canvasMessages.relationRevision, 'conflict');
  const label = operation.label ?? relation.label;
  const description = operation.description ?? relation.description;
  if (
    account.relations.some(
      (item) => item.id !== relation.id && item.fromContentId === relation.fromContentId && item.toContentId === relation.toContentId && item.label === label,
    )
  ) {
    return failure(canvasMessages.duplicateRelation, 'conflict');
  }
  account.relations = account.relations.map((item) =>
    item.id === relation.id ? { ...item, label, description, revision: item.revision + 1, updatedAt: ctx.now } : item,
  );
  return {
    ok: true as const,
    inverse: {
      type: 'patch_relation' as const,
      relationId: relation.id,
      expectedRevision: relation.revision + 1,
      ...(operation.label !== undefined ? { label: relation.label } : {}),
      ...(operation.description !== undefined ? { description: relation.description } : {}),
    },
    resources: [{ kind: 'relation' as const, id: relation.id, before: relation.revision, after: relation.revision + 1 }],
    label: '编辑关系',
  };
}

function deleteRelation(account: CanvasAccount, operation: Extract<DomainOperation, { type: 'delete_relation' }>, ctx: ApplyContext) {
  const relation = account.relations.find((item) => item.id === operation.relationId);
  if (!relation) return failure(canvasMessages.notFound, 'not_found');
  if (relation.revision !== operation.expectedRevision) return failure(canvasMessages.relationRevision, 'conflict');
  const views = account.relationViews.filter((view) => view.relationId === relation.id);
  const materials = account.materials.filter((link) => link.ownerKind === 'relation' && link.ownerId === relation.id);
  const boards = [...new Set(views.map((view) => view.boardId))].map((id) => ({ id, expectedRevision: (account.boards.find((board) => board.id === id)?.revision ?? 0) + 1 }));
  account.relations = account.relations.filter((item) => item.id !== relation.id);
  account.relationViews = account.relationViews.filter((view) => view.relationId !== relation.id);
  account.materials = account.materials.filter((link) => !(link.ownerKind === 'relation' && link.ownerId === relation.id));
  for (const board of boards) bump(account, board.id, ctx.now);
  return {
    ok: true as const,
    inverse: { type: 'restore_deleted_relation' as const, relation, relationViews: views, materials, boards },
    resources: [
      { kind: 'relation' as const, id: relation.id, before: relation.revision, after: null },
      ...boards.map((board) => ({ kind: 'board' as const, id: board.id, before: board.expectedRevision - 1, after: board.expectedRevision })),
    ],
    label: '删除关系',
  };
}

function restoreRelation(account: CanvasAccount, operation: Extract<DomainOperation, { type: 'restore_deleted_relation' }>, ctx: ApplyContext) {
  if (account.relations.some((relation) => relation.id === operation.relation.id)) return failure(canvasMessages.duplicateId, 'conflict');
  for (const expected of operation.boards) {
    const board = account.boards.find((item) => item.id === expected.id);
    if (!board || board.revision !== expected.expectedRevision) return failure(canvasMessages.boardRevision, 'conflict');
  }
  account.relations.push({ ...operation.relation, revision: operation.relation.revision + 1, updatedAt: ctx.now });
  account.relationViews.push(...operation.relationViews);
  account.materials.push(...operation.materials);
  for (const board of operation.boards) bump(account, board.id, ctx.now);
  return {
    ok: true as const,
    inverse: { type: 'delete_relation' as const, relationId: operation.relation.id, expectedRevision: operation.relation.revision + 1 },
    resources: [
      { kind: 'relation' as const, id: operation.relation.id, before: null, after: operation.relation.revision + 1 },
      ...operation.boards.map((board) => ({ kind: 'board' as const, id: board.id, before: board.expectedRevision, after: board.expectedRevision + 1 })),
    ],
    label: '恢复关系',
  };
}

function putMaterials(
  account: CanvasAccount,
  ownerKind: 'content' | 'relation',
  ownerId: string,
  expectedRevision: number,
  materialIds: string[],
  ctx: ApplyContext,
) {
  const owner = ownerKind === 'content' ? account.contents.find((item) => item.id === ownerId) : account.relations.find((item) => item.id === ownerId);
  if (!owner) return failure(canvasMessages.notFound, 'not_found');
  if (owner.revision !== expectedRevision) {
    return failure(ownerKind === 'content' ? canvasMessages.contentRevision : canvasMessages.relationRevision, 'conflict');
  }
  if (materialIds.some((id) => !account.contents.some((content) => content.id === id))) return failure(canvasMessages.notFound, 'not_found');
  if (ownerKind === 'content') {
    const edges = account.materials.filter((link) => link.ownerKind === 'content').map((link) => ({ ownerId: link.ownerId, contentId: link.contentId }));
    const checked = inspectContentMaterials(edges, ownerId, materialIds);
    if (!checked.ok) return { ok: false as const, issues: [checked.issue] };
  } else if (new Set(materialIds).size !== materialIds.length) {
    return failure(canvasMessages.materialDuplicate);
  }
  const previous = account.materials.filter((link) => link.ownerKind === ownerKind && link.ownerId === ownerId).sort((left, right) => left.order - right.order);
  account.materials = [
    ...account.materials.filter((link) => !(link.ownerKind === ownerKind && link.ownerId === ownerId)),
    ...materialIds.map((contentId, order) => ({ ownerKind, ownerId, contentId, order })),
  ];
  bumpOwner(account, ownerKind, ownerId, ctx.now);
  const inverse =
    ownerKind === 'content'
      ? { type: 'put_content_materials' as const, contentId: ownerId, expectedRevision: expectedRevision + 1, materialIds: previous.map((link) => link.contentId) }
      : { type: 'put_relation_materials' as const, relationId: ownerId, expectedRevision: expectedRevision + 1, materialIds: previous.map((link) => link.contentId) };
  return {
    ok: true as const,
    inverse,
    resources: [{ kind: ownerKind, id: ownerId, before: expectedRevision, after: expectedRevision + 1 }],
    label: '材料',
  };
}

function applyPatch(content: Content, operation: Extract<DomainOperation, { type: 'patch_content' }>, now: string): Content {
  const presentation = operation.presentation ?? { template: content.template, attributes: content.attributes };
  const payload = operation.payload
    ? content.kind === 'text' && 'doc' in operation.payload
      ? { doc: operation.payload.doc, plain: deriveRichPlain(operation.payload.doc) }
      : operation.payload
    : content.payload;
  return {
    ...content,
    title: operation.title ?? content.title,
    summary: operation.summary ?? content.summary,
    template: presentation.template,
    attributes: presentation.attributes,
    payload,
    revision: content.revision + 1,
    updatedAt: now,
  } as Content;
}

function templateState(content: Content): NonNullable<Extract<DomainOperation, { type: 'patch_content' }>['presentation']> {
  switch (content.template) {
    case 'person':
      return { template: 'person', attributes: content.attributes };
    case 'event':
      return { template: 'event', attributes: content.attributes };
    case 'place':
      return { template: 'place', attributes: content.attributes };
    case 'period':
      return { template: 'period', attributes: content.attributes };
    case 'group':
      return { template: 'group', attributes: content.attributes };
    default:
      return { template: null, attributes: {} };
  }
}

function writePayload(content: Content): Extract<DomainOperation, { type: 'patch_content' }>['payload'] {
  if (content.kind === 'text') return { doc: content.payload.doc };
  return content.payload;
}

function payloadMatches(content: Content, payload: NonNullable<Extract<DomainOperation, { type: 'patch_content' }>['payload']>): boolean {
  if (content.kind === 'text') return 'doc' in payload;
  if (content.kind === 'code') return 'source' in payload;
  if (content.kind === 'formula') return 'latex' in payload && !('source' in payload);
  return 'assetId' in payload;
}

function bump(account: CanvasAccount, boardId: string, now: string) {
  account.boards = account.boards.map((board) => (board.id === boardId ? { ...board, revision: board.revision + 1, updatedAt: now } : board));
}

function bumpOwner(account: CanvasAccount, ownerKind: 'content' | 'relation', ownerId: string, now: string) {
  if (ownerKind === 'content') {
    account.contents = account.contents.map((content) => (content.id === ownerId ? { ...content, revision: content.revision + 1, updatedAt: now } : content));
    return;
  }
  account.relations = account.relations.map((relation) => (relation.id === ownerId ? { ...relation, revision: relation.revision + 1, updatedAt: now } : relation));
}

function materialKey(link: MaterialLink): string {
  return `${link.ownerKind}:${link.ownerId}:${link.contentId}`;
}

function changedItems(before: readonly BoardItem[], after: readonly BoardItem[]): BoardItem[] {
  const afterById = new Map(after.map((item) => [item.id, item]));
  return before.filter((item) => canonicalJson(afterById.get(item.id)) !== canonicalJson(item));
}

function endpointOk(items: CanvasAccount['items'], itemId: string | null, contentId: string): boolean {
  if (itemId === null) return true;
  const item = items.find((candidate) => candidate.id === itemId);
  return item?.kind === 'content' && item.contentId === contentId;
}

function failure(message: string, code: CoreIssue['code'] = 'invalid') {
  return { ok: false as const, issues: [{ code, message }] };
}
