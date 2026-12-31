import { describe, expect, it } from 'vitest';
import {
  assetResponseSchema,
  boardCommandRequestSchema,
  boardCommandResultSchema,
  boardListResponseSchema,
  boardMutationResponseSchema,
  boardPatchSchema,
  boardResponseSchema,
  boardSnapshotSchema,
  canvasBackupSchema,
  canvasImportResultSchema,
  canvasRoutes,
  canvasSearchResponseSchema,
  contentCreateSchema,
  contentDetailResponseSchema,
  contentListResponseSchema,
  contentMaterialsResponseSchema,
  contentPatchBodySchema,
  contentResponseSchema,
  contentSchema,
  contentUsageSchema,
  createBoardOperationSchema,
  createContentOperationSchema,
  createRelationBodySchema,
  deleteContentBodySchema,
  deletedBoardResponseSchema,
  deletedContentResponseSchema,
  deletedResponseSchema,
  domainOperationSchema,
  duplicateContentResponseSchema,
  groupCommandSchema,
  historyApplyBodySchema,
  historyApplyResponseSchema,
  historyEntrySchema,
  historyRecordSchema,
  patchBoardOperationSchema,
  relationDetailResponseSchema,
  relationMaterialsResponseSchema,
  relationResponseSchema,
  restoreBoardResponseSchema,
  restoreContentBodySchema,
  restoreContentResponseSchema,
  restoreCredentialSchema,
  restoreRelationResponseSchema,
  textWritePayloadSchema,
} from './index.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-11-24T00:00:00.000Z';
const doc = { type: 'doc' as const, content: [{ type: 'paragraph' as const, content: [{ type: 'text' as const, text: '想法' }] }] };

function textCreate(extra: Record<string, unknown> = {}) {
  return {
    id: id(1),
    title: '  笔记  ',
    summary: ' 摘要 ',
    kind: 'text',
    payload: { doc },
    template: null,
    attributes: {},
    ...extra,
  };
}

describe('canvas content schema', () => {
  it('trims fields and rejects client plain text', () => {
    const parsed = contentCreateSchema.parse(textCreate());
    expect(parsed.title).toBe('笔记');
    expect(parsed.summary).toBe('摘要');
    expect(textWritePayloadSchema.safeParse({ doc, plain: 'no' }).success).toBe(false);
    expect(contentCreateSchema.safeParse(textCreate({ extra: true })).success).toBe(false);
  });

  it('rejects attributes that do not match the template', () => {
    expect(contentCreateSchema.safeParse(textCreate({ template: 'person', attributes: { when: '今' } })).success).toBe(false);
    expect(contentCreateSchema.safeParse(textCreate({ template: null, attributes: { note: 'x' } })).success).toBe(false);
    const person = contentCreateSchema.parse(textCreate({ template: 'person', attributes: { identity: ' 甲 ', note: '' } }));
    if (person.template === 'person') expect(person.attributes.identity).toBe('甲');
  });

  it('stores plain only on the response payload', () => {
    const stored = contentSchema.parse({
      ...textCreate(),
      payload: { doc, plain: '想法' },
      revision: 1,
      createdAt: at,
      updatedAt: at,
    });
    expect(stored.kind).toBe('text');
    if (stored.kind === 'text') expect(stored.payload.plain).toBe('想法');
  });

  it('requires a real content change', () => {
    expect(contentPatchBodySchema.safeParse({ expectedRevision: 1 }).success).toBe(false);
    expect(contentPatchBodySchema.safeParse({ expectedRevision: 1, title: '新标题' }).success).toBe(true);
  });
});

