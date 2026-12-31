import type {
  BoardCommand,
  CanvasLiveEvent,
  DomainOperation,
} from '@unfold/dto';
import {
  CANVAS_API_PREFIX,
  CANVAS_BACKUP_MAX_BYTES,
  CANVAS_CLIENT_HEADER,
  CANVAS_LIST_LIMIT_DEFAULT,
  CANVAS_SEARCH_LIMIT_DEFAULT,
  boardCommandRequestSchema,
  boardMutationResponseSchema,
  boardResponseSchema,
  canvasImportBodySchema,
  canvasLiveEventSchema,
  canvasMessages,
  canvasSearchResponseSchema,
  clientIdHeaderSchema,
  contentCreateSchema,
  contentDetailResponseSchema,
  contentMaterialsResponseSchema,
  contentPatchBodySchema,
  contentResponseSchema,
  createBoardBodySchema,
  createRelationBodySchema,
  deleteContentBodySchema,
  deleteRevisionBodySchema,
  deletedContentResponseSchema,
  duplicateContentBodySchema,
  duplicateContentResponseSchema,
  historyApplyBodySchema,
  historyApplyResponseSchema,
  listBoardsQuerySchema,
  listContentsQuerySchema,
  materialsPutBodySchema,
  patchRelationBodySchema,
  relationDetailResponseSchema,
  relationMaterialsResponseSchema,
  relationResponseSchema,
  restoreBoardBodySchema,
  restoreBoardResponseSchema,
  restoreContentBodySchema,
  restoreContentResponseSchema,
  restoreRelationBodySchema,
  restoreRelationResponseSchema,
  searchQuerySchema,
  updateBoardBodySchema,
} from '@unfold/dto';
import { commandRequestFingerprint } from '@unfold/canvas-core';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodType } from 'zod';
import { idParamsSchema, type SessionLookup } from '../http.js';
import { publishCanvasLive } from '../sync/hub.js';
import {
  createAsset,
  detailMaterials,
  exportBoard,
  importDocument,
  listBoards,
  listContents,
  readAsset,
  searchAccount,
  snapshotOf,
  usageOf,
} from './catalog.js';
import { nowStamp } from './clock.js';
import { failZod, notFound, parseResponse, type CanvasFailure } from './http-error.js';
import { applySavedHistory, commitOperation, presentCommand, type Committed, type Outcome } from './operation.js';
import { readState, type Database } from './store.js';
import { readCanvasUpload } from './upload.js';

