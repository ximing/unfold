import type {
  Board,
  BoardCommand,
  BoardItem,
  Content,
  ContentCreate,
  ContentItem,
  ContentItemDraft,
  DomainOperation,
  RegionItem,
  ResourceRevision,
} from '@unfold/dto';
import { canvasMessages } from '@unfold/dto';
import { cloneData } from './clone.js';
import { absolutePosition, groupFrame } from './geometry.js';
import { canonicalJson } from './json.js';
import { descendantIds, layoutMindmap, MINDMAP_LAYOUT } from './mindmap.js';
import { deriveRichPlain, payloadAssetIds, payloadIssue } from './plain.js';
import { endpointMatches } from './projection.js';
import { diffPatch } from './snapshot.js';
import type { ApplyContext, BoardCommandResult, CanvasAccount, CoreIssue } from './types.js';
import { contentUsageOf } from './usage.js';
import { validateBoard } from './validate.js';
import { boardSnapshot } from './snapshot.js';

type Step = { ok: true; label: string } | { ok: false; issues: CoreIssue[] };

export function applyBoardCommand(account: CanvasAccount, boardId: string, command: BoardCommand, ctx: ApplyContext): BoardCommandResult | { ok: false; issues: CoreIssue[] } {
  const board = account.boards.find((item) => item.id === boardId);
  if (!board) return failure(canvasMessages.notFound, 'not_found');
  if (ctx.expectedBoardRevision !== undefined && board.revision !== ctx.expectedBoardRevision) {
    return failure(canvasMessages.boardRevision, 'conflict');
  }
  const next = cloneData(account);
  const mutated = mutate(next, boardId, command, ctx);
  if (!mutated.ok) return mutated;
  const issues = validateBoard(next, boardId);
  if (issues.length) return { ok: false, issues };
  const shot = boardSnapshot(next, boardId);
  if (!shot.ok) return shot;
  const resources = resourcesFor(board, command);
  return {
    ok: true,
    account: next,
    inverse: inverseFor(account, next, boardId, command),
    resources,
    label: mutated.label,
    patch: diffPatch(account, next, boardId),
    snapshot: shot.snapshot,
  };
}

function mutate(account: CanvasAccount, boardId: string, command: BoardCommand, ctx: ApplyContext): { ok: true; label: string } | { ok: false; issues: CoreIssue[] } {
  switch (command.type) {
    case 'create_content_and_place':
      return placeNew(account, boardId, command.content, command.item, ctx, '新建并放置');
    case 'add_mindmap_item':
      return addMindmap(account, boardId, command, ctx);
    case 'place_content':
      return placeExisting(account, boardId, command.item, ctx, '放置内容');
    case 'place_board_ref':
      return placeRef(account, boardId, command, ctx);
    case 'move_resize':
      return moveResize(account, boardId, command, ctx);
    case 'group':
      return groupItems(account, boardId, command, ctx);
    case 'dissolve_region':
      return dissolve(account, boardId, command.regionId, command.placements, ctx, '解散分组');
    case 'reparent_mindmap':
      return reparent(account, boardId, command, ctx);
    case 'join_mindmap':
      return join(account, boardId, command, ctx);
    case 'detach_mindmap':
      return detach(account, boardId, command.itemId, ctx);
    case 'set_collapsed':
      return collapse(account, boardId, command, ctx);
    case 'remove_items':
      return removeItems(account, boardId, command.itemIds, ctx);
    case 'set_relation_view':
      return setView(account, boardId, command, ctx);
    case 'clear_relation_view':
      return clearView(account, boardId, command.relationId, ctx);
    case 'set_item_presentation':
      return present(account, boardId, command, ctx);
    case 'update_region':
      return renameRegion(account, boardId, command, ctx);
    case 'revert_created_content':
      return revertCreated(account, boardId, command, ctx);
    case 'restore_items':
      return restoreItems(account, boardId, command, ctx);
    case 'restore_grouped_region':
      return restoreGroup(account, boardId, command, ctx);
    case 'restore_item_fields':
      return restoreFields(account, boardId, command, ctx);
    case 'revert_items':
      return revertItems(account, boardId, command, ctx);
    default:
      return failure(canvasMessages.invalidBody);
  }
}