describe('canvas commands and relations', () => {
  it('rejects an unknown command and a self relation', () => {
    expect(boardCommandRequestSchema.safeParse({ expectedRevision: 1, mutationId: id(2), command: { type: 'snapshot' } }).success).toBe(false);
    expect(createRelationBodySchema.safeParse({ id: id(3), fromContentId: id(1), toContentId: id(1), label: '同', description: '' }).success).toBe(false);
    const relation = createRelationBodySchema.parse({
      id: id(3),
      fromContentId: id(1),
      toContentId: id(4),
      label: '  引出  ',
      description: '',
    });
    expect(relation.label).toBe('引出');
  });

  it('requires a mindmap root and a usage fingerprint on delete', () => {
    expect(
      groupCommandSchema.safeParse({
        type: 'group',
        regionId: id(5),
        layout: 'mindmap',
        title: '脑图',
        itemIds: [id(6)],
        rootItemId: null,
      }).success,
    ).toBe(false);
    expect(deleteContentBodySchema.safeParse({ expectedRevision: 2 }).success).toBe(false);
    expect(deleteContentBodySchema.parse({ expectedRevision: 2, fingerprint: '{"boards":[]}' }).fingerprint).toContain('boards');
  });

  it('keeps history free of an account snapshot field', () => {
    const entry = historyEntrySchema.parse({
      id: id(9),
      at,
      label: '移动',
      forward: { type: 'move_resize', items: [{ id: id(6), position: { x: 10, y: 20 }, size: { width: 80, height: 40 } }] },
      inverse: { type: 'move_resize', items: [{ id: id(6), position: { x: 0, y: 0 }, size: { width: 80, height: 40 } }] },
      resources: [{ kind: 'board', id: id(7), before: 3, after: 4 }],
    });
    expect(entry).not.toHaveProperty('snapshot');
    expect(entry.resources[0]).toEqual({ kind: 'board', id: id(7), before: 3, after: 4 });
  });
});

describe('canvas backup', () => {
  it('rejects userId and remote image urls', () => {
    const asset = { source: 'embedded', id: id(8), mime: 'image/png', byteSize: 1, dataBase64: 'AA==' };
    const base = {
      format: 'unfold-canvas',
      version: 1,
      exportedAt: at,
      contents: [],
      materials: [],
      boards: [],
      items: [],
      relations: [],
      relationViews: [],
      assets: [asset],
    };
    expect(canvasBackupSchema.parse(base).assets[0]).toMatchObject({ source: 'embedded' });
    expect(canvasBackupSchema.safeParse({ ...base, userId: id(1) }).success).toBe(false);
    expect(canvasBackupSchema.safeParse({ ...base, assets: [{ ...asset, url: 'https://example.test/a.png' }] }).success).toBe(false);
  });
});

describe('canvas route catalog', () => {
  it('names every tech-spec endpoint once', () => {
    const paths = canvasRoutes.map((route) => `${route.method} ${route.path}`);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toContain('POST /api/canvas/boards/:id/commands');
    expect(paths).toContain('PUT /api/canvas/contents/:id/materials');
    expect(paths).toContain('GET /api/canvas/search');
    expect(paths).toContain('POST /api/canvas/import');
    expect(paths).toContain('POST /api/canvas/boards/:id/restore');
    expect(paths).toContain('POST /api/canvas/history/:id/apply');
    expect(canvasRoutes).toHaveLength(29);
  });
});