export async function registerCanvasWorkspaceRoutes(
  app: FastifyInstance,
  db: Database,
  session: SessionLookup,
): Promise<void> {
  const boards = `${CANVAS_API_PREFIX}/boards`;
  const contents = `${CANVAS_API_PREFIX}/contents`;
  const relations = `${CANVAS_API_PREFIX}/relations`;

  app.get(boards, async (request, reply) => {
    const user = await session(request, reply);
    if (!user) return;
    const query = parsePart(listBoardsQuerySchema, request.query);
    if (!query.ok) return sendFailure(reply, query);
    const state = await readState(db, user.id);
    return sendResult(reply, listBoards(state.account, query.data.cursor, query.data.limit ?? CANVAS_LIST_LIMIT_DEFAULT));
  });

  app.post(boards, async (request, reply) => {
    const user = await session(request, reply);
    if (!user) return;
    const body = parsePart(createBoardBodySchema, request.body);
    const client = readClient(request);
    if (!body.ok) return sendFailure(reply, body);
    if (!client.ok) return sendFailure(reply, client);
    const operation = { type: 'create_board' as const, ...body.data };
    return commit(reply, db, user.id, operation, {
      clientId: client.clientId,
      status: 201,
      present: (effect) => parseResponse(boardMutationResponseSchema, {
        board: required(effect.account.boards, body.data.id, 'board'),
        ...effectFields(effect),
      }),
    });
  });

  app.get(`${boards}/:id`, async (request, reply) => {
    const user = await session(request, reply);
    if (!user) return;
    const id = pathId(request);
    if (!id.ok) return sendFailure(reply, id);
    const state = await readState(db, user.id);
    const board = state.account.boards.find((item) => item.id === id.id);
    if (!board) return sendFailure(reply, notFound);
    return reply.code(200).send(parseResponse(boardResponseSchema, { board }));
  });

  app.patch(`${boards}/:id`, async (request, reply) => {
    const ready = await mutation(request, reply, session);
    if (!ready) return;
    const body = parsePart(updateBoardBodySchema, request.body);
    if (!body.ok) return sendFailure(reply, body);
    const operation = { type: 'patch_board' as const, boardId: ready.id, ...body.data };
    return commit(reply, db, ready.userId, operation, {
      clientId: ready.clientId,
      boardId: ready.id,
      ignoreAffectedBoardId: ready.id,
      status: 200,
      present: (effect) => parseResponse(boardMutationResponseSchema, {
        board: required(effect.account.boards, ready.id, 'board'),
        ...effectFields(effect),
      }),
    });
  });

  app.delete(`${boards}/:id`, async (request, reply) => {
    const ready = await mutation(request, reply, session);
    if (!ready) return;
    const body = parsePart(deleteRevisionBodySchema, request.body);
    if (!body.ok) return sendFailure(reply, body);
    const operation = { type: 'delete_board' as const, boardId: ready.id, expectedRevision: body.data.expectedRevision };
    return commit(reply, db, ready.userId, operation, {
      clientId: ready.clientId,
      boardId: ready.id,
      primary: { kind: 'board', id: ready.id },
      ignoreAffectedBoardId: ready.id,
      status: 200,
      present: (effect) => parseResponse(deletedContentResponseSchema, {
        id: ready.id,
        affectedBoardIds: effect.affectedBoardIds,
        history: effect.history,
        tombstone: effect.tombstone,
      }),
    });
  });

  app.post(`${boards}/:id/restore`, async (request, reply) => {
    const ready = await mutation(request, reply, session);
    if (!ready) return;
    const body = parsePart(restoreBoardBodySchema, request.body);
    if (!body.ok) return sendFailure(reply, body);
    return restore(reply, db, ready, body.data.historyId, body.data.tombstoneRevision, (effect) => parseResponse(restoreBoardResponseSchema, {
      board: required(effect.account.boards, ready.id, 'board'),
      ...effectFields(effect),
    }));
  });

  app.get(`${boards}/:id/snapshot`, async (request, reply) => {
    const user = await session(request, reply);
    if (!user) return;
    const id = pathId(request);
    if (!id.ok) return sendFailure(reply, id);
    const state = await readState(db, user.id);
    return sendResult(reply, snapshotOf(state.account, id.id));
  });

  app.post(`${boards}/:id/commands`, async (request, reply) => {
    const ready = await mutation(request, reply, session);
    if (!ready) return;
    const body = parsePart(boardCommandRequestSchema, request.body);
    if (!body.ok) return sendFailure(reply, body);
    const command = body.data.command;
    return commit(reply, db, ready.userId, command, {
      clientId: ready.clientId,
      mutationId: body.data.mutationId,
      boardId: ready.id,
      expectedBoardRevision: body.data.expectedRevision,
      primary: commandPrimary(command),
      ignoreAffectedBoardId: ready.id,
      status: 200,
      receipt: {
        boardId: ready.id,
        mutationId: body.data.mutationId,
        fingerprint: commandRequestFingerprint(body.data),
      },
      present: (effect) => presentCommand(ready.id, body.data.mutationId, effect),
    });
  });

  app.get(`${boards}/:id/export`, async (request, reply) => {
    const user = await session(request, reply);
    if (!user) return;
    const id = pathId(request);
    if (!id.ok) return sendFailure(reply, id);
    return sendResult(reply, await exportBoard(db, user.id, id.id));
  });

  app.get(contents, async (request, reply) => {
    const user = await session(request, reply);
    if (!user) return;
    const query = parsePart(listContentsQuerySchema, request.query);
    if (!query.ok) return sendFailure(reply, query);
    const state = await readState(db, user.id);
    return sendResult(reply, listContents(
      state.account,
      { q: query.data.q, unplaced: query.data.unplaced, kind: query.data.kind },
      query.data.cursor,
      query.data.limit ?? CANVAS_LIST_LIMIT_DEFAULT,
    ));
  });

  app.post(contents, async (request, reply) => {
    const user = await session(request, reply);
    if (!user) return;
    const body = parsePart(contentCreateSchema, request.body);
    const client = readClient(request);
    if (!body.ok) return sendFailure(reply, body);
    if (!client.ok) return sendFailure(reply, client);
    const operation = { type: 'create_content' as const, content: body.data };
    return commit(reply, db, user.id, operation, {
      clientId: client.clientId,
      status: 201,
      present: (effect) => parseResponse(contentResponseSchema, {
        content: required(effect.account.contents, body.data.id, 'content'),
        ...effectFields(effect),
      }),
    });
  });

  app.get(`${contents}/:id`, async (request, reply) => {
    const user = await session(request, reply);
    if (!user) return;
    const id = pathId(request);
    if (!id.ok) return sendFailure(reply, id);
    const state = await readState(db, user.id);
    const content = state.account.contents.find((item) => item.id === id.id);
    if (!content) return sendFailure(reply, notFound);
    return reply.code(200).send(parseResponse(contentDetailResponseSchema, {
      content,
      materials: detailMaterials(state.account, 'content', id.id),
    }));
  });

  app.patch(`${contents}/:id`, async (request, reply) => {
    const ready = await mutation(request, reply, session);
    if (!ready) return;
    const body = parsePart(contentPatchBodySchema, request.body);
    if (!body.ok) return sendFailure(reply, body);
    const operation = { type: 'patch_content' as const, contentId: ready.id, ...body.data };
    return commit(reply, db, ready.userId, operation, {
      clientId: ready.clientId,
      status: 200,
      present: (effect) => parseResponse(contentResponseSchema, {
        content: required(effect.account.contents, ready.id, 'content'),
        ...effectFields(effect),
      }),
    });
  });

  app.delete(`${contents}/:id`, async (request, reply) => {
    const ready = await mutation(request, reply, session);
    if (!ready) return;
    const body = parsePart(deleteContentBodySchema, request.body);
    if (!body.ok) return sendFailure(reply, body);
    const operation = {
      type: 'delete_content' as const,
      contentId: ready.id,
      expectedRevision: body.data.expectedRevision,
      fingerprint: body.data.fingerprint,
    };
    return commit(reply, db, ready.userId, operation, {
      clientId: ready.clientId,
      primary: { kind: 'content', id: ready.id },
      status: 200,
      present: (effect) => parseResponse(deletedContentResponseSchema, {
        id: ready.id,
        affectedBoardIds: effect.affectedBoardIds,
        history: effect.history,
        tombstone: effect.tombstone,
      }),
    });
  });

  app.post(`${contents}/:id/restore`, async (request, reply) => {
    const ready = await mutation(request, reply, session);
    if (!ready) return;
    const body = parsePart(restoreContentBodySchema, request.body);
    if (!body.ok) return sendFailure(reply, body);
    return restore(reply, db, ready, body.data.historyId, body.data.tombstoneRevision, (effect) => parseResponse(restoreContentResponseSchema, {
      content: required(effect.account.contents, ready.id, 'content'),
      ...effectFields(effect),
    }));
  });

  app.get(`${contents}/:id/usage`, async (request, reply) => {
    const user = await session(request, reply);
    if (!user) return;
    const id = pathId(request);
    if (!id.ok) return sendFailure(reply, id);
    const state = await readState(db, user.id);
    return sendResult(reply, usageOf(state.account, id.id));
  });

  app.post(`${contents}/:id/duplicate`, async (request, reply) => {
    const ready = await mutation(request, reply, session);
    if (!ready) return;
    const body = parsePart(duplicateContentBodySchema, request.body);
    if (!body.ok) return sendFailure(reply, body);
    const operation = { type: 'duplicate_content' as const, sourceId: ready.id, id: body.data.id, expectedRevision: body.data.expectedRevision };
    return commit(reply, db, ready.userId, operation, {
      clientId: ready.clientId,
      status: 201,
      present: (effect) => parseResponse(duplicateContentResponseSchema, {
        content: required(effect.account.contents, body.data.id, 'content'),
        materials: links(effect, 'content', body.data.id),
        ...effectFields(effect),
      }),
    });
  });

  app.put(`${contents}/:id/materials`, async (request, reply) => {
    const ready = await mutation(request, reply, session);
    if (!ready) return;
    const body = parsePart(materialsPutBodySchema, request.body);
    if (!body.ok) return sendFailure(reply, body);
    const operation = { type: 'put_content_materials' as const, contentId: ready.id, ...body.data };
    return commit(reply, db, ready.userId, operation, {
      clientId: ready.clientId,
      status: 200,
      present: (effect) => parseResponse(contentMaterialsResponseSchema, {
        content: required(effect.account.contents, ready.id, 'content'),
        materials: links(effect, 'content', ready.id),
        ...effectFields(effect),
      }),
    });
  });

  app.post(relations, async (request, reply) => {
    const user = await session(request, reply);
    if (!user) return;
    const body = parsePart(createRelationBodySchema, request.body);
    const client = readClient(request);
    if (!body.ok) return sendFailure(reply, body);
    if (!client.ok) return sendFailure(reply, client);
    const operation = { type: 'create_relation' as const, ...body.data };
    return commit(reply, db, user.id, operation, {
      clientId: client.clientId,
      ...(body.data.board ? { boardId: body.data.board.boardId, expectedBoardRevision: body.data.board.expectedRevision } : {}),
      status: 201,
      present: (effect) => parseResponse(relationResponseSchema, {
        relation: required(effect.account.relations, body.data.id, 'relation'),
        view: body.data.board
          ? effect.account.relationViews.find((view) => view.relationId === body.data.id && view.boardId === body.data.board?.boardId) ?? null
          : null,
        ...effectFields(effect),
      }),
    });
  });

  app.get(`${relations}/:id`, async (request, reply) => {
    const user = await session(request, reply);
    if (!user) return;
    const id = pathId(request);
    if (!id.ok) return sendFailure(reply, id);
    const state = await readState(db, user.id);
    const relation = state.account.relations.find((item) => item.id === id.id);
    if (!relation) return sendFailure(reply, notFound);
    return reply.code(200).send(parseResponse(relationDetailResponseSchema, {
      relation,
      materials: detailMaterials(state.account, 'relation', id.id),
    }));
  });

  app.patch(`${relations}/:id`, async (request, reply) => {
    const ready = await mutation(request, reply, session);
    if (!ready) return;
    const body = parsePart(patchRelationBodySchema, request.body);
    if (!body.ok) return sendFailure(reply, body);
    const operation = { type: 'patch_relation' as const, relationId: ready.id, ...body.data };
    return commit(reply, db, ready.userId, operation, {
      clientId: ready.clientId,
      status: 200,
      present: (effect) => parseResponse(relationResponseSchema, {
        relation: required(effect.account.relations, ready.id, 'relation'),
        view: null,
        ...effectFields(effect),
      }),
    });
  });

  app.delete(`${relations}/:id`, async (request, reply) => {
    const ready = await mutation(request, reply, session);
    if (!ready) return;
    const body = parsePart(deleteRevisionBodySchema, request.body);
    if (!body.ok) return sendFailure(reply, body);
    const operation = { type: 'delete_relation' as const, relationId: ready.id, expectedRevision: body.data.expectedRevision };
    return commit(reply, db, ready.userId, operation, {
      clientId: ready.clientId,
      primary: { kind: 'relation', id: ready.id },
      status: 200,
      present: (effect) => parseResponse(deletedContentResponseSchema, {
        id: ready.id,
        affectedBoardIds: effect.affectedBoardIds,
        history: effect.history,
        tombstone: effect.tombstone,
      }),
    });
  });

  app.post(`${relations}/:id/restore`, async (request, reply) => {
    const ready = await mutation(request, reply, session);
    if (!ready) return;
    const body = parsePart(restoreRelationBodySchema, request.body);
    if (!body.ok) return sendFailure(reply, body);
    return restore(reply, db, ready, body.data.historyId, body.data.tombstoneRevision, (effect) => parseResponse(restoreRelationResponseSchema, {
      relation: required(effect.account.relations, ready.id, 'relation'),
      ...effectFields(effect),
    }));
  });

  app.put(`${relations}/:id/materials`, async (request, reply) => {
    const ready = await mutation(request, reply, session);
    if (!ready) return;
    const body = parsePart(materialsPutBodySchema, request.body);
    if (!body.ok) return sendFailure(reply, body);
    const operation = { type: 'put_relation_materials' as const, relationId: ready.id, ...body.data };
    return commit(reply, db, ready.userId, operation, {
      clientId: ready.clientId,
      status: 200,
      present: (effect) => parseResponse(relationMaterialsResponseSchema, {
        relation: required(effect.account.relations, ready.id, 'relation'),
        materials: links(effect, 'relation', ready.id),
        ...effectFields(effect),
      }),
    });
  });

  app.post(`${CANVAS_API_PREFIX}/assets`, async (request, reply) => {
    const user = await session(request, reply);
    if (!user) return;
    const client = readClient(request);
    if (!client.ok) return sendFailure(reply, client);
    const upload = await readCanvasUpload(request);
    if (!upload.ok) return sendFailure(reply, upload);
    const created = await createAsset(db, user.id, upload.id, upload.mime, upload.bytes, nowStamp());
    if (!created.ok) return sendFailure(reply, created);
    publish(user.id, [liveEvent('asset', upload.id, null, client.clientId, null)]);
    return reply.code(201).send(created.body);
  });

  app.get(`${CANVAS_API_PREFIX}/assets/:id`, async (request, reply) => {
    const user = await session(request, reply);
    if (!user) return;
    const id = pathId(request);
    if (!id.ok) return sendFailure(reply, id);
    const file = await readAsset(db, user.id, id.id);
    if (!file) return sendFailure(reply, notFound);
    return reply.type(file.mime).send(file.bytes);
  });

  app.post(`${CANVAS_API_PREFIX}/history/:id/apply`, async (request, reply) => {
    const ready = await mutation(request, reply, session);
    if (!ready) return;
    const body = parsePart(historyApplyBodySchema, request.body);
    if (!body.ok) return sendFailure(reply, body);
    return finish(reply, ready.userId, applySavedHistory(
      db,
      ready.userId,
      ready.id,
      body.data.tombstoneRevision,
      ready.clientId,
      nowStamp(),
      null,
      (effect) => parseResponse(historyApplyResponseSchema, effectFields(effect)),
    ));
  });

  app.get(`${CANVAS_API_PREFIX}/search`, async (request, reply) => {
    const user = await session(request, reply);
    if (!user) return;
    const query = parsePart(searchQuerySchema, request.query);
    if (!query.ok) return sendFailure(reply, query);
    const state = await readState(db, user.id);
    const found = searchAccount(
      state.account,
      query.data.q,
      query.data.boardId,
      query.data.cursor,
      query.data.limit ?? CANVAS_SEARCH_LIMIT_DEFAULT,
    );
    if (!found.ok) return sendFailure(reply, found);
    return reply.code(200).send(parseResponse(canvasSearchResponseSchema, found.body));
  });

  await app.register(async (scope) => {
    scope.post(`${CANVAS_API_PREFIX}/import`, { bodyLimit: CANVAS_BACKUP_MAX_BYTES }, async (request, reply) => {
      const user = await session(request, reply);
      if (!user) return;
      const client = readClient(request);
      if (!client.ok) return sendFailure(reply, client);
      const body = parsePart(canvasImportBodySchema, request.body);
      if (!body.ok) return sendFailure(reply, body);
      const imported = await importDocument(db, user.id, body.data.source, body.data.document, nowStamp());
      if (!imported.ok) return sendFailure(reply, imported);
      const events = [
        ...imported.created.boards.map((board) => liveEvent('board', board.id, board.revision, client.clientId, null)),
        ...imported.created.contents.map((content) => liveEvent('content', content.id, content.revision, client.clientId, null)),
        ...imported.created.relations.map((relation) => liveEvent('relation', relation.id, relation.revision, client.clientId, null)),
        ...imported.created.assetIds.map((id) => liveEvent('asset', id, null, client.clientId, null)),
      ];
      publish(user.id, events);
      return reply.code(201).send(imported.body);
    });

    scope.setErrorHandler((error, _request, reply) => {
      if (isBackupTooLarge(error)) {
        return reply.code(413).send({ error: { code: 'payload_too_large', message: canvasMessages.backupTooBig } });
      }
      const status = statusCode(error);
      if (status === 400) return reply.code(400).send({ error: { code: 'invalid_body', message: canvasMessages.invalidBody } });
      const message = error instanceof Error ? error.message : canvasMessages.invalidBody;
      return reply.code(status && status >= 400 ? status : 500).send({ error: { code: 'invalid_body', message } });
    });
  });
}