function placeNew(
  account: CanvasAccount,
  boardId: string,
  input: ContentCreate,
  draft: ContentItemDraft,
  ctx: ApplyContext,
  label: string,
): { ok: true; label: string } | { ok: false; issues: CoreIssue[] } {
  if (account.contents.some((content) => content.id === input.id) || account.items.some((item) => item.id === draft.id)) {
    return failure(canvasMessages.duplicateId, 'conflict');
  }
  if (draft.contentId !== input.id) return failure(canvasMessages.dangling);
  const created = materializeContent(input, ctx);
  if (!created.ok) return created;
  account.contents.push(created.content);
  return placeExisting(account, boardId, draft, ctx, label);
}

function placeExisting(
  account: CanvasAccount,
  boardId: string,
  draft: ContentItemDraft,
  ctx: ApplyContext,
  label: string,
): { ok: true; label: string } | { ok: false; issues: CoreIssue[] } {
  const content = account.contents.find((item) => item.id === draft.contentId);
  if (!content) return failure(canvasMessages.notFound, 'not_found');
  if (content.kind !== 'text' && draft.style !== null) return failure(canvasMessages.styleMismatch);
  if (account.items.some((item) => item.id === draft.id)) return failure(canvasMessages.duplicateId, 'conflict');
  const item: ContentItem = { ...draft, boardId, createdAt: ctx.now };
  const linked = linkItem(account, boardId, item);
  if (!linked.ok) return linked;
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label };
}

function addMindmap(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'add_mindmap_item' }>, ctx: ApplyContext): Step {
  const region = regionOn(account, boardId, command.regionId);
  if (!region || region.layout !== 'mindmap') return failure(canvasMessages.dangling);
  const anchor = account.items.find((item) => item.id === command.anchorItemId && item.regionId === region.id);
  if (!anchor || anchor.kind === 'region') return failure(canvasMessages.dangling);
  if (command.mode === 'sibling' && anchor.treeParentItemId === null) return failure(canvasMessages.rootSibling);
  const contentIssue = placeNew(
    account,
    boardId,
    command.content,
    {
      id: command.itemId,
      kind: 'content',
      contentId: command.content.id,
      regionId: region.id,
      treeParentItemId: command.mode === 'child' ? anchor.id : anchor.treeParentItemId,
      order: nextOrder(account, region.id, command.mode === 'child' ? anchor.id : anchor.treeParentItemId, command.mode === 'sibling' ? anchor.order + 1 : null),
      position: { x: 0, y: 0 },
      size: command.size,
      display: command.display,
      style: command.style,
      collapsed: false,
    },
    ctx,
    '新增主题',
  );
  if (!contentIssue.ok) return contentIssue;
  const parentId = command.mode === 'child' ? anchor.id : anchor.treeParentItemId;
  uncollapse(account, [region.id, parentId].filter((id): id is string => id !== null));
  const laid = layoutRegion(account, region.id);
  if (laid) return { ok: false, issues: [laid] };
  return { ok: true, label: '新增主题' };
}

function placeRef(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'place_board_ref' }>, ctx: ApplyContext): Step {
  if (command.item.targetBoardId === boardId) return failure(canvasMessages.boardSelf);
  if (!account.boards.some((board) => board.id === command.item.targetBoardId)) return failure(canvasMessages.notFound, 'not_found');
  if (account.items.some((item) => item.id === command.item.id)) return failure(canvasMessages.duplicateId, 'conflict');
  const linked = linkItem(account, boardId, { ...command.item, boardId, createdAt: ctx.now });
  if (!linked.ok) return linked;
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '引用画布' };
}

function moveResize(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'move_resize' }>, ctx: ApplyContext): Step {
  if (new Set(command.items.map((item) => item.id)).size !== command.items.length) return failure(canvasMessages.duplicateId);
  for (const change of command.items) {
    const item = account.items.find((candidate) => candidate.id === change.id && candidate.boardId === boardId);
    if (!item) return failure(canvasMessages.notFound, 'not_found');
    const region = item.regionId ? account.items.find((candidate) => candidate.id === item.regionId) : undefined;
    if (region?.kind === 'region' && region.layout === 'mindmap') return failure(canvasMessages.invalidBody);
    if (item.kind === 'region' && item.layout === 'mindmap' && (change.size.width !== item.size.width || change.size.height !== item.size.height)) {
      return failure(canvasMessages.invalidBody);
    }
  }
  const changes = new Map(command.items.map((item) => [item.id, item]));
  account.items = account.items.map((item) => {
    const change = changes.get(item.id);
    return change ? { ...item, position: change.position, size: change.size } : item;
  });
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '移动' };
}