describe('history credentials and relation view keys', () => {
  const patch = {
    upsertBoards: [],
    deleteBoardIds: [],
    upsertItems: [],
    deleteItemIds: [],
    upsertContents: [],
    deleteContentIds: [],
    upsertRelations: [],
    deleteRelationIds: [],
    upsertRelationViews: [],
    deleteRelationViewIds: [{ boardId: id(1), relationId: id(2) }],
    upsertMaterials: [],
    deleteMaterials: [],
  };
  const history = {
    id: id(3),
    at,
    label: '删除',
    forward: { type: 'delete_board' as const, boardId: id(1), expectedRevision: 1 },
    inverse: { type: 'delete_board' as const, boardId: id(1), expectedRevision: 1 },
    resources: [{ kind: 'board' as const, id: id(1), before: 1, after: null }],
    patch,
  };
  const tombstone = { resourceKind: 'content' as const, resourceId: id(4), revision: 1, historyId: id(3), open: true as const };

  it('returns server history on delete and accepts only a restore credential', () => {
    expect(historyRecordSchema.parse(history).patch.deleteRelationViewIds).toEqual([{ boardId: id(1), relationId: id(2) }]);
    expect(historyRecordSchema.safeParse({ ...history, snapshot: { board: id(1) } }).success).toBe(false);
    const entry = {
      id: history.id,
      at: history.at,
      label: history.label,
      forward: history.forward,
      inverse: history.inverse,
      resources: history.resources,
    };
    expect(historyRecordSchema.safeParse(entry).success).toBe(false);
    expect(historyEntrySchema.parse(entry)).not.toHaveProperty('patch');
    expect(restoreCredentialSchema.parse({ historyId: id(3), tombstoneRevision: 1 })).toEqual({ historyId: id(3), tombstoneRevision: 1 });
    expect(restoreContentBodySchema.safeParse({ historyId: id(3), tombstoneRevision: 1, content: { id: id(4) } }).success).toBe(false);
    expect(deletedContentResponseSchema.parse({ id: id(4), affectedBoardIds: [id(1)], history, tombstone }).tombstone.open).toBe(true);
    expect(deletedResponseSchema.parse({ id: id(5), affectedBoardIds: [id(1), id(2)], history, tombstone: { ...tombstone, resourceKind: 'relation', resourceId: id(5) } }).affectedBoardIds).toEqual([id(1), id(2)]);
    expect(deletedContentResponseSchema.safeParse({ id: id(4), affectedBoardIds: [], history, tombstone: { ...tombstone, open: false } }).success).toBe(false);
    expect(historyApplyBodySchema.parse({ tombstoneRevision: null }).tombstoneRevision).toBeNull();
    expect(historyApplyBodySchema.safeParse({ tombstoneRevision: null, direction: 'undo' }).success).toBe(false);
    expect(historyApplyBodySchema.safeParse({}).success).toBe(false);
  });

  it('rejects a bare relation id in every patch', () => {
    expect(boardPatchSchema.safeParse({ ...patch, deleteRelationViewIds: [id(2)] }).success).toBe(false);
    expect(boardPatchSchema.parse(patch).deleteRelationViewIds).toEqual([{ boardId: id(1), relationId: id(2) }]);
    const snapshot = {
      board: { id: id(1), title: '画布', revision: 2, appearance: { background: 'warm' as const }, createdAt: at, updatedAt: at },
      items: [],
      contents: [],
      relations: [],
      relationViews: [],
      materials: [],
      projections: [],
    };
    const result = {
      boardId: id(1),
      revision: 2,
      mutationId: id(6),
      replayed: false,
      patch,
      snapshot,
      history,
      tombstone: null,
    };
    expect(boardCommandResultSchema.parse(result).history.id).toBe(id(3));
    expect(boardCommandResultSchema.safeParse({ ...result, history: undefined }).success).toBe(false);
    expect(boardCommandResultSchema.safeParse({ ...result, tombstone: undefined }).success).toBe(false);
  });
});

