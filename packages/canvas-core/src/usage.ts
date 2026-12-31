import type { ContentUsage } from '@unfold/dto';
import { canonicalJson } from './json.js';
import type { CanvasAccount } from './types.js';

export function usageFingerprint(facts: {
  boards: { id: string; itemIds: string[] }[];
  relationIds: string[];
  materialOwners: { ownerKind: string; ownerId: string }[];
}): string {
  return canonicalJson({
    boards: [...facts.boards]
      .sort((left, right) => (left.id < right.id ? -1 : 1))
      .map((board) => ({ id: board.id, itemIds: [...board.itemIds].sort() })),
    materialOwners: facts.materialOwners.map((owner) => `${owner.ownerKind}:${owner.ownerId}`).sort(),
    relationIds: [...facts.relationIds].sort(),
  });
}

export function contentUsageOf(account: CanvasAccount, contentId: string): ContentUsage {
  const content = account.contents.find((item) => item.id === contentId);
  const boards = account.boards
    .map((board) => ({
      id: board.id,
      title: board.title,
      itemIds: account.items
        .filter((item) => item.boardId === board.id && item.kind === 'content' && item.contentId === contentId)
        .map((item) => item.id)
        .sort(),
    }))
    .filter((board) => board.itemIds.length > 0)
    .sort((left, right) => (left.id < right.id ? -1 : 1));
  const relationIds = account.relations
    .filter((relation) => relation.fromContentId === contentId || relation.toContentId === contentId)
    .map((relation) => relation.id)
    .sort();
  const materialOwners = account.materials
    .filter((link) => link.contentId === contentId)
    .map((link) => ({ ownerKind: link.ownerKind, ownerId: link.ownerId }))
    .sort((left, right) => `${left.ownerKind}:${left.ownerId}`.localeCompare(`${right.ownerKind}:${right.ownerId}`));
  return {
    contentId,
    revision: content?.revision ?? 0,
    boards,
    relationIds,
    materialOwners,
    fingerprint: usageFingerprint({ boards, relationIds, materialOwners }),
  };
}