function groupItems(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'group' }>, ctx: ApplyContext): Step {
  if (new Set(command.itemIds).size !== command.itemIds.length) return failure(canvasMessages.duplicateId);
  if (account.items.some((item) => item.id === command.regionId)) return failure(canvasMessages.duplicateId, 'conflict');
  const members = command.itemIds.map((id) => account.items.find((item) => item.id === id && item.boardId === boardId));
  if (members.some((item) => !item || item.kind === 'region' || item.regionId !== null)) return failure(canvasMessages.dangling);
  const frame = groupFrame(members.filter((item): item is BoardItem => item !== undefined));
  const region: RegionItem = {
    id: command.regionId,
    boardId,
    kind: 'region',
    layout: command.layout,
    title: command.title,
    regionId: null,
    treeParentItemId: null,
    order: 0,
    position: frame.origin,
    size: { width: frame.width, height: frame.height },
    collapsed: false,
    createdAt: ctx.now,
  };
  const ids = new Set(command.itemIds);
  account.items = account.items.map((item) => {
    if (!ids.has(item.id) || item.kind === 'region') return item;
    return {
      ...item,
      regionId: region.id,
      treeParentItemId: command.layout === 'mindmap' && item.id !== command.rootItemId ? command.rootItemId : null,
      position: { x: item.position.x - frame.origin.x, y: item.position.y - frame.origin.y },
      collapsed: false,
    };
  });
  account.items.push(region);
  if (command.layout === 'mindmap') {
    const laid = layoutRegion(account, region.id);
    if (laid) return { ok: false, issues: [laid] };
  }
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '分组' };
}

function dissolve(
  account: CanvasAccount,
  boardId: string,
  regionId: string,
  placements: { id: string; position: BoardItem['position']; size: BoardItem['size'] }[] | undefined,
  ctx: ApplyContext,
  label: string,
): Step {
  const region = regionOn(account, boardId, regionId);
  if (!region) return failure(canvasMessages.notFound, 'not_found');
  const members = account.items.filter((item) => item.regionId === region.id);
  if (placements && !sameIds(placements.map((item) => item.id), members.map((item) => item.id))) return failure(canvasMessages.dangling);
  const placed = new Map(placements?.map((item) => [item.id, item]));
  account.items = account.items
    .filter((item) => item.id !== region.id)
    .map((item) => {
      if (item.regionId !== region.id) return item;
      const forced = placed.get(item.id);
      const position = forced?.position ?? absolutePosition(item, [region, ...members]);
      return { ...item, regionId: null, treeParentItemId: null, collapsed: false, position, size: forced?.size ?? item.size };
    });
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label };
}

function reparent(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'reparent_mindmap' }>, ctx: ApplyContext): Step {
  const item = account.items.find((candidate) => candidate.id === command.itemId && candidate.boardId === boardId);
  const parent = account.items.find((candidate) => candidate.id === command.parentItemId && candidate.boardId === boardId);
  if (!item || !parent || item.kind === 'region' || parent.kind === 'region' || !item.regionId || item.regionId !== parent.regionId) {
    return failure(canvasMessages.dangling);
  }
  if (item.treeParentItemId === null) return failure(canvasMessages.rootFixed);
  const region = regionOn(account, boardId, item.regionId);
  if (!region || region.layout !== 'mindmap') return failure(canvasMessages.dangling);
  const members = account.items.filter((candidate) => candidate.regionId === region.id);
  if (command.itemId === command.parentItemId || descendantIds(members, item.id).includes(parent.id)) {
    return failure(canvasMessages.mindmapCycle);
  }
  account.items = account.items.map((candidate) => {
    if (candidate.id !== item.id || candidate.kind === 'region') return candidate;
    return { ...candidate, treeParentItemId: parent.id };
  });
  uncollapse(account, [parent.id, region.id]);
  const laid = layoutRegion(account, region.id);
  if (laid) return { ok: false, issues: [laid] };
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '调整层级' };
}