describe('undoable mutation responses carry history', () => {
  const board = { id: id(1), title: '画布', revision: 1, appearance: { background: 'warm' as const }, createdAt: at, updatedAt: at };
  const content = {
    id: id(2),
    title: '笔记',
    summary: '',
    kind: 'text' as const,
    payload: { doc, plain: '笔记' },
    template: null,
    attributes: {},
    revision: 1,
    createdAt: at,
    updatedAt: at,
  };
  const relation = {
    id: id(5),
    fromContentId: id(2),
    toContentId: id(4),
    label: '相关',
    description: '',
    revision: 1,
    createdAt: at,
    updatedAt: at,
  };
  const patch = {
    upsertBoards: [],
    deleteBoardIds: [],
    upsertItems: [],
    deleteItemIds: [],
    upsertContents: [],
    deleteContentIds: [],
    upsertRelations: [],
    deleteRelationIds: [],
    upsertRelationViews: [],
    deleteRelationViewIds: [],
    upsertMaterials: [],
    deleteMaterials: [],
  };
  const history = {
    id: id(3),
    at,
    label: '编辑',
    forward: { type: 'patch_board' as const, boardId: id(1), expectedRevision: 1, title: '新画布' },
    inverse: { type: 'patch_board' as const, boardId: id(1), expectedRevision: 2, title: '画布' },
    resources: [{ kind: 'board' as const, id: id(1), before: 1, after: 2 }],
    patch,
  };
  const effect = { history, tombstone: null, affectedBoardIds: [] as string[] };
  const openTombstone = { resourceKind: 'board' as const, resourceId: id(1), revision: 1, historyId: id(3), open: true as const };
  const snapshot = { board, items: [], contents: [], relations: [], relationViews: [], materials: [], projections: [] };
  const undoable = [
    'createBoard',
    'updateBoard',
    'deleteBoard',
    'restoreBoard',
    'boardCommands',
    'createContent',
    'updateContent',
    'deleteContent',
    'restoreContent',
    'duplicateContent',
    'putContentMaterials',
    'createRelation',
    'updateRelation',
    'deleteRelation',
    'restoreRelation',
    'putRelationMaterials',
    'applyHistory',
  ] as const;
  const plain = [
    'listBoards',
    'getBoard',
    'getSnapshot',
    'exportBoard',
    'listContents',
    'getContent',
    'contentUsage',
    'getRelation',
    'createAsset',
    'getAsset',
    'search',
    'importCanvas',
  ] as const;
  const responseSchemas = {
    assetResponseSchema,
    boardCommandResultSchema,
    boardListResponseSchema,
    boardMutationResponseSchema,
    boardResponseSchema,
    boardSnapshotSchema,
    canvasBackupSchema,
    canvasImportResultSchema,
    canvasSearchResponseSchema,
    contentDetailResponseSchema,
    contentListResponseSchema,
    contentMaterialsResponseSchema,
    contentResponseSchema,
    contentUsageSchema,
    deletedBoardResponseSchema,
    deletedContentResponseSchema,
    deletedResponseSchema,
    duplicateContentResponseSchema,
    historyApplyResponseSchema,
    relationDetailResponseSchema,
    relationMaterialsResponseSchema,
    relationResponseSchema,
    restoreBoardResponseSchema,
    restoreContentResponseSchema,
    restoreRelationResponseSchema,
  };
  const undoableBodies: Record<(typeof undoable)[number], Record<string, unknown>> = {
    createBoard: { board, ...effect },
    updateBoard: { board, ...effect },
    deleteBoard: { id: id(1), affectedBoardIds: [], history, tombstone: openTombstone },
    restoreBoard: { board, ...effect },
    boardCommands: { boardId: id(1), revision: 2, mutationId: id(6), replayed: false, patch, snapshot, history, tombstone: null },
    createContent: { content, ...effect },
    updateContent: { content, ...effect },
    deleteContent: { id: id(2), affectedBoardIds: [], history, tombstone: { ...openTombstone, resourceKind: 'content', resourceId: id(2) } },
    restoreContent: { content, ...effect },
    duplicateContent: { content, materials: [], ...effect },
    putContentMaterials: { content, materials: [], ...effect },
    createRelation: { relation, view: null, ...effect },
    updateRelation: { relation, view: null, ...effect },
    deleteRelation: { id: id(5), affectedBoardIds: [id(1)], history, tombstone: { ...openTombstone, resourceKind: 'relation', resourceId: id(5) } },
    restoreRelation: { relation, ...effect },
    putRelationMaterials: { relation, materials: [], ...effect },
    applyHistory: { ...effect },
  };
  const plainBodies: Record<Exclude<(typeof plain)[number], 'getAsset'>, Record<string, unknown>> = {
    listBoards: { items: [], nextCursor: null },
    getBoard: { board },
    getSnapshot: snapshot,
    exportBoard: { format: 'unfold-canvas', version: 1, exportedAt: at, contents: [], materials: [], boards: [], items: [], relations: [], relationViews: [], assets: [] },
    listContents: { items: [], nextCursor: null },
    getContent: { content, materials: [] },
    contentUsage: { contentId: id(2), revision: 1, boards: [], relationIds: [], materialOwners: [], fingerprint: '{}' },
    getRelation: { relation, materials: [] },
    createAsset: { asset: { id: id(7), mime: 'image/png', byteSize: 8, createdAt: at } },
    search: { hits: [], nextCursor: null },
    importCanvas: { boardIds: [], contentCount: 0, relationCount: 0, assetCount: 0 },
  };

  function without(value: Record<string, unknown>, key: string): Record<string, unknown> {
    const next = { ...value };
    delete next[key];
    return next;
  }

  it('classifies every route and requires history only on undoable writes', () => {
    expect(new Set([...undoable, ...plain]).size).toBe(canvasRoutes.length);
    for (const route of canvasRoutes) {
      const undo = (undoable as readonly string[]).includes(route.name);
      const read = (plain as readonly string[]).includes(route.name);
      expect(undo !== read).toBe(true);
      if (route.name === 'getAsset') {
        expect(route.response).toBe('binary');
        continue;
      }
      const schema = responseSchemas[route.response as keyof typeof responseSchemas];
      expect(schema).toBeDefined();
      if (!schema) return;
      if (undo) {
        const body = undoableBodies[route.name as (typeof undoable)[number]];
        const parsed = schema.parse(body);
        expect(parsed && typeof parsed === 'object' && 'history' in parsed).toBe(true);
        if (!parsed || typeof parsed !== 'object' || !('history' in parsed)) return;
        expect(historyRecordSchema.parse(parsed.history).id).toBe(history.id);
        expect(historyRecordSchema.parse(parsed.history).patch).toEqual(patch);
        expect(schema.safeParse(without(body, 'history')).success).toBe(false);
        expect(schema.safeParse(without(body, 'tombstone')).success).toBe(false);
        expect(schema.safeParse({ ...body, history: without(history, 'patch') }).success).toBe(false);
        expect(schema.safeParse({ ...body, history: { ...history, snapshot: { board: id(1) } } }).success).toBe(false);
      } else {
        const body = plainBodies[route.name as keyof typeof plainBodies];
        expect(schema.parse(body)).toBeTruthy();
        expect(schema.safeParse({ ...body, history }).success).toBe(false);
      }
    }
    expect(canvasRoutes.find((route) => route.name === 'createBoard')?.response).toBe('boardMutationResponseSchema');
    expect(canvasRoutes.find((route) => route.name === 'updateBoard')?.response).toBe('boardMutationResponseSchema');
    expect(canvasRoutes.find((route) => route.name === 'getBoard')?.response).toBe('boardResponseSchema');
    expect(canvasRoutes.find((route) => route.name === 'importCanvas')?.response).toBe('canvasImportResultSchema');
    expect(canvasRoutes.find((route) => route.name === 'createAsset')?.response).toBe('assetResponseSchema');
  });

  it('accepts create and patch operations as history forwards', () => {
    const created = createContentOperationSchema.parse({
      type: 'create_content',
      content: { id: id(2), title: '笔记', summary: '', kind: 'text', payload: { doc }, template: null, attributes: {} },
    });
    expect(created.content.title).toBe('笔记');
    expect(domainOperationSchema.parse(created).type).toBe('create_content');
    expect(createBoardOperationSchema.parse({ type: 'create_board', id: id(1), title: '画布' }).id).toBe(id(1));
    expect(patchBoardOperationSchema.safeParse({ type: 'patch_board', boardId: id(1), expectedRevision: 1 }).success).toBe(false);
    const boardPatch = patchBoardOperationSchema.parse({ type: 'patch_board', boardId: id(1), expectedRevision: 1, title: '新画布' });
    expect(historyRecordSchema.parse({ ...history, forward: created, inverse: boardPatch }).forward.type).toBe('create_content');
  });
});