type Ready = { userId: string; id: string; clientId: string | null };

async function mutation(request: FastifyRequest, reply: FastifyReply, session: SessionLookup): Promise<Ready | undefined> {
  const user = await session(request, reply);
  if (!user) return;
  const id = pathId(request);
  if (!id.ok) {
    sendFailure(reply, id);
    return;
  }
  const client = readClient(request);
  if (!client.ok) {
    sendFailure(reply, client);
    return;
  }
  return { userId: user.id, id: id.id, clientId: client.clientId };
}

function commit<T>(
  reply: FastifyReply,
  db: Database,
  userId: string,
  operation: DomainOperation,
  input: {
    clientId: string | null;
    mutationId?: string | null;
    boardId?: string;
    expectedBoardRevision?: number;
    primary?: { kind: 'content' | 'board' | 'relation'; id: string } | null;
    ignoreAffectedBoardId?: string | null;
    status: number;
    receipt?: { boardId: string; mutationId: string; fingerprint: string };
    present: (effect: Committed) => T;
  },
) {
  return finish(reply, userId, commitOperation(db, userId, nowStamp(), {
    operation,
    forward: operation,
    clientId: input.clientId,
    mutationId: input.mutationId ?? null,
    ...(input.boardId ? { boardId: input.boardId } : {}),
    ...(input.expectedBoardRevision !== undefined ? { expectedBoardRevision: input.expectedBoardRevision } : {}),
    primary: input.primary ?? null,
    ...(input.ignoreAffectedBoardId !== undefined ? { ignoreAffectedBoardId: input.ignoreAffectedBoardId } : {}),
    status: input.status,
    ...(input.receipt ? { receipt: input.receipt } : {}),
    present: input.present,
  }));
}