function join(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'join_mindmap' }>, ctx: ApplyContext): Step {
  const item = account.items.find((candidate) => candidate.id === command.itemId && candidate.boardId === boardId);
  const parent = account.items.find((candidate) => candidate.id === command.parentItemId && candidate.boardId === boardId);
  if (!item || !parent || item.kind === 'region' || parent.kind === 'region' || !parent.regionId) return failure(canvasMessages.dangling);
  const region = regionOn(account, boardId, parent.regionId);
  if (!region || region.layout !== 'mindmap') return failure(canvasMessages.dangling);
  if (item.regionId === region.id) return failure(canvasMessages.invalidBody);
  const currentRegion = item.regionId ? regionOn(account, boardId, item.regionId) : undefined;
  if (currentRegion?.layout === 'mindmap') return failure(canvasMessages.invalidBody);
  account.items = account.items.map((candidate) => {
    if (candidate.id !== item.id || candidate.kind === 'region') return candidate;
    return { ...candidate, regionId: region.id, treeParentItemId: parent.id, collapsed: false };
  });
  uncollapse(account, [parent.id, region.id]);
  const laid = layoutRegion(account, region.id);
  if (laid) return { ok: false, issues: [laid] };
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '加入脑图' };
}

function detach(account: CanvasAccount, boardId: string, itemId: string, ctx: ApplyContext): Step {
  const item = account.items.find((candidate) => candidate.id === itemId && candidate.boardId === boardId);
  if (!item || item.kind === 'region' || item.regionId === null) return failure(canvasMessages.dangling);
  const region = regionOn(account, boardId, item.regionId);
  if (!region || region.layout !== 'mindmap') return failure(canvasMessages.dangling);
  if (item.treeParentItemId === null) return dissolve(account, boardId, region.id, undefined, ctx, '移出脑图');
  const world = absolutePosition(item, account.items);
  const parentId = item.treeParentItemId;
  account.items = account.items.map((candidate) => {
    if (candidate.id === item.id) {
      return {
        ...candidate,
        regionId: null,
        treeParentItemId: null,
        collapsed: false,
        position: { x: region.position.x + region.size.width + MINDMAP_LAYOUT.detachGap, y: world.y },
      };
    }
    if (candidate.treeParentItemId === item.id) return { ...candidate, treeParentItemId: parentId };
    return candidate;
  });
  const laid = layoutRegion(account, region.id);
  if (laid) return { ok: false, issues: [laid] };
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '移出脑图' };
}

function collapse(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'set_collapsed' }>, ctx: ApplyContext): Step {
  const item = account.items.find((candidate) => candidate.id === command.itemId && candidate.boardId === boardId);
  if (!item) return failure(canvasMessages.notFound, 'not_found');
  const region = item.kind === 'region' ? item : item.regionId ? regionOn(account, boardId, item.regionId) : undefined;
  if (!region || region.layout !== 'mindmap') return failure(canvasMessages.invalidBody);
  account.items = account.items.map((candidate) => (candidate.id === item.id ? { ...candidate, collapsed: command.collapsed } : candidate));
  const laid = layoutRegion(account, region.id);
  if (laid) return { ok: false, issues: [laid] };
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '折叠' };
}

function removeItems(account: CanvasAccount, boardId: string, itemIds: string[], ctx: ApplyContext): Step {
  const mine = account.items.filter((item) => item.boardId === boardId);
  if (itemIds.some((id) => !mine.some((item) => item.id === id))) return failure(canvasMessages.notFound, 'not_found');
  const removed = removalIds(mine, itemIds);
  const regionIds = new Set(mine.filter((item) => removed.has(item.id) && item.regionId).map((item) => item.regionId));
  account.items = account.items.filter((item) => !removed.has(item.id));
  for (const regionId of regionIds) {
    if (!regionId || !account.items.some((item) => item.id === regionId)) continue;
    const laid = layoutRegion(account, regionId);
    if (laid) return { ok: false, issues: [laid] };
  }
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '移除展示' };
}

function setView(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'set_relation_view' }>, ctx: ApplyContext): Step {
  const relation = account.relations.find((item) => item.id === command.relationId);
  if (!relation) return failure(canvasMessages.notFound, 'not_found');
  const items = account.items.filter((item) => item.boardId === boardId);
  if (!endpointMatches(items, command.fromItemId, relation.fromContentId) || !endpointMatches(items, command.toItemId, relation.toContentId)) {
    return failure(canvasMessages.wrongEndpoint);
  }
  const view = {
    boardId,
    relationId: command.relationId,
    fromItemId: command.fromItemId,
    toItemId: command.toItemId,
    hidden: command.hidden,
    appearance: command.appearance,
  };
  const index = account.relationViews.findIndex((item) => item.boardId === boardId && item.relationId === command.relationId);
  if (index >= 0) account.relationViews[index] = view;
  else account.relationViews.push(view);
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '关系显示' };
}

