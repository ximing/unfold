import type { BoardItem, Content } from '@unfold/dto';
import { CANVAS_BOARD_ITEM_MAX, CANVAS_COORD_MAX, CANVAS_COORD_MIN, canvasMessages } from '@unfold/dto';
import { isRegion } from './geometry.js';
import { mindmapIssues } from './mindmap.js';
import type { CanvasAccount, CoreIssue } from './types.js';

export function validateBoard(account: CanvasAccount, boardId: string): CoreIssue[] {
  const board = account.boards.find((item) => item.id === boardId);
  if (!board) return [{ code: 'not_found', message: canvasMessages.notFound }];
  const items = account.items.filter((item) => item.boardId === boardId);
  const issues: CoreIssue[] = [];
  if (items.length > CANVAS_BOARD_ITEM_MAX) issues.push({ code: 'invalid', message: canvasMessages.itemCap });
  if (new Set(items.map((item) => item.id)).size !== items.length) issues.push({ code: 'invalid', message: canvasMessages.duplicateId });
  const byId = new Map(account.items.map((item) => [item.id, item]));
  const contents = new Map(account.contents.map((content) => [content.id, content]));
  for (const item of items) {
    issues.push(...itemIssues(item, boardId, byId, contents, account));
  }
  for (const region of items.filter(isRegion)) {
    const members = items.filter((item) => item.regionId === region.id);
    issues.push(...mindmapIssues(region, members));
  }
  const topLevelTrees = items.filter((item) => item.regionId === null && item.kind !== 'region' && item.treeParentItemId !== null);
  if (topLevelTrees.length) issues.push({ code: 'invalid', message: canvasMessages.crossBoard });
  return issues;
}

function itemIssues(
  item: BoardItem,
  boardId: string,
  byId: Map<string, BoardItem>,
  contents: Map<string, Content>,
  account: CanvasAccount,
): CoreIssue[] {
  const issues: CoreIssue[] = [];
  if (item.boardId !== boardId) issues.push({ code: 'invalid', message: canvasMessages.crossBoard });
  if (item.regionId) {
    const region = byId.get(item.regionId);
    if (!region) issues.push({ code: 'invalid', message: canvasMessages.dangling });
    else if (region.boardId !== boardId || region.kind !== 'region') issues.push({ code: 'invalid', message: canvasMessages.crossBoard });
  }
  if (item.kind === 'content') {
    const content = contents.get(item.contentId);
    if (!content) issues.push({ code: 'invalid', message: canvasMessages.dangling });
    else if (content.kind !== 'text' && item.style !== null) issues.push({ code: 'invalid', message: canvasMessages.styleMismatch });
  }
  if (item.kind === 'board_ref') {
    if (item.targetBoardId === boardId) issues.push({ code: 'invalid', message: canvasMessages.boardSelf });
    else if (!account.boards.some((board) => board.id === item.targetBoardId)) issues.push({ code: 'invalid', message: canvasMessages.dangling });
  }
  if (outOfRange(item.position.x) || outOfRange(item.position.y)) issues.push({ code: 'invalid', message: canvasMessages.invalidBody });
  return issues;
}

function outOfRange(value: number): boolean {
  return value < CANVAS_COORD_MIN || value > CANVAS_COORD_MAX;
}