function finish<T>(reply: FastifyReply, userId: string, outcome: Promise<Outcome<T>>) {
  return outcome.then((result) => {
    if (!result.ok) return sendFailure(reply, result);
    publish(userId, result.events);
    return reply.code(result.status).send(result.body);
  });
}

function restore<T>(
  reply: FastifyReply,
  db: Database,
  ready: Ready,
  historyId: string,
  tombstoneRevision: number,
  present: (effect: Committed) => T,
) {
  return finish(reply, ready.userId, applySavedHistory(
    db,
    ready.userId,
    historyId,
    tombstoneRevision,
    ready.clientId,
    nowStamp(),
    ready.id,
    present,
  ));
}

function publish(userId: string, events: readonly CanvasLiveEvent[]): void {
  for (const event of events) publishCanvasLive(userId, event.clientId, JSON.stringify(event));
}

function liveEvent(
  resource: CanvasLiveEvent['resource'],
  id: string,
  revision: number | null,
  clientId: string | null,
  mutationId: string | null,
): CanvasLiveEvent {
  return parseResponse(canvasLiveEventSchema, { type: 'canvas_changed', resource, id, revision, clientId, mutationId });
}

function effectFields(effect: Committed) {
  return {
    history: effect.history,
    tombstone: effect.tombstone,
    affectedBoardIds: effect.affectedBoardIds,
  };
}