function clearView(account: CanvasAccount, boardId: string, relationId: string, ctx: ApplyContext): Step {
  const index = account.relationViews.findIndex((view) => view.boardId === boardId && view.relationId === relationId);
  if (index < 0) return failure(canvasMessages.emptyPatch);
  account.relationViews.splice(index, 1);
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '关系显示' };
}

function present(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'set_item_presentation' }>, ctx: ApplyContext): Step {
  const item = account.items.find((candidate) => candidate.id === command.itemId && candidate.boardId === boardId);
  if (!item || item.kind !== 'content') return failure(canvasMessages.notFound, 'not_found');
  const content = account.contents.find((candidate) => candidate.id === item.contentId);
  if (!content) return failure(canvasMessages.dangling);
  if (content.kind !== 'text' && command.style !== null) return failure(canvasMessages.styleMismatch);
  account.items = account.items.map((candidate) =>
    candidate.id === item.id && candidate.kind === 'content' ? { ...candidate, display: command.display, style: command.style } : candidate,
  );
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '展示方式' };
}

function renameRegion(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'update_region' }>, ctx: ApplyContext): Step {
  const region = regionOn(account, boardId, command.regionId);
  if (!region) return failure(canvasMessages.notFound, 'not_found');
  account.items = account.items.map((item) => (item.id === region.id && item.kind === 'region' ? { ...item, title: command.title } : item));
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '区域标题' };
}

function revertCreated(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'revert_created_content' }>, ctx: ApplyContext): Step {
  const content = account.contents.find((item) => item.id === command.contentId);
  if (!content) return failure(canvasMessages.notFound, 'not_found');
  if (content.revision !== command.expectedContentRevision) return failure(canvasMessages.contentRevision, 'conflict');
  if (contentUsageOf(account, content.id).fingerprint !== command.usageFingerprint) return failure(canvasMessages.usageChanged, 'conflict');
  const ids = new Set(command.itemIds);
  if (account.items.some((item) => ids.has(item.id) && (item.boardId !== boardId || (item.kind === 'content' && item.contentId !== content.id)))) {
    return failure(canvasMessages.dangling);
  }
  account.items = account.items.filter((item) => !ids.has(item.id));
  const updates = new Map(command.updateItems.map((item) => [item.id, item]));
  if ([...updates.values()].some((item) => item.boardId !== boardId || !account.items.some((current) => current.id === item.id))) {
    return failure(canvasMessages.dangling);
  }
  account.items = account.items.map((item) => updates.get(item.id) ?? item);
  account.contents = account.contents.filter((item) => item.id !== content.id);
  account.materials = account.materials.filter((link) => !(link.ownerKind === 'content' && link.ownerId === content.id));
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '撤销新建' };
}

function restoreItems(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'restore_items' }>, ctx: ApplyContext): Step {
  if (command.items.some((item) => item.boardId !== boardId)) return failure(canvasMessages.crossBoard);
  if (command.items.some((item) => account.items.some((current) => current.id === item.id))) return failure(canvasMessages.duplicateId, 'conflict');
  account.items.push(...command.items);
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '恢复展示' };
}

function restoreGroup(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'restore_grouped_region' }>, ctx: ApplyContext): Step {
  if (command.region.boardId !== boardId) return failure(canvasMessages.crossBoard);
  if (account.items.some((item) => item.id === command.region.id)) return failure(canvasMessages.duplicateId, 'conflict');
  const patches = new Map(command.members.map((member) => [member.id, member]));
  if ([...patches.keys()].some((id) => !account.items.some((item) => item.id === id && item.boardId === boardId))) {
    return failure(canvasMessages.dangling);
  }
  account.items = account.items.map((item) => {
    const patch = patches.get(item.id);
    if (!patch || item.kind === 'region') return item;
    return { ...item, ...patch };
  });
  account.items.push(command.region);
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '恢复分组' };
}

function restoreFields(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'restore_item_fields' }>, ctx: ApplyContext): Step {
  const patches = new Map(command.items.map((item) => [item.id, item]));
  if ([...patches.keys()].some((id) => !account.items.some((item) => item.id === id && item.boardId === boardId))) {
    return failure(canvasMessages.dangling);
  }
  account.items = account.items.map((item) => {
    const patch = patches.get(item.id);
    if (!patch || item.kind === 'region') return item;
    return { ...item, ...patch };
  });
  for (const regionId of command.relayoutRegionIds) {
    const laid = layoutRegion(account, regionId);
    if (laid) return { ok: false, issues: [laid] };
  }
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '恢复层级' };
}

function revertItems(account: CanvasAccount, boardId: string, command: Extract<BoardCommand, { type: 'revert_items' }>, ctx: ApplyContext): Step {
  const deletions = new Set(command.deleteItemIds);
  if ([...deletions].some((id) => !account.items.some((item) => item.id === id && item.boardId === boardId))) {
    return failure(canvasMessages.notFound, 'not_found');
  }
  account.items = account.items.filter((item) => !deletions.has(item.id));
  const updates = new Map(command.updateItems.map((item) => [item.id, item]));
  if ([...updates.values()].some((item) => item.boardId !== boardId || !account.items.some((current) => current.id === item.id))) {
    return failure(canvasMessages.dangling);
  }
  account.items = account.items.map((item) => updates.get(item.id) ?? item);
  if (command.restoreItems.some((item) => item.boardId !== boardId || account.items.some((current) => current.id === item.id))) {
    return failure(canvasMessages.crossBoard);
  }
  account.items.push(...command.restoreItems);
  touchBoard(account, boardId, ctx.now);
  return { ok: true, label: '撤销结构' };
}

function inverseFor(before: CanvasAccount, after: CanvasAccount, boardId: string, command: BoardCommand): DomainOperation {
  if (command.type === 'move_resize') {
    return {
      type: 'move_resize',
      items: command.items.map((change) => {
        const item = before.items.find((candidate) => candidate.id === change.id);
        return { id: change.id, position: item?.position ?? change.position, size: item?.size ?? change.size };
      }),
    };
  }
  if (command.type === 'set_item_presentation') {
    const item = before.items.find((candidate) => candidate.id === command.itemId && candidate.kind === 'content');
    return {
      type: 'set_item_presentation',
      itemId: command.itemId,
      display: item?.kind === 'content' ? item.display : command.display,
      style: item?.kind === 'content' ? item.style : command.style,
    };
  }
  if (command.type === 'update_region') {
    const region = before.items.find((item) => item.id === command.regionId && item.kind === 'region');
    return { type: 'update_region', regionId: command.regionId, title: region?.kind === 'region' ? region.title : command.title };
  }
  if (command.type === 'set_relation_view' || command.type === 'clear_relation_view') {
    const relationId = command.relationId;
    const previous = before.relationViews.find((view) => view.boardId === boardId && view.relationId === relationId);
    if (!previous) return { type: 'clear_relation_view', relationId };
    return {
      type: 'set_relation_view',
      relationId,
      fromItemId: previous.fromItemId,
      toItemId: previous.toItemId,
      hidden: previous.hidden,
      appearance: previous.appearance,
    };
  }
  if (command.type === 'create_content_and_place' || command.type === 'add_mindmap_item') {
    const contentId = command.type === 'create_content_and_place' ? command.content.id : command.content.id;
    const diff = itemDiff(before, after, boardId);
    return {
      type: 'revert_created_content',
      contentId,
      expectedContentRevision: 1,
      itemIds: diff.deleteItemIds,
      updateItems: diff.updateItems,
      usageFingerprint: contentUsageOf(after, contentId).fingerprint,
    };
  }
  if (command.type === 'revert_created_content') return restoreCreated(before, after, boardId, command);
  return itemDiff(before, after, boardId);
}

/** 撤销新建的下一步是按原 id 恢复，而不是再 POST 一次。关系仍由使用指纹拦住。 */
function restoreCreated(
  before: CanvasAccount,
  after: CanvasAccount,
  boardId: string,
  command: Extract<BoardCommand, { type: 'revert_created_content' }>,
): DomainOperation {
  const content = before.contents.find((item) => item.id === command.contentId);
  const afterBoard = after.boards.find((board) => board.id === boardId);
  if (!content || !afterBoard) return itemDiff(before, after, boardId);
  const afterItems = new Map(after.items.map((item) => [item.id, item]));
  const presentMaterials = new Set(after.materials.map((link) => `${link.ownerKind}:${link.ownerId}:${link.contentId}`));
  return {
    type: 'restore_deleted_content',
    content,
    items: before.items.filter((item) => canonicalJson(afterItems.get(item.id)) !== canonicalJson(item)),
    relations: [],
    relationViews: [],
    materials: before.materials.filter(
      (link) => link.ownerKind === 'content' && link.ownerId === content.id && !presentMaterials.has(`${link.ownerKind}:${link.ownerId}:${link.contentId}`),
    ),
    boards: [{ id: boardId, expectedRevision: afterBoard.revision }],
  };
}