function links(effect: Committed, ownerKind: 'content' | 'relation', ownerId: string) {
  return effect.account.materials
    .filter((link) => link.ownerKind === ownerKind && link.ownerId === ownerId)
    .sort((left, right) => left.order - right.order);
}

function required<T extends { id: string }>(items: readonly T[], id: string, label: string): T {
  const found = items.find((item) => item.id === id);
  if (!found) throw new Error(`${label} missing after write`);
  return found;
}

function commandPrimary(command: BoardCommand): { kind: 'content'; id: string } | null {
  if (command.type === 'revert_created_content') return { kind: 'content', id: command.contentId };
  return null;
}

function sendResult(reply: FastifyReply, result: { ok: true; status: number; body: unknown } | CanvasFailure) {
  if (!result.ok) return sendFailure(reply, result);
  return reply.code(result.status).send(result.body);
}

function sendFailure(reply: FastifyReply, failure: CanvasFailure) {
  return reply.code(failure.status).send(failure.body);
}

function pathId(request: FastifyRequest): { ok: true; id: string } | CanvasFailure {
  const parsed = idParamsSchema.safeParse(request.params);
  if (!parsed.success) return failZod(parsed.error);
  return { ok: true, id: parsed.data.id };
}

function parsePart<T>(schema: ZodType<T>, value: unknown): { ok: true; data: T } | CanvasFailure {
  const parsed = schema.safeParse(value);
  if (!parsed.success) return failZod(parsed.error);
  return { ok: true, data: parsed.data };
}

function readClient(request: FastifyRequest): { ok: true; clientId: string | null } | CanvasFailure {
  const raw = request.headers[CANVAS_CLIENT_HEADER];
  if (raw === undefined) return { ok: true, clientId: null };
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined) return { ok: true, clientId: null };
  const parsed = clientIdHeaderSchema.safeParse(value);
  if (!parsed.success) return failZod(parsed.error);
  return { ok: true, clientId: parsed.data };
}

function isBackupTooLarge(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error ? error.code : undefined;
  return code === 'FST_ERR_CTP_BODY_TOO_LARGE' || statusCode(error) === 413;
}

function statusCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object' || !('statusCode' in error)) return undefined;
  return typeof error.statusCode === 'number' ? error.statusCode : undefined;
}