function itemDiff(before: CanvasAccount, after: CanvasAccount, boardId: string): Extract<BoardCommand, { type: 'revert_items' }> {
  const previous = before.items.filter((item) => item.boardId === boardId);
  const next = after.items.filter((item) => item.boardId === boardId);
  const nextIds = new Set(next.map((item) => item.id));
  const previousById = new Map(previous.map((item) => [item.id, item]));
  return {
    type: 'revert_items',
    deleteItemIds: next.filter((item) => !previousById.has(item.id)).map((item) => item.id),
    restoreItems: previous.filter((item) => !nextIds.has(item.id)),
    updateItems: previous.filter((item) => {
      const current = next.find((candidate) => candidate.id === item.id);
      return current !== undefined && canonicalJson(current) !== canonicalJson(item);
    }),
  };
}

function resourcesFor(board: Board, command: BoardCommand): ResourceRevision[] {
  const resources: ResourceRevision[] = [{ kind: 'board', id: board.id, before: board.revision, after: board.revision + 1 }];
  if (command.type === 'create_content_and_place' || command.type === 'add_mindmap_item') {
    resources.push({ kind: 'content', id: command.content.id, before: null, after: 1 });
  }
  if (command.type === 'revert_created_content') {
    resources.push({ kind: 'content', id: command.contentId, before: command.expectedContentRevision, after: null });
  }
  return resources;
}

/** 删除内容前拆开展示。根主题解散区域并保留其他成员的全局坐标；非根主题把子项交给原父级后再排版。不删除子项的内容。 */
export function exciseContentDisplays(account: CanvasAccount, contentId: string): CoreIssue | null {
  const ids = account.items.filter((item) => item.kind === 'content' && item.contentId === contentId).map((item) => item.id);
  for (const id of ids) {
    const issue = exciseDisplay(account, id);
    if (issue) return issue;
  }
  return null;
}

/** 从脑图拆出一个展示。根主题解散区域；非根主题把子项交给原父级。调用方再删除这个展示。 */
export function exciseDisplay(account: CanvasAccount, itemId: string): CoreIssue | null {
  const item = account.items.find((candidate) => candidate.id === itemId);
  if (!item || item.kind === 'region' || !item.regionId) return null;
  const region = account.items.find((candidate) => candidate.id === item.regionId);
  if (!region || region.kind !== 'region' || region.layout !== 'mindmap') return null;
  if (item.treeParentItemId === null) {
    liftRegion(account, region.id);
    return null;
  }
  const parentId = item.treeParentItemId;
  account.items = account.items.map((candidate) => {
    if (candidate.id === item.id) return { ...candidate, regionId: null, treeParentItemId: null, collapsed: false };
    if (candidate.treeParentItemId === item.id) return { ...candidate, treeParentItemId: parentId };
    return candidate;
  });
  return layoutRegion(account, region.id);
}

function liftRegion(account: CanvasAccount, regionId: string) {
  const region = account.items.find((item) => item.id === regionId);
  if (!region || region.kind !== 'region') return;
  const members = account.items.filter((item) => item.regionId === region.id);
  account.items = account.items
    .filter((item) => item.id !== region.id)
    .map((item) => {
      if (item.regionId !== region.id) return item;
      return {
        ...item,
        regionId: null,
        treeParentItemId: null,
        collapsed: false,
        position: absolutePosition(item, [region, ...members]),
      };
    });
}

function linkItem(account: CanvasAccount, boardId: string, item: BoardItem): { ok: true } | { ok: false; issues: CoreIssue[] } {
  if (item.regionId === null) {
    if (item.treeParentItemId !== null) return failure(canvasMessages.crossBoard);
    account.items.push(item);
    return { ok: true };
  }
  const region = regionOn(account, boardId, item.regionId);
  if (!region) return failure(canvasMessages.dangling);
  if (region.layout === 'free' && item.treeParentItemId !== null) return failure(canvasMessages.mindmapRootMissing);
  if (item.treeParentItemId !== null && !account.items.some((candidate) => candidate.id === item.treeParentItemId && candidate.regionId === region.id)) {
    return failure(canvasMessages.dangling);
  }
  account.items.push(item);
  if (region.layout === 'mindmap') {
    const laid = layoutRegion(account, region.id);
    if (laid) return { ok: false, issues: [laid] };
  }
  return { ok: true };
}

function layoutRegion(account: CanvasAccount, regionId: string): CoreIssue | null {
  const region = account.items.find((item) => item.id === regionId);
  if (!region || region.kind !== 'region' || region.layout !== 'mindmap') return null;
  const members = account.items.filter((item) => item.regionId === regionId);
  const laid = layoutMindmap(region, members);
  if (!laid) return { code: 'invalid', message: canvasMessages.mindmapCycle };
  const memberIds = new Map(laid.members.map((member) => [member.id, member]));
  account.items = account.items.map((item) => {
    if (item.id === region.id) return laid.region;
    return memberIds.get(item.id) ?? item;
  });
  return null;
}

export function materializeContent(input: ContentCreate, ctx: ApplyContext): { ok: true; content: Content } | { ok: false; issues: CoreIssue[] } {
  const size = payloadIssue(input.payload);
  if (size) return { ok: false, issues: [size] };
  if (ctx.assetIds) {
    for (const assetId of payloadAssetIds(input)) {
      if (!ctx.assetIds.has(assetId)) return failure(canvasMessages.dangling);
    }
  }
  const shared = {
    id: input.id,
    title: input.title,
    summary: input.summary,
    template: input.template,
    attributes: input.attributes,
    revision: 1 as const,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  if (input.kind === 'text') {
    return {
      ok: true,
      content: { ...shared, kind: 'text', payload: { doc: input.payload.doc, plain: deriveRichPlain(input.payload.doc) } } as Content,
    };
  }
  return { ok: true, content: { ...shared, kind: input.kind, payload: input.payload } as Content };
}

function removalIds(items: readonly BoardItem[], requested: readonly string[]): Set<string> {
  const selected = new Set(requested);
  const queue = [...requested];
  while (queue.length) {
    const id = queue.pop();
    if (!id) continue;
    const item = items.find((candidate) => candidate.id === id);
    if (!item) continue;
    const add = (next: string) => {
      if (selected.has(next)) return;
      selected.add(next);
      queue.push(next);
    };
    if (item.kind === 'region') {
      for (const member of items) if (member.regionId === item.id) add(member.id);
    }
    if (item.regionId) {
      const region = items.find((candidate) => candidate.id === item.regionId);
      if (region?.kind === 'region' && region.layout === 'mindmap') {
        const members = items.filter((candidate) => candidate.regionId === region.id);
        if (item.treeParentItemId === null) add(region.id);
        for (const descendant of descendantIds(members, item.id)) add(descendant);
      }
    }
  }
  return selected;
}

function nextOrder(account: CanvasAccount, regionId: string, parentId: string | null, siblingOrder: number | null): number {
  if (siblingOrder !== null) {
    account.items = account.items.map((item) =>
      item.regionId === regionId && item.treeParentItemId === parentId && item.order >= siblingOrder ? { ...item, order: item.order + 1 } : item,
    );
    return siblingOrder;
  }
  const orders = account.items.filter((item) => item.regionId === regionId && item.treeParentItemId === parentId).map((item) => item.order);
  return orders.reduce((max, order) => Math.max(max, order), -1) + 1;
}

function uncollapse(account: CanvasAccount, ids: string[]) {
  const selected = new Set(ids);
  account.items = account.items.map((item) => (selected.has(item.id) ? { ...item, collapsed: false } : item));
}

function regionOn(account: CanvasAccount, boardId: string, regionId: string): RegionItem | undefined {
  const region = account.items.find((item) => item.id === regionId && item.boardId === boardId);
  return region?.kind === 'region' ? region : undefined;
}

function touchBoard(account: CanvasAccount, boardId: string, now: string) {
  account.boards = account.boards.map((board) => (board.id === boardId ? { ...board, revision: board.revision + 1, updatedAt: now } : board));
}

function sameIds(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  const ids = new Set(right);
  return left.every((id) => ids.has(id));
}

function failure(message: string, code: CoreIssue['code'] = 'invalid') {
  return { ok: false as const, issues: [{ code, message }] };
}
