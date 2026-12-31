import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canvasLiveEventSchema, canvasMessages } from '@unfold/dto';
import { and, eq, inArray, or } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { createDb, createPool } from '../db/client.js';
import {
  canvasAssetRefs,
  canvasAssets,
  canvasBoardItems,
  canvasBoards,
  canvasCommandReceipts,
  canvasContents,
  canvasHistory,
  canvasHistoryEffects,
  canvasMaterialLinks,
  canvasRelationViews,
  canvasRelations,
  canvasResourceHeads,
  canvasTombstones,
  users,
} from '../db/schema.js';
import { exportBoard } from './catalog.js';
import { removeCanvasAssets } from './files.js';
import { readState, type CanvasState } from './store.js';

const seedUsername = process.env.SEED_USERNAME;
const seedPassword = process.env.SEED_PASSWORD;
if (!seedUsername) throw new Error('SEED_USERNAME is not set');
if (!seedPassword) throw new Error('SEED_PASSWORD is not set');

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const pngDeep = Buffer.concat([png, Buffer.from([7])]);

type Snapshot = {
  contents: Set<string>;
  boards: Set<string>;
  relations: Set<string>;
  assets: Set<string>;
  items: Set<string>;
  history: Set<string>;
};

describe('画布工作区', () => {
  let app: FastifyInstance;
  let ownerCookie = '';
  let otherCookie = '';
  let otherUsername = '';
  let seedSnapshot: Snapshot | null = null;

  beforeAll(async () => {
    await migrateCanvas();
    app = await buildApp();
    await app.ready();
    ownerCookie = await login(app, seedUsername, seedPassword);
    otherUsername = `c${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const password = `c${randomUUID().replaceAll('-', '')}`;
    const registered = await app.inject({
      method: 'POST',
      url: '/api/register',
      payload: { username: otherUsername, password },
    });
    expect(registered.statusCode, registered.body).toBe(201);
    otherCookie = cookiePair(registered.headers['set-cookie']);
    seedSnapshot = await capture(seedUsername);
  }, 60_000);

  afterAll(async () => {
    await app.close();
    const pool = createPool();
    const db = createDb(pool);
    try {
      if (seedSnapshot) await removeNewCanvas(db, seedUsername, seedSnapshot);
      await removeNewCanvas(db, otherUsername, emptySnapshot());
      await db.delete(users).where(eq(users.username, otherUsername));
    } finally {
      await pool.end();
    }
  }, 60_000);

  it('跨账号访问和跨账号引用都是 404，悬空资产不会留下正文', async () => {
    const title = `隔离${randomUUID().slice(0, 8)}`;
    const boardId = await makeBoard(app, ownerCookie, title);
    const content = await makeText(app, ownerCookie, '隔离正文', '只有主人看得到');
    const otherContent = await makeText(app, ownerCookie, '另一份', '终点');
    const relation = await makeRelation(app, ownerCookie, content.id, otherContent.id, '隔离关系');
    const assetId = await uploadPng(app, ownerCookie);

    const paths = [
      `/api/canvas/boards/${boardId}`,
      `/api/canvas/boards/${boardId}/snapshot`,
      `/api/canvas/boards/${boardId}/export`,
      `/api/canvas/contents/${content.id}`,
      `/api/canvas/contents/${content.id}/usage`,
      `/api/canvas/relations/${relation.id}`,
      `/api/canvas/assets/${assetId}`,
    ];
    for (const url of paths) {
      const res = await app.inject({ method: 'GET', url, headers: { cookie: otherCookie } });
      expectError(res, 404, 'not_found');
    }

    const listed = await app.inject({ method: 'GET', url: '/api/canvas/boards', headers: { cookie: otherCookie } });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json().items.some((item: { title: string }) => item.title === title)).toBe(false);

    const command = await sendCommand(app, otherCookie, boardId, 1, {
      type: 'place_content',
      item: contentItem(randomUUID(), content.id),
    });
    expectError(command, 404, 'not_found');

    const materials = await app.inject({
      method: 'PUT',
      url: `/api/canvas/contents/${content.id}/materials`,
      headers: { cookie: otherCookie },
      payload: { expectedRevision: 1, materialIds: [otherContent.id] },
    });
    expectError(materials, 404, 'not_found');

    const borrowed = await app.inject({
      method: 'POST',
      url: '/api/canvas/contents',
      headers: { cookie: otherCookie },
      payload: imageBody(randomUUID(), assetId),
    });
    expectError(borrowed, 404, 'not_found');

    const linked = await app.inject({
      method: 'POST',
      url: '/api/canvas/relations',
      headers: { cookie: otherCookie },
      payload: { id: randomUUID(), fromContentId: content.id, toContentId: otherContent.id, label: '越权', description: '' },
    });
    expectError(linked, 404, 'not_found');

    const ref = await sendCommand(app, ownerCookie, boardId, 1, {
      type: 'place_board_ref',
      item: {
        id: randomUUID(),
        kind: 'board_ref',
        targetBoardId: randomUUID(),
        regionId: null,
        treeParentItemId: null,
        order: 0,
        position: { x: 40, y: 40 },
        size: { width: 280, height: 160 },
        display: 'compact',
        style: null,
        collapsed: false,
      },
    });
    expectError(ref, 404, 'not_found');

    const otherBoard = await makeBoard(app, otherCookie, '别人的画布');
    const crossRef = await sendCommand(app, ownerCookie, boardId, 1, {
      type: 'place_board_ref',
      item: {
        id: randomUUID(),
        kind: 'board_ref',
        targetBoardId: otherBoard,
        regionId: null,
        treeParentItemId: null,
        order: 0,
        position: { x: 80, y: 80 },
        size: { width: 280, height: 160 },
        display: 'compact',
        style: null,
        collapsed: false,
      },
    });
    expectError(crossRef, 404, 'not_found');

    const danglingId = randomUUID();
    const dangling = await sendCommand(app, ownerCookie, boardId, 1, {
      type: 'create_content_and_place',
      content: imageBody(danglingId, randomUUID()),
      item: contentItem(randomUUID(), danglingId),
    });
    expectError(dangling, 400, 'invalid_body');
    expect(dangling.json().error.message).toBe(canvasMessages.dangling);
    const missing = await app.inject({
      method: 'GET',
      url: `/api/canvas/contents/${danglingId}`,
      headers: { cookie: ownerCookie },
    });
    expectError(missing, 404, 'not_found');
    const board = await app.inject({ method: 'GET', url: `/api/canvas/boards/${boardId}`, headers: { cookie: ownerCookie } });
    expect(board.statusCode, board.body).toBe(200);
    expect(board.json().board.revision).toBe(1);
  }, 60_000);

  it('修订冲突、回执重试和不同正文会按契约返回', async () => {
    const boardId = await makeBoard(app, ownerCookie, '回执');
    const content = await makeText(app, ownerCookie, '原标题', '正文');
    const stale = await app.inject({
      method: 'PATCH',
      url: `/api/canvas/contents/${content.id}`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: 9, title: '不会写成' },
    });
    expectError(stale, 409, 'conflict');
    expect(stale.json().error.message).toBe(canvasMessages.contentRevision);

    const right = await makeText(app, ownerCookie, '关系甲', '甲');
    const left = await makeText(app, ownerCookie, '关系乙', '乙');
    const relation = await makeRelation(app, ownerCookie, left.id, right.id, '旧标签');
    const staleRelation = await app.inject({
      method: 'PATCH',
      url: `/api/canvas/relations/${relation.id}`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: 9, label: '新标签' },
    });
    expectError(staleRelation, 409, 'conflict');
    expect(staleRelation.json().error.message).toBe(canvasMessages.relationRevision);

    const item = contentItem(randomUUID(), content.id, { x: 40, y: 40 });
    const mutationId = randomUUID();
    const placed = await sendCommand(app, ownerCookie, boardId, 1, { type: 'place_content', item }, mutationId);
    expect(placed.statusCode, placed.body).toBe(200);
    expect(placed.json().replayed).toBe(false);
    const revision = placed.json().revision as number;

    const staleCommand = await sendCommand(app, ownerCookie, boardId, 1, {
      type: 'move_resize',
      items: [{ id: item.id, position: { x: 80, y: 80 }, size: { width: 280, height: 160 } }],
    });
    expectError(staleCommand, 409, 'conflict');
    expect(staleCommand.json().error.message).toBe(canvasMessages.boardRevision);

    const replay = await app.inject({
      method: 'POST',
      url: `/api/canvas/boards/${boardId}/commands`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: 1, mutationId, command: { type: 'place_content', item } },
    });
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json().replayed).toBe(true);
    expect(replay.json().revision).toBe(revision);

    const restarted = await buildApp();
    try {
      const again = await restarted.inject({
        method: 'POST',
        url: `/api/canvas/boards/${boardId}/commands`,
        headers: { cookie: ownerCookie },
        payload: { expectedRevision: 1, mutationId, command: { type: 'place_content', item } },
      });
      expect(again.statusCode, again.body).toBe(200);
      expect(again.json().replayed).toBe(true);
      expect(again.json().revision).toBe(revision);
    } finally {
      await restarted.close();
    }
    const shot = await app.inject({ method: 'GET', url: `/api/canvas/boards/${boardId}/snapshot`, headers: { cookie: ownerCookie } });
    expect(shot.statusCode, shot.body).toBe(200);
    expect(shot.json().items.filter((entry: { id: string }) => entry.id === item.id)).toHaveLength(1);

    const changed = await app.inject({
      method: 'POST',
      url: `/api/canvas/boards/${boardId}/commands`,
      headers: { cookie: ownerCookie },
      payload: {
        expectedRevision: revision,
        mutationId,
        command: { type: 'place_content', item: { ...item, position: { x: 120, y: 40 } } },
      },
    });
    expectError(changed, 409, 'conflict');
    expect(changed.json().error.message).toBe(canvasMessages.mutationMismatch);
  }, 60_000);

  it('同时把两份内容互相设为材料时，只有一条能写下', async () => {
    const first = await makeText(app, ownerCookie, '材料甲', '甲');
    const second = await makeText(app, ownerCookie, '材料乙', '乙');
    const [left, right] = await Promise.all([
      app.inject({
        method: 'PUT',
        url: `/api/canvas/contents/${first.id}/materials`,
        headers: { cookie: ownerCookie },
        payload: { expectedRevision: 1, materialIds: [second.id] },
      }),
      app.inject({
        method: 'PUT',
        url: `/api/canvas/contents/${second.id}/materials`,
        headers: { cookie: ownerCookie },
        payload: { expectedRevision: 1, materialIds: [first.id] },
      }),
    ]);
    const statuses = [left.statusCode, right.statusCode].sort((a, b) => a - b);
    expect(statuses, JSON.stringify([left.json(), right.json()])).toEqual([200, 400]);
    const rejected = left.statusCode === 400 ? left : right;
    expect(rejected.json().error.code).toBe('invalid_body');
    expect(rejected.json().error.message).toBe(canvasMessages.materialCycle);
  }, 60_000);

  it('文稿图片和独立图片共用文件，移走展示或删掉其中一份都不删文件', async () => {
    const assetId = await uploadPng(app, ownerCookie);
    const manuscriptId = randomUUID();
    const manuscript = await app.inject({
      method: 'POST',
      url: '/api/canvas/contents',
      headers: { cookie: ownerCookie },
      payload: {
        id: manuscriptId,
        title: '文稿',
        summary: '',
        kind: 'text',
        payload: {
          doc: {
            type: 'doc',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: '文稿里的图' }] },
              { type: 'image', attrs: { src: assetId, alt: '点' } },
            ],
          },
        },
        template: null,
        attributes: {},
      },
    });
    expect(manuscript.statusCode, manuscript.body).toBe(201);
    expect(manuscript.json().content.payload.plain).toContain('文稿里的图');

    const external = await app.inject({
      method: 'POST',
      url: '/api/canvas/contents',
      headers: { cookie: ownerCookie },
      payload: {
        id: randomUUID(),
        title: '外链',
        summary: '',
        kind: 'text',
        payload: { doc: { type: 'doc', content: [{ type: 'image', attrs: { src: 'https://example.com/a.png' } }] } },
        template: null,
        attributes: {},
      },
    });
    expectError(external, 400, 'invalid_body');

    const image = await app.inject({
      method: 'POST',
      url: '/api/canvas/contents',
      headers: { cookie: ownerCookie },
      payload: imageBody(randomUUID(), assetId),
    });
    expect(image.statusCode, image.body).toBe(201);
    const imageId = image.json().content.id as string;

    const boardId = await makeBoard(app, ownerCookie, '图片画布');
    const itemId = randomUUID();
    const placed = await sendCommand(app, ownerCookie, boardId, 1, {
      type: 'place_content',
      item: contentItem(itemId, imageId, { x: 40, y: 40 }, { width: 280, height: 160 }, null),
    });
    expect(placed.statusCode, placed.body).toBe(200);
    const removed = await sendCommand(app, ownerCookie, boardId, placed.json().revision, {
      type: 'remove_items',
      itemIds: [itemId],
    });
    expect(removed.statusCode, removed.body).toBe(200);
    const kept = await app.inject({ method: 'GET', url: `/api/canvas/contents/${imageId}`, headers: { cookie: ownerCookie } });
    expect(kept.statusCode, kept.body).toBe(200);
    await expectAsset(app, ownerCookie, assetId, 'image/png', png);

    const usage = await app.inject({ method: 'GET', url: `/api/canvas/contents/${imageId}/usage`, headers: { cookie: ownerCookie } });
    expect(usage.statusCode, usage.body).toBe(200);
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/canvas/contents/${imageId}`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: 1, fingerprint: usage.json().fingerprint },
    });
    expect(deleted.statusCode, deleted.body).toBe(200);
    await expectAsset(app, ownerCookie, assetId, 'image/png', png);
    const hidden = await app.inject({ method: 'GET', url: `/api/canvas/assets/${assetId}`, headers: { cookie: otherCookie } });
    expectError(hidden, 404, 'not_found');
  }, 60_000);

  it('搜索能命中正文、代码、公式、模板和关系，也能找回未放置内容', async () => {
    const boardId = await makeBoard(app, ownerCookie, '检索画布');
    const loose = await makeText(app, ownerCookie, '散页', '未放置的甲骨文');
    const codeId = randomUUID();
    const code = await app.inject({
      method: 'POST',
      url: '/api/canvas/contents',
      headers: { cookie: ownerCookie },
      payload: {
        id: codeId,
        title: '代码',
        summary: '',
        kind: 'code',
        payload: { language: 'ts', source: 'function 检索命中() { return 1 }' },
        template: null,
        attributes: {},
      },
    });
    expect(code.statusCode, code.body).toBe(201);
    const formula = await app.inject({
      method: 'POST',
      url: '/api/canvas/contents',
      headers: { cookie: ownerCookie },
      payload: {
        id: randomUUID(),
        title: '公式',
        summary: '',
        kind: 'formula',
        payload: { latex: '\\alpha+\\beta' },
        template: null,
        attributes: {},
      },
    });
    expect(formula.statusCode, formula.body).toBe(201);
    const person = await app.inject({
      method: 'POST',
      url: '/api/canvas/contents',
      headers: { cookie: ownerCookie },
      payload: {
        id: randomUUID(),
        title: '人物',
        summary: '',
        kind: 'text',
        payload: { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '传记' }] }] } },
        template: 'person',
        attributes: { identity: '屈原' },
      },
    });
    expect(person.statusCode, person.body).toBe(201);
    const peer = await makeText(app, ownerCookie, '学生', '课堂');
    let revision = 1;
    for (const contentId of [codeId, peer.id]) {
      const placed = await sendCommand(app, ownerCookie, boardId, revision, {
        type: 'place_content',
        item: contentItem(
          randomUUID(),
          contentId,
          { x: revision * 80, y: 40 },
          { width: 280, height: 160 },
          contentId === codeId ? null : 'card',
        ),
      });
      expect(placed.statusCode, placed.body).toBe(200);
      revision = placed.json().revision;
    }
    const relation = await app.inject({
      method: 'POST',
      url: '/api/canvas/relations',
      headers: { cookie: ownerCookie },
      payload: {
        id: randomUUID(),
        fromContentId: codeId,
        toContentId: peer.id,
        label: '师生',
        description: '课堂',
        board: { boardId, expectedRevision: revision, fromItemId: null, toItemId: null, hidden: false, appearance: null },
      },
    });
    expect(relation.statusCode, relation.body).toBe(201);

    const looseHit = await search(app, ownerCookie, '甲骨文');
    expect(looseHit.some((hit) => hit.id === loose.id && hit.boardId === null && hit.itemId === null)).toBe(true);
    const codeHit = await search(app, ownerCookie, '检索命中');
    expect(codeHit.some((hit) => hit.id === codeId && hit.boardId === boardId)).toBe(true);
    const formulaHit = await search(app, ownerCookie, 'alpha');
    expect(formulaHit.some((hit) => hit.id === formula.json().content.id)).toBe(true);
    const personHit = await search(app, ownerCookie, '屈原');
    expect(personHit.some((hit) => hit.id === person.json().content.id)).toBe(true);
    const relationHit = await search(app, ownerCookie, '师生');
    expect(relationHit.some((hit) => hit.kind === 'relation' && hit.title === '师生')).toBe(true);

    const scoped = await search(app, ownerCookie, '甲骨文', boardId);
    expect(scoped.some((hit) => hit.id === loose.id)).toBe(false);
    const scopedCode = await search(app, ownerCookie, '检索命中', boardId);
    expect(scopedCode.some((hit) => hit.id === codeId)).toBe(true);
    const hidden = await search(app, otherCookie, '甲骨文');
    expect(hidden.some((hit) => hit.id === loose.id)).toBe(false);
  }, 60_000);

  it('导出再导入会换成新标识，原型 v2 可导入，自环和外链会被拒绝', async () => {
    const title = `导出${randomUUID().slice(0, 8)}`;
    const boardId = await makeBoard(app, ownerCookie, title);
    const content = await makeText(app, ownerCookie, '导出正文', '可以带回去');
    const placed = await sendCommand(app, ownerCookie, boardId, 1, {
      type: 'place_content',
      item: contentItem(randomUUID(), content.id),
    });
    expect(placed.statusCode, placed.body).toBe(200);
    const exported = await app.inject({ method: 'GET', url: `/api/canvas/boards/${boardId}/export`, headers: { cookie: ownerCookie } });
    expect(exported.statusCode, exported.body).toBe(200);
    const imported = await app.inject({
      method: 'POST',
      url: '/api/canvas/import',
      headers: { cookie: ownerCookie },
      payload: { source: 'backup', document: exported.json() },
    });
    expect(imported.statusCode, imported.body).toBe(201);
    expect(imported.json().boardIds).toHaveLength(1);
    expect(imported.json().boardIds[0]).not.toBe(boardId);
    const original = await app.inject({ method: 'GET', url: `/api/canvas/boards/${boardId}`, headers: { cookie: ownerCookie } });
    expect(original.statusCode, original.body).toBe(200);
    const copy = await app.inject({
      method: 'GET',
      url: `/api/canvas/boards/${imported.json().boardIds[0]}/snapshot`,
      headers: { cookie: ownerCookie },
    });
    expect(copy.statusCode, copy.body).toBe(200);
    expect(copy.json().contents.some((item: { title: string; id: string }) => item.title === '导出正文' && item.id !== content.id)).toBe(true);

    const prototypeTitle = `原型${randomUUID().slice(0, 8)}`;
    const prototype = await app.inject({
      method: 'POST',
      url: '/api/canvas/import',
      headers: { cookie: ownerCookie },
      payload: {
        source: 'prototype-v2',
        document: {
          version: 2,
          title: prototypeTitle,
          contents: [
            { id: 'note', kind: 'note', title: '想法', body: '第一行\n第二行', materialIds: [] },
            { id: 'pic', kind: 'image', title: '图', body: '', src: '/inspiration.svg', materialIds: [] },
          ],
          nodes: [
            { id: 'a', type: 'content', position: { x: 10, y: 20 }, data: { contentId: 'note', view: 'summary' } },
            { id: 'b', type: 'content', position: { x: 40, y: 50 }, data: { contentId: 'pic' } },
          ],
          edges: [],
        },
      },
    });
    expect(prototype.statusCode, prototype.body).toBe(201);
    const shot = await app.inject({
      method: 'GET',
      url: `/api/canvas/boards/${prototype.json().boardIds[0]}/snapshot`,
      headers: { cookie: ownerCookie },
    });
    expect(shot.statusCode, shot.body).toBe(200);
    const note = shot.json().contents.find((item: { title: string }) => item.title === '想法');
    expect(note.kind).toBe('text');
    expect(note.payload.plain).toBe('第一行\n第二行');
    const picture = shot.json().contents.find((item: { title: string }) => item.title === '图');
    await expectAsset(app, ownerCookie, picture.payload.assetId, 'image/svg+xml');

    const selfTitle = `自环${randomUUID().slice(0, 8)}`;
    const self = await app.inject({
      method: 'POST',
      url: '/api/canvas/import',
      headers: { cookie: ownerCookie },
      payload: {
        source: 'prototype-v2',
        document: {
          version: 2,
          title: selfTitle,
          contents: [{ id: 'note', kind: 'text', title: '想法', body: '正文', materialIds: [] }],
          nodes: [
            { id: 'a', type: 'content', position: { x: 0, y: 0 }, data: { contentId: 'note' } },
            { id: 'b', type: 'content', position: { x: 200, y: 0 }, data: { contentId: 'note' } },
          ],
          edges: [{ id: 'e', source: 'a', target: 'b', label: '同' }],
        },
      },
    });
    expectError(self, 400, 'invalid_body');
    expect(self.json().error.message).toBe(canvasMessages.prototypeSelf);

    const remote = await app.inject({
      method: 'POST',
      url: '/api/canvas/import',
      headers: { cookie: ownerCookie },
      payload: {
        source: 'prototype-v2',
        document: {
          version: 2,
          title: `外链${randomUUID().slice(0, 8)}`,
          contents: [{ id: 'pic', kind: 'image', title: '外链', body: '', src: 'https://example.com/a.png', materialIds: [] }],
          nodes: [{ id: 'a', type: 'content', position: { x: 0, y: 0 }, data: { contentId: 'pic' } }],
          edges: [],
        },
      },
    });
    expectError(remote, 400, 'invalid_body');
    expect(remote.json().error.message).toBe(canvasMessages.imageUrl);
    const boards = await app.inject({ method: 'GET', url: '/api/canvas/boards?limit=100', headers: { cookie: ownerCookie } });
    expect(boards.json().items.some((item: { title: string }) => item.title === selfTitle)).toBe(false);
  }, 60_000);

  it('删除展示或画布会留下正文；删除正文会清掉关系、材料和另一块画布上的展示，并能恢复', async () => {
    const boardA = await makeBoard(app, ownerCookie, '画布甲');
    const boardB = await makeBoard(app, ownerCookie, '画布乙');
    const onlyBoard = await makeBoard(app, ownerCookie, '只放一次');
    const main = await makeText(app, ownerCookie, '会被删的正文', '还在');
    const side = await makeText(app, ownerCookie, '关系另一端', '留着');
    const material = await makeText(app, ownerCookie, '材料', '引用');
    const only = await makeText(app, ownerCookie, '只属于一块画布', '留下');
    let revisionA = 1;
    let revisionB = 1;
    const itemA = randomUUID();
    const itemB = randomUUID();
    const placedA = await sendCommand(app, ownerCookie, boardA, revisionA, { type: 'place_content', item: contentItem(itemA, main.id, { x: 40, y: 40 }) });
    expect(placedA.statusCode, placedA.body).toBe(200);
    revisionA = placedA.json().revision;
    const placedB = await sendCommand(app, ownerCookie, boardB, revisionB, { type: 'place_content', item: contentItem(itemB, main.id, { x: 80, y: 40 }) });
    expect(placedB.statusCode, placedB.body).toBe(200);
    revisionB = placedB.json().revision;
    const placedSide = await sendCommand(app, ownerCookie, boardB, revisionB, { type: 'place_content', item: contentItem(randomUUID(), side.id, { x: 360, y: 40 }) });
    expect(placedSide.statusCode, placedSide.body).toBe(200);
    revisionB = placedSide.json().revision;
    const placedOnly = await sendCommand(app, ownerCookie, onlyBoard, 1, { type: 'place_content', item: contentItem(randomUUID(), only.id) });
    expect(placedOnly.statusCode, placedOnly.body).toBe(200);

    const removed = await sendCommand(app, ownerCookie, boardA, revisionA, { type: 'remove_items', itemIds: [itemA] });
    expect(removed.statusCode, removed.body).toBe(200);
    revisionA = removed.json().revision;
    const still = await app.inject({ method: 'GET', url: `/api/canvas/contents/${main.id}`, headers: { cookie: ownerCookie } });
    expect(still.statusCode, still.body).toBe(200);

    const relation = await makeRelation(app, ownerCookie, main.id, side.id, '关联', {
      boardId: boardB,
      expectedRevision: revisionB,
      fromItemId: null,
      toItemId: null,
      hidden: false,
      appearance: null,
    });
    const linked = await app.inject({
      method: 'PUT',
      url: `/api/canvas/contents/${main.id}/materials`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: 1, materialIds: [material.id] },
    });
    expect(linked.statusCode, linked.body).toBe(200);
    const usage = await app.inject({ method: 'GET', url: `/api/canvas/contents/${main.id}/usage`, headers: { cookie: ownerCookie } });
    expect(usage.statusCode, usage.body).toBe(200);
    const beforeB = await app.inject({ method: 'GET', url: `/api/canvas/boards/${boardB}`, headers: { cookie: ownerCookie } });
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/canvas/contents/${main.id}`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: linked.json().content.revision, fingerprint: usage.json().fingerprint },
    });
    expect(deleted.statusCode, deleted.body).toBe(200);
    expect(deleted.json().tombstone.open).toBe(true);
    expect(deleted.json().affectedBoardIds).toContain(boardB);
    const gone = await app.inject({ method: 'GET', url: `/api/canvas/contents/${main.id}`, headers: { cookie: ownerCookie } });
    expectError(gone, 404, 'not_found');
    const relationGone = await app.inject({ method: 'GET', url: `/api/canvas/relations/${relation.id}`, headers: { cookie: ownerCookie } });
    expectError(relationGone, 404, 'not_found');
    const afterB = await app.inject({ method: 'GET', url: `/api/canvas/boards/${boardB}/snapshot`, headers: { cookie: ownerCookie } });
    expect(afterB.json().board.revision).toBeGreaterThan(beforeB.json().board.revision);
    expect(afterB.json().items.some((item: { kind: string; contentId?: string }) => item.kind === 'content' && item.contentId === main.id)).toBe(false);
    const retry = await app.inject({
      method: 'DELETE',
      url: `/api/canvas/contents/${main.id}`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: linked.json().content.revision, fingerprint: usage.json().fingerprint },
    });
    expectError(retry, 404, 'not_found');

    const restored = await app.inject({
      method: 'POST',
      url: `/api/canvas/contents/${main.id}/restore`,
      headers: { cookie: ownerCookie },
      payload: { historyId: deleted.json().history.id, tombstoneRevision: deleted.json().tombstone.revision },
    });
    expect(restored.statusCode, restored.body).toBe(200);
    const back = await app.inject({ method: 'GET', url: `/api/canvas/contents/${main.id}`, headers: { cookie: ownerCookie } });
    expect(back.statusCode, back.body).toBe(200);
    const relationBack = await app.inject({ method: 'GET', url: `/api/canvas/relations/${relation.id}`, headers: { cookie: ownerCookie } });
    expect(relationBack.statusCode, relationBack.body).toBe(200);

    const droppedBoard = await app.inject({
      method: 'DELETE',
      url: `/api/canvas/boards/${onlyBoard}`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: placedOnly.json().revision },
    });
    expect(droppedBoard.statusCode, droppedBoard.body).toBe(200);
    const onlyLeft = await app.inject({ method: 'GET', url: `/api/canvas/contents/${only.id}`, headers: { cookie: ownerCookie } });
    expect(onlyLeft.statusCode, onlyLeft.body).toBe(200);
    const boardGone = await app.inject({ method: 'GET', url: `/api/canvas/boards/${onlyBoard}`, headers: { cookie: ownerCookie } });
    expectError(boardGone, 404, 'not_found');
  }, 60_000);

  it('历史可以撤销再重做', async () => {
    const content = await makeText(app, ownerCookie, '历史标题', '历史正文');
    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/canvas/contents/${content.id}`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: 1, title: '改过的标题' },
    });
    expect(patched.statusCode, patched.body).toBe(200);
    const wrong = await app.inject({
      method: 'POST',
      url: `/api/canvas/history/${patched.json().history.id}/apply`,
      headers: { cookie: ownerCookie },
      payload: { tombstoneRevision: 1 },
    });
    expectError(wrong, 400, 'invalid_body');
    const undone = await app.inject({
      method: 'POST',
      url: `/api/canvas/history/${patched.json().history.id}/apply`,
      headers: { cookie: ownerCookie },
      payload: { tombstoneRevision: null },
    });
    expect(undone.statusCode, undone.body).toBe(200);
    const reverted = await app.inject({ method: 'GET', url: `/api/canvas/contents/${content.id}`, headers: { cookie: ownerCookie } });
    expect(reverted.json().content.title).toBe('历史标题');
    const twice = await app.inject({
      method: 'POST',
      url: `/api/canvas/history/${patched.json().history.id}/apply`,
      headers: { cookie: ownerCookie },
      payload: { tombstoneRevision: null },
    });
    expectError(twice, 409, 'conflict');
    const redone = await app.inject({
      method: 'POST',
      url: `/api/canvas/history/${undone.json().history.id}/apply`,
      headers: { cookie: ownerCookie },
      payload: { tombstoneRevision: null },
    });
    expect(redone.statusCode, redone.body).toBe(200);
    const after = await app.inject({ method: 'GET', url: `/api/canvas/contents/${content.id}`, headers: { cookie: ownerCookie } });
    expect(after.json().content.title).toBe('改过的标题');
  }, 60_000);

  it('脑图可以成组、加子题、移出再加入', async () => {
    const boardId = await makeBoard(app, ownerCookie, '脑图');
    const root = await makeText(app, ownerCookie, '根', '根');
    const sibling = await makeText(app, ownerCookie, '旁支', '旁支');
    const rootItem = randomUUID();
    const siblingItem = randomUUID();
    const regionId = randomUUID();
    let revision = 1;
    const first = await sendCommand(app, ownerCookie, boardId, revision, {
      type: 'place_content',
      item: contentItem(rootItem, root.id, { x: 40, y: 40 }, { width: 200, height: 80 }),
    });
    expect(first.statusCode, first.body).toBe(200);
    revision = first.json().revision;
    const second = await sendCommand(app, ownerCookie, boardId, revision, {
      type: 'place_content',
      item: contentItem(siblingItem, sibling.id, { x: 400, y: 40 }, { width: 200, height: 80 }),
    });
    expect(second.statusCode, second.body).toBe(200);
    revision = second.json().revision;
    const grouped = await sendCommand(app, ownerCookie, boardId, revision, {
      type: 'group',
      regionId,
      layout: 'mindmap',
      title: '脑图',
      itemIds: [rootItem, siblingItem],
      rootItemId: rootItem,
    });
    expect(grouped.statusCode, grouped.body).toBe(200);
    revision = grouped.json().revision;
    const childId = randomUUID();
    const childItem = randomUUID();
    const added = await sendCommand(app, ownerCookie, boardId, revision, {
      type: 'add_mindmap_item',
      regionId,
      mode: 'child',
      anchorItemId: rootItem,
      content: textPayload(childId, '子题', '子'),
      itemId: childItem,
      size: { width: 200, height: 80 },
      display: 'full',
      style: null,
    });
    expect(added.statusCode, added.body).toBe(200);
    revision = added.json().revision;
    const detached = await sendCommand(app, ownerCookie, boardId, revision, { type: 'detach_mindmap', itemId: childItem });
    expect(detached.statusCode, detached.body).toBe(200);
    revision = detached.json().revision;
    const joined = await sendCommand(app, ownerCookie, boardId, revision, {
      type: 'join_mindmap',
      itemId: childItem,
      parentItemId: rootItem,
    });
    expect(joined.statusCode, joined.body).toBe(200);
    const shot = await app.inject({ method: 'GET', url: `/api/canvas/boards/${boardId}/snapshot`, headers: { cookie: ownerCookie } });
    const child = shot.json().items.find((item: { id: string }) => item.id === childItem);
    expect(child.regionId).toBe(regionId);
    expect(child.treeParentItemId).toBe(rootItem);
  }, 60_000);

  it('同一账号的其它连接收到画布事件，发送方和别的账号收不到，重放不再发送', async () => {
    const content = await makeText(app, ownerCookie, '通知正文', '通知');
    const sender = randomUUID();
    const peer = randomUUID();
    const stranger = randomUUID();
    const pageSender = await app.injectWS(`/api/live?client=${sender}`, { headers: { cookie: ownerCookie } });
    const pagePeer = await app.injectWS(`/api/live?client=${peer}`, { headers: { cookie: ownerCookie } });
    const pageStranger = await app.injectWS(`/api/live?client=${stranger}`, { headers: { cookie: otherCookie } });
    const seenSender: unknown[] = [];
    const seenPeer: unknown[] = [];
    const seenStranger: unknown[] = [];
    pageSender.on('message', (data) => seenSender.push(JSON.parse(String(data))));
    pagePeer.on('message', (data) => seenPeer.push(JSON.parse(String(data))));
    pageStranger.on('message', (data) => seenStranger.push(JSON.parse(String(data))));

    const boardId = randomUUID();
    const created = await app.inject({
      method: 'POST',
      url: '/api/canvas/boards',
      headers: { cookie: ownerCookie, 'x-unfold-client': sender },
      payload: { id: boardId, title: '通知' },
    });
    expect(created.statusCode, created.body).toBe(201);
    await waitFor(() => seenPeer.length >= 1);
    expect(canvasLiveEventSchema.parse(seenPeer[0])).toMatchObject({
      type: 'canvas_changed',
      resource: 'board',
      id: boardId,
      revision: 1,
      clientId: sender,
      mutationId: null,
    });
    await delay(80);
    expect(seenSender).toEqual([]);
    expect(seenStranger).toEqual([]);

    const item = contentItem(randomUUID(), content.id);
    const mutationId = randomUUID();
    const placed = await app.inject({
      method: 'POST',
      url: `/api/canvas/boards/${boardId}/commands`,
      headers: { cookie: ownerCookie, 'x-unfold-client': sender },
      payload: { expectedRevision: 1, mutationId, command: { type: 'place_content', item } },
    });
    expect(placed.statusCode, placed.body).toBe(200);
    await waitFor(() => seenPeer.length >= 2);
    const replay = await app.inject({
      method: 'POST',
      url: `/api/canvas/boards/${boardId}/commands`,
      headers: { cookie: ownerCookie, 'x-unfold-client': sender },
      payload: { expectedRevision: 1, mutationId, command: { type: 'place_content', item } },
    });
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json().replayed).toBe(true);
    await delay(120);
    expect(seenPeer).toHaveLength(2);
    expect(seenSender).toEqual([]);
    expect(seenStranger).toEqual([]);
    pageSender.close();
    pagePeer.close();
    pageStranger.close();
  }, 60_000);

  it('上传使用 file 和 meta，缺字段、坏 JSON、坏 id 都是 400', async () => {
    const missing = await postAsset(app, ownerCookie, png, undefined);
    expectError(missing, 400, 'invalid_body');
    const broken = await postAsset(app, ownerCookie, png, '{');
    expectError(broken, 400, 'invalid_body');
    const badId = await postAsset(app, ownerCookie, png, JSON.stringify({ id: 'not-a-uuid' }));
    expectError(badId, 400, 'invalid_body');
    const assetId = randomUUID();
    const created = await postAsset(app, ownerCookie, png, JSON.stringify({ id: assetId }));
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().asset.id).toBe(assetId);
    await expectAsset(app, ownerCookie, assetId, 'image/png', png);
  }, 60_000);

  it('读取进行中提交的创建或删除不会留下悬空快照', async () => {
    const mark = randomUUID().slice(0, 8);
    const boardId = await makeBoard(app, ownerCookie, `一致${mark}`);
    const kept = await makeText(app, ownerCookie, `旧正文${mark}`, '旧');
    const peer = await makeText(app, ownerCookie, `旧对端${mark}`, '对');
    const material = await makeText(app, ownerCookie, `旧材料${mark}`, '料');
    let revision = 1;
    const keptItem = randomUUID();
    const placedKept = await sendCommand(app, ownerCookie, boardId, revision, {
      type: 'place_content',
      item: contentItem(keptItem, kept.id),
    });
    expect(placedKept.statusCode, placedKept.body).toBe(200);
    revision = placedKept.json().revision;
    const placedPeer = await sendCommand(app, ownerCookie, boardId, revision, {
      type: 'place_content',
      item: contentItem(randomUUID(), peer.id, { x: 360, y: 40 }),
    });
    expect(placedPeer.statusCode, placedPeer.body).toBe(200);
    revision = placedPeer.json().revision;
    await makeRelation(app, ownerCookie, kept.id, peer.id, `旧关系${mark}`, {
      boardId,
      expectedRevision: revision,
      fromItemId: null,
      toItemId: null,
      hidden: false,
      appearance: null,
    });
    const linked = await app.inject({
      method: 'PUT',
      url: `/api/canvas/contents/${kept.id}/materials`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: 1, materialIds: [material.id] },
    });
    expect(linked.statusCode, linked.body).toBe(200);
    const opened = await app.inject({ method: 'GET', url: `/api/canvas/boards/${boardId}`, headers: { cookie: ownerCookie } });
    revision = opened.json().board.revision;

    const newId = randomUUID();
    const newItemId = randomUUID();
    const newRelationId = randomUUID();
    await withSeedDb(async (db, userId) => {
      const duringCreate = await readState(db, userId, async () => {
        const created = await app.inject({
          method: 'POST',
          url: '/api/canvas/contents',
          headers: { cookie: ownerCookie },
          payload: textPayload(newId, `新正文${mark}`, '新'),
        });
        expect(created.statusCode, created.body).toBe(201);
        const placed = await sendCommand(app, ownerCookie, boardId, revision, {
          type: 'place_content',
          item: contentItem(newItemId, newId, { x: 680, y: 40 }),
        });
        expect(placed.statusCode, placed.body).toBe(200);
        revision = placed.json().revision;
        const related = await app.inject({
          method: 'POST',
          url: '/api/canvas/relations',
          headers: { cookie: ownerCookie },
          payload: { id: newRelationId, fromContentId: newId, toContentId: kept.id, label: `新关系${mark}`, description: '' },
        });
        expect(related.statusCode, related.body).toBe(201);
        const materialLink = await app.inject({
          method: 'PUT',
          url: `/api/canvas/contents/${newId}/materials`,
          headers: { cookie: ownerCookie },
          payload: { expectedRevision: 1, materialIds: [material.id] },
        });
        expect(materialLink.statusCode, materialLink.body).toBe(200);
      });
      expect(danglingProblems(duringCreate), '创建提交发生在读取中间').toEqual([]);
      expect(duringCreate.account.contents.some((item) => item.id === newId)).toBe(false);
      expect(duringCreate.account.items.some((item) => item.id === newItemId)).toBe(false);
      expect(duringCreate.account.relations.some((item) => item.id === newRelationId)).toBe(false);
      expect(duringCreate.account.materials.some((item) => item.ownerId === newId)).toBe(false);

      const afterCreate = await readState(db, userId);
      expect(danglingProblems(afterCreate)).toEqual([]);
      expect(afterCreate.account.contents.some((item) => item.id === newId)).toBe(true);
      expect(afterCreate.account.items.some((item) => item.id === newItemId && item.kind === 'content' && item.contentId === newId)).toBe(true);
      expect(afterCreate.account.relations.some((item) => item.id === newRelationId && item.fromContentId === newId)).toBe(true);
      expect(afterCreate.account.materials.some((item) => item.ownerKind === 'content' && item.ownerId === newId && item.contentId === material.id)).toBe(true);

      const extraId = randomUUID();
      const extraItemId = randomUUID();
      const duringExport = await exportBoard(db, userId, boardId, async () => {
        const created = await app.inject({
          method: 'POST',
          url: '/api/canvas/contents',
          headers: { cookie: ownerCookie },
          payload: textPayload(extraId, `导出新正文${mark}`, '导出'),
        });
        expect(created.statusCode, created.body).toBe(201);
        const placed = await sendCommand(app, ownerCookie, boardId, revision, {
          type: 'place_content',
          item: contentItem(extraItemId, extraId, { x: 960, y: 40 }),
        });
        expect(placed.statusCode, placed.body).toBe(200);
        revision = placed.json().revision;
      });
      expect(duringExport.ok, duringExport.ok ? '' : JSON.stringify(duringExport.body)).toBe(true);
      if (duringExport.ok) {
        expect(duringExport.body.contents.some((item) => item.id === extraId)).toBe(false);
        expect(duringExport.body.items.some((item) => item.id === extraItemId)).toBe(false);
      }
      const afterExport = await exportBoard(db, userId, boardId);
      expect(afterExport.ok).toBe(true);
      if (afterExport.ok) {
        expect(afterExport.body.contents.some((item) => item.id === extraId)).toBe(true);
        expect(afterExport.body.items.some((item) => item.kind === 'content' && item.id === extraItemId && item.contentId === extraId)).toBe(true);
      }
    });

    const shot = await app.inject({ method: 'GET', url: `/api/canvas/boards/${boardId}/snapshot`, headers: { cookie: ownerCookie } });
    expect(shot.statusCode, shot.body).toBe(200);
    expect(shot.json().contents.some((item: { id: string }) => item.id === newId)).toBe(true);
    expect(shot.json().items.some((item: { id: string; contentId?: string }) => item.id === newItemId && item.contentId === newId)).toBe(true);
    const hits = await search(app, ownerCookie, `新正文${mark}`, boardId);
    expect(hits.some((hit) => hit.id === newId)).toBe(true);

    const detail = await app.inject({ method: 'GET', url: `/api/canvas/contents/${newId}`, headers: { cookie: ownerCookie } });
    const usage = await app.inject({ method: 'GET', url: `/api/canvas/contents/${newId}/usage`, headers: { cookie: ownerCookie } });
    expect(detail.statusCode, detail.body).toBe(200);
    expect(usage.statusCode, usage.body).toBe(200);
    await withSeedDb(async (db, userId) => {
      const duringDelete = await readState(db, userId, async () => {
        const deleted = await app.inject({
          method: 'DELETE',
          url: `/api/canvas/contents/${newId}`,
          headers: { cookie: ownerCookie },
          payload: { expectedRevision: detail.json().content.revision, fingerprint: usage.json().fingerprint },
        });
        expect(deleted.statusCode, deleted.body).toBe(200);
      });
      expect(danglingProblems(duringDelete)).toEqual([]);
      expect(duringDelete.account.contents.some((item) => item.id === newId)).toBe(true);
      expect(duringDelete.account.items.some((item) => item.id === newItemId)).toBe(true);
      expect(duringDelete.account.relations.some((item) => item.id === newRelationId)).toBe(true);
      expect(duringDelete.account.materials.some((item) => item.ownerId === newId)).toBe(true);
      const afterDelete = await readState(db, userId);
      expect(danglingProblems(afterDelete)).toEqual([]);
      expect(afterDelete.account.contents.some((item) => item.id === newId)).toBe(false);
      expect(afterDelete.account.items.some((item) => item.id === newItemId)).toBe(false);
      expect(afterDelete.account.relations.some((item) => item.id === newRelationId)).toBe(false);
      expect(afterDelete.account.materials.some((item) => item.ownerId === newId)).toBe(false);
    });
  }, 60_000);

  it('导出材料的传递闭包，导入后内容和文件都还在', async () => {
    const mark = randomUUID().slice(0, 8);
    const titleA = `层A${mark}`;
    const titleB = `层B${mark}`;
    const titleC = `层C${mark}`;
    const titleP = `同屏${mark}`;
    const titleF = `关系材料${mark}`;
    const titleG = `层G${mark}`;
    const titleZ = `旁支${mark}`;
    const labelVisible = `可见${mark}`;
    const labelNested = `嵌套${mark}`;
    const labelOther = `旁路${mark}`;
    const boardId = await makeBoard(app, ownerCookie, `闭包${mark}`);
    const otherId = await makeBoard(app, ownerCookie, `旁支画布${mark}`);
    const assetC = await uploadPng(app, ownerCookie, png);
    const assetG = await uploadPng(app, ownerCookie, pngDeep);
    const contentA = await makeText(app, ownerCookie, titleA, '甲');
    const contentB = await makeText(app, ownerCookie, titleB, '乙');
    const contentP = await makeText(app, ownerCookie, titleP, '同');
    const contentF = await makeText(app, ownerCookie, titleF, '材');
    const contentZ = await makeText(app, ownerCookie, titleZ, '外');
    const contentC = await makeImage(app, ownerCookie, assetC, titleC);
    const contentG = await makeImage(app, ownerCookie, assetG, titleG);
    let revision = 1;
    const placedA = await sendCommand(app, ownerCookie, boardId, revision, {
      type: 'place_content',
      item: contentItem(randomUUID(), contentA.id),
    });
    expect(placedA.statusCode, placedA.body).toBe(200);
    revision = placedA.json().revision;
    const placedP = await sendCommand(app, ownerCookie, boardId, revision, {
      type: 'place_content',
      item: contentItem(randomUUID(), contentP.id, { x: 360, y: 40 }),
    });
    expect(placedP.statusCode, placedP.body).toBe(200);
    revision = placedP.json().revision;
    const itemB = randomUUID();
    const placedB = await sendCommand(app, ownerCookie, otherId, 1, {
      type: 'place_content',
      item: contentItem(itemB, contentB.id),
    });
    expect(placedB.statusCode, placedB.body).toBe(200);
    const placedZ = await sendCommand(app, ownerCookie, otherId, placedB.json().revision, {
      type: 'place_content',
      item: contentItem(randomUUID(), contentZ.id, { x: 360, y: 40 }),
    });
    expect(placedZ.statusCode, placedZ.body).toBe(200);
    for (const link of [
      { owner: contentA.id, material: contentB.id },
      { owner: contentB.id, material: contentC },
      { owner: contentF.id, material: contentG },
    ]) {
      const linked = await app.inject({
        method: 'PUT',
        url: `/api/canvas/contents/${link.owner}/materials`,
        headers: { cookie: ownerCookie },
        payload: { expectedRevision: 1, materialIds: [link.material] },
      });
      expect(linked.statusCode, linked.body).toBe(200);
    }
    const visible = await makeRelation(app, ownerCookie, contentA.id, contentP.id, labelVisible, {
      boardId,
      expectedRevision: revision,
      fromItemId: null,
      toItemId: null,
      hidden: false,
      appearance: null,
    });
    const nested = await makeRelation(app, ownerCookie, contentB.id, contentC, labelNested);
    await makeRelation(app, ownerCookie, contentC, contentZ.id, labelOther);
    const relationMaterial = await app.inject({
      method: 'PUT',
      url: `/api/canvas/relations/${visible.id}/materials`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: 1, materialIds: [contentF.id] },
    });
    expect(relationMaterial.statusCode, relationMaterial.body).toBe(200);

    const exported = await app.inject({ method: 'GET', url: `/api/canvas/boards/${boardId}/export`, headers: { cookie: ownerCookie } });
    expect(exported.statusCode, exported.body).toBe(200);
    const original = exported.json();
    expect(original.boards.map((board: { id: string }) => board.id)).toEqual([boardId]);
    expect(original.contents.map((content: { title: string }) => content.title).sort()).toEqual(
      [titleA, titleB, titleC, titleF, titleG, titleP].sort(),
    );
    expect(original.items.some((item: { id: string }) => item.id === itemB)).toBe(false);
    const idOf = (title: string) => original.contents.find((content: { title: string; id: string }) => content.title === title).id as string;
    expect(original.materials).toEqual(expect.arrayContaining([
      expect.objectContaining({ ownerKind: 'content', ownerId: idOf(titleA), contentId: idOf(titleB) }),
      expect.objectContaining({ ownerKind: 'content', ownerId: idOf(titleB), contentId: idOf(titleC) }),
      expect.objectContaining({ ownerKind: 'relation', ownerId: visible.id, contentId: idOf(titleF) }),
      expect.objectContaining({ ownerKind: 'content', ownerId: idOf(titleF), contentId: idOf(titleG) }),
    ]));
    expect(original.relations.map((relation: { label: string }) => relation.label).sort()).toEqual([labelNested, labelVisible].sort());
    expect(original.relations.some((relation: { id: string }) => relation.id === nested.id)).toBe(true);
    const assetOf = (title: string) => {
      const content = original.contents.find((item: { title: string; payload: { assetId: string } }) => item.title === title);
      return original.assets.find((asset: { id: string; dataBase64: string }) => asset.id === content.payload.assetId);
    };
    expect(Buffer.from(assetOf(titleC).dataBase64, 'base64').equals(png)).toBe(true);
    expect(Buffer.from(assetOf(titleG).dataBase64, 'base64').equals(pngDeep)).toBe(true);

    const imported = await app.inject({
      method: 'POST',
      url: '/api/canvas/import',
      headers: { cookie: ownerCookie },
      payload: { source: 'backup', document: original },
    });
    expect(imported.statusCode, imported.body).toBe(201);
    const copyBoard = imported.json().boardIds[0] as string;
    expect(copyBoard).not.toBe(boardId);
    const copied = await app.inject({ method: 'GET', url: `/api/canvas/boards/${copyBoard}/export`, headers: { cookie: ownerCookie } });
    expect(copied.statusCode, copied.body).toBe(200);
    expect(backupTopology(copied.json())).toEqual(backupTopology(original));
    const copyC = copied.json().contents.find((content: { title: string; payload: { assetId: string } }) => content.title === titleC);
    const copyG = copied.json().contents.find((content: { title: string; payload: { assetId: string } }) => content.title === titleG);
    await expectAsset(app, ownerCookie, copyC.payload.assetId, 'image/png', png);
    await expectAsset(app, ownerCookie, copyG.payload.assetId, 'image/png', pngDeep);
  }, 60_000);

  it('两个账号同时上传同一个资产标识时只有一份文件留下', async () => {
    const assetId = randomUUID();
    const [left, right] = await Promise.all([
      postAsset(app, ownerCookie, png, JSON.stringify({ id: assetId })),
      postAsset(app, otherCookie, pngDeep, JSON.stringify({ id: assetId })),
    ]);
    const results = [
      { response: left, cookie: ownerCookie, bytes: png },
      { response: right, cookie: otherCookie, bytes: pngDeep },
    ];
    const wins = results.filter((item) => item.response.statusCode === 201);
    const losses = results.filter((item) => item.response.statusCode !== 201);
    expect(wins, JSON.stringify([left.json(), right.json()])).toHaveLength(1);
    expect(losses).toHaveLength(1);
    expectError(losses[0]?.response ?? left, 404, 'not_found');
    const winner = wins[0];
    const loser = losses[0];
    if (!winner || !loser) throw new Error('missing race result');
    await expectAsset(app, winner.cookie, assetId, 'image/png', winner.bytes);
    const hidden = await app.inject({ method: 'GET', url: `/api/canvas/assets/${assetId}`, headers: { cookie: loser.cookie } });
    expectError(hidden, 404, 'not_found');
    await expectAsset(app, winner.cookie, assetId, 'image/png', winner.bytes);
  }, 60_000);

  it('两次移动可以连续撤销再连续重做', async () => {
    const boardId = await makeBoard(app, ownerCookie, `多步${randomUUID().slice(0, 8)}`);
    const content = await makeText(app, ownerCookie, '移动目标', '位置');
    const itemId = randomUUID();
    const size = { width: 280, height: 160 };
    const placed = await sendCommand(app, ownerCookie, boardId, 1, {
      type: 'place_content',
      item: contentItem(itemId, content.id, { x: 40, y: 40 }, size),
    });
    expect(placed.statusCode, placed.body).toBe(200);
    const movedA = await sendCommand(app, ownerCookie, boardId, placed.json().revision, {
      type: 'move_resize',
      items: [{ id: itemId, position: { x: 160, y: 40 }, size }],
    });
    expect(movedA.statusCode, movedA.body).toBe(200);
    const movedB = await sendCommand(app, ownerCookie, boardId, movedA.json().revision, {
      type: 'move_resize',
      items: [{ id: itemId, position: { x: 320, y: 40 }, size }],
    });
    expect(movedB.statusCode, movedB.body).toBe(200);
    const undoB = await applyHistory(app, ownerCookie, movedB.json().history.id);
    expect(undoB.statusCode, undoB.body).toBe(200);
    expect(await itemX(app, ownerCookie, boardId, itemId)).toBe(160);
    const undoA = await applyHistory(app, ownerCookie, movedA.json().history.id);
    expect(undoA.statusCode, undoA.body).toBe(200);
    expect(await itemX(app, ownerCookie, boardId, itemId)).toBe(40);
    const redoA = await applyHistory(app, ownerCookie, undoA.json().history.id);
    expect(redoA.statusCode, redoA.body).toBe(200);
    expect(await itemX(app, ownerCookie, boardId, itemId)).toBe(160);
    const redoB = await applyHistory(app, ownerCookie, undoB.json().history.id);
    expect(redoB.statusCode, redoB.body).toBe(200);
    expect(await itemX(app, ownerCookie, boardId, itemId)).toBe(320);
    const revisions = [placed, movedA, movedB, undoB, undoA, redoA, redoB].map((res) => boardRevisionOf(res.json()));
    for (let index = 1; index < revisions.length; index += 1) {
      const previous = revisions[index - 1];
      const current = revisions[index];
      expect(previous).toBeTypeOf('number');
      expect(current).toBeGreaterThan(previous ?? 0);
    }
  }, 60_000);

  it('历史因果：拖回原位置仍是新命令', async () => {
    const boardId = await makeBoard(app, ownerCookie, `拖回${randomUUID().slice(0, 8)}`);
    const content = await makeText(app, ownerCookie, '拖回目标', '位置');
    const itemId = randomUUID();
    const size = { width: 280, height: 160 };
    const placed = await sendCommand(app, ownerCookie, boardId, 1, {
      type: 'place_content',
      item: contentItem(itemId, content.id, { x: 40, y: 40 }, size),
    });
    expect(placed.statusCode, placed.body).toBe(200);
    const moved = await sendCommand(app, ownerCookie, boardId, placed.json().revision, {
      type: 'move_resize',
      items: [{ id: itemId, position: { x: 160, y: 40 }, size }],
    });
    expect(moved.statusCode, moved.body).toBe(200);
    const draggedBack = await sendCommand(app, ownerCookie, boardId, moved.json().revision, {
      type: 'move_resize',
      items: [{ id: itemId, position: { x: 40, y: 40 }, size }],
    });
    expect(draggedBack.statusCode, draggedBack.body).toBe(200);
    const later = await sendCommand(app, ownerCookie, boardId, draggedBack.json().revision, {
      type: 'move_resize',
      items: [{ id: itemId, position: { x: 320, y: 40 }, size }],
    });
    expect(later.statusCode, later.body).toBe(200);
    const undoLater = await applyHistory(app, ownerCookie, historyIdOf(later));
    expect(undoLater.statusCode, undoLater.body).toBe(200);
    expect(await itemX(app, ownerCookie, boardId, itemId)).toBe(40);
    const undoDrag = await applyHistory(app, ownerCookie, historyIdOf(draggedBack));
    expect(undoDrag.statusCode, undoDrag.body).toBe(200);
    expect(await itemX(app, ownerCookie, boardId, itemId)).toBe(160);
  }, 60_000);

  it('历史因果：另一块画布的修改不阻塞撤销', async () => {
    const boardA = await makeBoard(app, ownerCookie, `甲${randomUUID().slice(0, 8)}`);
    const boardB = await makeBoard(app, ownerCookie, `乙${randomUUID().slice(0, 8)}`);
    const left = await placeThenMove(app, ownerCookie, boardA, 160);
    const right = await placeThenMove(app, ownerCookie, boardB, 160);
    const undone = await applyHistory(app, ownerCookie, left.movedId);
    expect(undone.statusCode, undone.body).toBe(200);
    expect(await itemX(app, ownerCookie, boardA, left.itemId)).toBe(40);
    expect(await itemX(app, ownerCookie, boardB, right.itemId)).toBe(160);
  }, 60_000);

  it('历史因果：新进程仍按持久历史决定撤销', async () => {
    const boardA = await makeBoard(app, ownerCookie, `重启甲${randomUUID().slice(0, 8)}`);
    const boardB = await makeBoard(app, ownerCookie, `重启乙${randomUUID().slice(0, 8)}`);
    const left = await placeThenMove(app, ownerCookie, boardA, 160);
    const right = await placeThenMove(app, ownerCookie, boardB, 160);
    const next = await buildApp();
    await next.ready();
    try {
      const cookie = await login(next, seedUsername, seedPassword);
      const undone = await applyHistory(next, cookie, left.movedId);
      expect(undone.statusCode, undone.body).toBe(200);
      expect(await itemX(next, cookie, boardA, left.itemId)).toBe(40);
      expect(await itemX(next, cookie, boardB, right.itemId)).toBe(160);
    } finally {
      await next.close();
    }
  }, 60_000);

  it('历史因果：重做后再撤销使用本次返回的历史', async () => {
    const boardId = await makeBoard(app, ownerCookie, `往返${randomUUID().slice(0, 8)}`);
    const content = await makeText(app, ownerCookie, '往返目标', '位置');
    const itemId = randomUUID();
    const size = { width: 280, height: 160 };
    const placed = await sendCommand(app, ownerCookie, boardId, 1, {
      type: 'place_content',
      item: contentItem(itemId, content.id, { x: 40, y: 40 }, size),
    });
    expect(placed.statusCode, placed.body).toBe(200);
    const movedA = await sendCommand(app, ownerCookie, boardId, placed.json().revision, {
      type: 'move_resize',
      items: [{ id: itemId, position: { x: 160, y: 40 }, size }],
    });
    expect(movedA.statusCode, movedA.body).toBe(200);
    const movedB = await sendCommand(app, ownerCookie, boardId, movedA.json().revision, {
      type: 'move_resize',
      items: [{ id: itemId, position: { x: 320, y: 40 }, size }],
    });
    expect(movedB.statusCode, movedB.body).toBe(200);
    const undoB = await applyHistory(app, ownerCookie, historyIdOf(movedB));
    expect(undoB.statusCode, undoB.body).toBe(200);
    expect(await itemX(app, ownerCookie, boardId, itemId)).toBe(160);
    const undoA = await applyHistory(app, ownerCookie, historyIdOf(movedA));
    expect(undoA.statusCode, undoA.body).toBe(200);
    expect(await itemX(app, ownerCookie, boardId, itemId)).toBe(40);
    const redoA = await applyHistory(app, ownerCookie, historyIdOf(undoA));
    expect(redoA.statusCode, redoA.body).toBe(200);
    expect(await itemX(app, ownerCookie, boardId, itemId)).toBe(160);
    const redoB = await applyHistory(app, ownerCookie, historyIdOf(undoB));
    expect(redoB.statusCode, redoB.body).toBe(200);
    expect(await itemX(app, ownerCookie, boardId, itemId)).toBe(320);
    const undoRedoB = await applyHistory(app, ownerCookie, historyIdOf(redoB));
    expect(undoRedoB.statusCode, undoRedoB.body).toBe(200);
    expect(await itemX(app, ownerCookie, boardId, itemId)).toBe(160);
    expectIncreasing([placed, movedA, movedB, undoB, undoA, redoA, redoB, undoRedoB].map((res) => boardRevisionOf(res.json())));
  }, 60_000);

  it('历史因果：连续修改正文都可以撤销', async () => {
    const content = await makeText(app, ownerCookie, '原标题', '正文');
    const first = await patchContent(app, ownerCookie, content.id, 1, '第一次');
    expect(first.statusCode, first.body).toBe(200);
    const second = await patchContent(app, ownerCookie, content.id, first.json().content.revision, '第二次');
    expect(second.statusCode, second.body).toBe(200);
    const undoSecond = await applyHistory(app, ownerCookie, historyIdOf(second));
    expect(undoSecond.statusCode, undoSecond.body).toBe(200);
    const undoFirst = await applyHistory(app, ownerCookie, historyIdOf(first));
    expect(undoFirst.statusCode, undoFirst.body).toBe(200);
    const after = await app.inject({ method: 'GET', url: `/api/canvas/contents/${content.id}`, headers: { cookie: ownerCookie } });
    expect(after.statusCode, after.body).toBe(200);
    expect(after.json().content.title).toBe('原标题');
    expectIncreasing([first, second, undoSecond, undoFirst].map((res) => trackedRevision(res.json(), 'content')));
    expect(trackedRevision(first.json(), 'content')).toBeGreaterThan(1);
  }, 60_000);

  it('历史因果：连续修改关系都可以撤销', async () => {
    const from = await makeText(app, ownerCookie, '关系起', '起');
    const to = await makeText(app, ownerCookie, '关系止', '止');
    const relation = await makeRelation(app, ownerCookie, from.id, to.id, '原关系');
    const first = await patchRelation(app, ownerCookie, relation.id, 1, '第一次');
    expect(first.statusCode, first.body).toBe(200);
    const second = await patchRelation(app, ownerCookie, relation.id, first.json().relation.revision, '第二次');
    expect(second.statusCode, second.body).toBe(200);
    const undoSecond = await applyHistory(app, ownerCookie, historyIdOf(second));
    expect(undoSecond.statusCode, undoSecond.body).toBe(200);
    const undoFirst = await applyHistory(app, ownerCookie, historyIdOf(first));
    expect(undoFirst.statusCode, undoFirst.body).toBe(200);
    const after = await app.inject({ method: 'GET', url: `/api/canvas/relations/${relation.id}`, headers: { cookie: ownerCookie } });
    expect(after.statusCode, after.body).toBe(200);
    expect(after.json().relation.label).toBe('原关系');
    expectIncreasing([first, second, undoSecond, undoFirst].map((res) => trackedRevision(res.json(), 'relation')));
    expect(trackedRevision(first.json(), 'relation')).toBeGreaterThan(1);
  }, 60_000);

  it('历史因果：连续修改材料都可以撤销', async () => {
    const owner = await makeText(app, ownerCookie, '材料主', '主');
    const firstMaterial = await makeText(app, ownerCookie, '材料一', '一');
    const secondMaterial = await makeText(app, ownerCookie, '材料二', '二');
    const first = await putContentMaterials(app, ownerCookie, owner.id, 1, [firstMaterial.id]);
    expect(first.statusCode, first.body).toBe(200);
    const second = await putContentMaterials(app, ownerCookie, owner.id, first.json().content.revision, [firstMaterial.id, secondMaterial.id]);
    expect(second.statusCode, second.body).toBe(200);
    const undoSecond = await applyHistory(app, ownerCookie, historyIdOf(second));
    expect(undoSecond.statusCode, undoSecond.body).toBe(200);
    const undoFirst = await applyHistory(app, ownerCookie, historyIdOf(first));
    expect(undoFirst.statusCode, undoFirst.body).toBe(200);
    const after = await app.inject({ method: 'GET', url: `/api/canvas/contents/${owner.id}`, headers: { cookie: ownerCookie } });
    expect(after.statusCode, after.body).toBe(200);
    expect(after.json().materials.map((link: { contentId: string }) => link.contentId)).toEqual([]);
    expectIncreasing([first, second, undoSecond, undoFirst].map((res) => trackedRevision(res.json(), 'content')));
    expect(trackedRevision(first.json(), 'content')).toBeGreaterThan(1);
  }, 60_000);

  it('历史因果：连续改名都可以撤销', async () => {
    const boardId = await makeBoard(app, ownerCookie, '原画布名');
    const first = await patchBoard(app, ownerCookie, boardId, 1, '第一次');
    expect(first.statusCode, first.body).toBe(200);
    const second = await patchBoard(app, ownerCookie, boardId, first.json().board.revision, '第二次');
    expect(second.statusCode, second.body).toBe(200);
    const undoSecond = await applyHistory(app, ownerCookie, historyIdOf(second));
    expect(undoSecond.statusCode, undoSecond.body).toBe(200);
    const undoFirst = await applyHistory(app, ownerCookie, historyIdOf(first));
    expect(undoFirst.statusCode, undoFirst.body).toBe(200);
    const after = await app.inject({ method: 'GET', url: `/api/canvas/boards/${boardId}`, headers: { cookie: ownerCookie } });
    expect(after.statusCode, after.body).toBe(200);
    expect(after.json().board.title).toBe('原画布名');
    expectIncreasing([first, second, undoSecond, undoFirst].map((res) => trackedRevision(res.json(), 'board')));
    expect(trackedRevision(first.json(), 'board')).toBeGreaterThan(1);
  }, 60_000);

  it('历史因果：删除恢复之后仍可撤销之前的编辑', async () => {
    const content = await makeText(app, ownerCookie, '删除前', '正文');
    const edited = await patchContent(app, ownerCookie, content.id, 1, '删前改过');
    expect(edited.statusCode, edited.body).toBe(200);
    const usage = await app.inject({ method: 'GET', url: `/api/canvas/contents/${content.id}/usage`, headers: { cookie: ownerCookie } });
    expect(usage.statusCode, usage.body).toBe(200);
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/canvas/contents/${content.id}`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: edited.json().content.revision, fingerprint: usage.json().fingerprint },
    });
    expect(deleted.statusCode, deleted.body).toBe(200);
    const restored = await app.inject({
      method: 'POST',
      url: `/api/canvas/contents/${content.id}/restore`,
      headers: { cookie: ownerCookie },
      payload: { historyId: historyIdOf(deleted), tombstoneRevision: deleted.json().tombstone.revision },
    });
    expect(restored.statusCode, restored.body).toBe(200);
    const undoEdit = await applyHistory(app, ownerCookie, historyIdOf(edited));
    expect(undoEdit.statusCode, undoEdit.body).toBe(200);
    const after = await app.inject({ method: 'GET', url: `/api/canvas/contents/${content.id}`, headers: { cookie: ownerCookie } });
    expect(after.statusCode, after.body).toBe(200);
    expect(after.json().content.title).toBe('删除前');
  }, 60_000);

  it('历史因果：另一窗口改同一正文后旧撤销冲突并保留远端', async () => {
    const content = await makeText(app, ownerCookie, '窗口原标题', '正文');
    const local = await patchContent(app, ownerCookie, content.id, 1, '本窗口');
    expect(local.statusCode, local.body).toBe(200);
    const remote = await patchContent(app, ownerCookie, content.id, local.json().content.revision, '另一窗口');
    expect(remote.statusCode, remote.body).toBe(200);
    const undone = await applyHistory(app, ownerCookie, historyIdOf(local));
    expectError(undone, 409, 'conflict');
    const after = await app.inject({ method: 'GET', url: `/api/canvas/contents/${content.id}`, headers: { cookie: ownerCookie } });
    expect(after.statusCode, after.body).toBe(200);
    expect(after.json().content.title).toBe('另一窗口');
    expect(remote.statusCode, remote.body).toBe(200);
  }, 60_000);

  it('历史因果：时间戳不能决定撤销顺序', async () => {
    const boardId = await makeBoard(app, ownerCookie, `时序${randomUUID().slice(0, 8)}`);
    const moved = await placeThenMove(app, ownerCookie, boardId, 160);
    const later = await sendCommand(app, ownerCookie, boardId, moved.revision, {
      type: 'move_resize',
      items: [{ id: moved.itemId, position: { x: 320, y: 40 }, size: { width: 280, height: 160 } }],
    });
    expect(later.statusCode, later.body).toBe(200);
    const laterId = historyIdOf(later);
    const branch = await forceLaterHistoryToSortFirst(moved.movedId, laterId);
    const undone = await applyHistory(app, ownerCookie, laterId);
    expect(undone.statusCode, `${branch}\n${undone.body}`).toBe(200);
    expect(await itemX(app, ownerCookie, boardId, moved.itemId)).toBe(160);
  }, 60_000);

  it('历史因果：撤销两条之后不能跳过重做', async () => {
    const boardId = await makeBoard(app, ownerCookie, `跳过${randomUUID().slice(0, 8)}`);
    const content = await makeText(app, ownerCookie, '跳过目标', '位置');
    const itemId = randomUUID();
    const size = { width: 280, height: 160 };
    const placed = await sendCommand(app, ownerCookie, boardId, 1, {
      type: 'place_content',
      item: contentItem(itemId, content.id, { x: 40, y: 40 }, size),
    });
    expect(placed.statusCode, placed.body).toBe(200);
    const movedA = await sendCommand(app, ownerCookie, boardId, placed.json().revision, {
      type: 'move_resize',
      items: [{ id: itemId, position: { x: 160, y: 40 }, size }],
    });
    expect(movedA.statusCode, movedA.body).toBe(200);
    const movedB = await sendCommand(app, ownerCookie, boardId, movedA.json().revision, {
      type: 'move_resize',
      items: [{ id: itemId, position: { x: 320, y: 40 }, size }],
    });
    expect(movedB.statusCode, movedB.body).toBe(200);
    const undoB = await applyHistory(app, ownerCookie, historyIdOf(movedB));
    expect(undoB.statusCode, undoB.body).toBe(200);
    const undoA = await applyHistory(app, ownerCookie, historyIdOf(movedA));
    expect(undoA.statusCode, undoA.body).toBe(200);
    const revision = boardRevisionOf(undoA.json());
    const skipped = await applyHistory(app, ownerCookie, historyIdOf(undoB));
    expectError(skipped, 409, 'conflict');
    expect(await itemX(app, ownerCookie, boardId, itemId)).toBe(40);
    const board = await app.inject({ method: 'GET', url: `/api/canvas/boards/${boardId}`, headers: { cookie: ownerCookie } });
    expect(board.statusCode, board.body).toBe(200);
    expect(board.json().board.revision).toBe(revision);
  }, 60_000);

  it('历史因果：远端改回相同正文仍挡住旧撤销', async () => {
    const content = await makeText(app, ownerCookie, '原标题', '正文');
    const local = await patchContent(app, ownerCookie, content.id, 1, '改过');
    expect(local.statusCode, local.body).toBe(200);
    const remote = await patchContent(app, ownerCookie, content.id, local.json().content.revision, '原标题');
    expect(remote.statusCode, remote.body).toBe(200);
    const undone = await applyHistory(app, ownerCookie, historyIdOf(local));
    expectError(undone, 409, 'conflict');
    const after = await app.inject({ method: 'GET', url: `/api/canvas/contents/${content.id}`, headers: { cookie: ownerCookie } });
    expect(after.statusCode, after.body).toBe(200);
    expect(after.json().content.title).toBe('原标题');
    expect(after.json().content.revision).toBe(remote.json().content.revision);
  }, 60_000);

  it('历史因果：同一条历史并发应用只成功一次', async () => {
    const content = await makeText(app, ownerCookie, '并发前', '正文');
    const patched = await patchContent(app, ownerCookie, content.id, 1, '并发后');
    expect(patched.statusCode, patched.body).toBe(200);
    const revision = patched.json().content.revision as number;
    const [left, right] = await Promise.all([
      applyHistory(app, ownerCookie, historyIdOf(patched)),
      applyHistory(app, ownerCookie, historyIdOf(patched)),
    ]);
    expect([left.statusCode, right.statusCode].sort()).toEqual([200, 409]);
    const after = await app.inject({ method: 'GET', url: `/api/canvas/contents/${content.id}`, headers: { cookie: ownerCookie } });
    expect(after.statusCode, after.body).toBe(200);
    expect(after.json().content.title).toBe('并发前');
    expect(after.json().content.revision).toBe(revision + 1);
    const again = await applyHistory(app, ownerCookie, historyIdOf(patched));
    expectError(again, 409, 'conflict');
    const stayed = await app.inject({ method: 'GET', url: `/api/canvas/contents/${content.id}`, headers: { cookie: ownerCookie } });
    expect(stayed.json().content.revision).toBe(revision + 1);
  }, 60_000);

  it('历史因果：再次删除后旧凭据失效', async () => {
    const content = await makeText(app, ownerCookie, '删两次', '正文');
    const usage = await app.inject({ method: 'GET', url: `/api/canvas/contents/${content.id}/usage`, headers: { cookie: ownerCookie } });
    expect(usage.statusCode, usage.body).toBe(200);
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/canvas/contents/${content.id}`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: 1, fingerprint: usage.json().fingerprint },
    });
    expect(deleted.statusCode, deleted.body).toBe(200);
    const historyId = historyIdOf(deleted);
    const tombstoneRevision = deleted.json().tombstone.revision as number;
    const restored = await app.inject({
      method: 'POST',
      url: `/api/canvas/contents/${content.id}/restore`,
      headers: { cookie: ownerCookie },
      payload: { historyId, tombstoneRevision },
    });
    expect(restored.statusCode, restored.body).toBe(200);
    const visible = await app.inject({ method: 'GET', url: `/api/canvas/contents/${content.id}`, headers: { cookie: ownerCookie } });
    expect(visible.statusCode, visible.body).toBe(200);
    const usageAgain = await app.inject({ method: 'GET', url: `/api/canvas/contents/${content.id}/usage`, headers: { cookie: ownerCookie } });
    expect(usageAgain.statusCode, usageAgain.body).toBe(200);
    const deletedAgain = await app.inject({
      method: 'DELETE',
      url: `/api/canvas/contents/${content.id}`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: visible.json().content.revision, fingerprint: usageAgain.json().fingerprint },
    });
    expect(deletedAgain.statusCode, deletedAgain.body).toBe(200);
    const rejected = await app.inject({
      method: 'POST',
      url: `/api/canvas/contents/${content.id}/restore`,
      headers: { cookie: ownerCookie },
      payload: { historyId, tombstoneRevision },
    });
    expectError(rejected, 409, 'conflict');
    const gone = await app.inject({ method: 'GET', url: `/api/canvas/contents/${content.id}`, headers: { cookie: ownerCookie } });
    expectError(gone, 404, 'not_found');
  }, 60_000);

  it('历史因果：父行 inverse 保持原比较字段', async () => {
    const content = await makeText(app, ownerCookie, '原标题', '正文');
    const first = await patchContent(app, ownerCookie, content.id, 1, '第一次');
    expect(first.statusCode, first.body).toBe(200);
    const second = await patchContent(app, ownerCookie, content.id, first.json().content.revision, '第二次');
    expect(second.statusCode, second.body).toBe(200);
    const undoSecond = await applyHistory(app, ownerCookie, historyIdOf(second));
    expect(undoSecond.statusCode, undoSecond.body).toBe(200);
    const undoFirst = await applyHistory(app, ownerCookie, historyIdOf(first));
    expect(undoFirst.statusCode, undoFirst.body).toBe(200);
    const stored = await historyRecordOf(historyIdOf(first));
    expect(stored.inverse).toMatchObject({ type: 'patch_content', expectedRevision: 2, title: '原标题' });
    const executed = await historyRecordOf(historyIdOf(undoFirst));
    expect(executed.forward).toMatchObject({ type: 'patch_content', title: '原标题' });
    expect(executed.forward.expectedRevision).toBeGreaterThan(2);
  }, 60_000);

  it('历史因果：迁移执行两次仍然成功', async () => {
    await migrateCanvas();
    await migrateCanvas();
  }, 60_000);
});

function cookiePair(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  if (!header) throw new Error('missing set-cookie');
  const pair = header.split(';')[0];
  if (!pair) throw new Error('missing set-cookie');
  return pair;
}

async function login(app: FastifyInstance, username: string, password: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/login', payload: { username, password } });
  expect(res.statusCode, res.body).toBe(200);
  return cookiePair(res.headers['set-cookie']);
}

async function makeBoard(app: FastifyInstance, cookie: string, title: string): Promise<string> {
  const boardId = randomUUID();
  const res = await app.inject({
    method: 'POST',
    url: '/api/canvas/boards',
    headers: { cookie },
    payload: { id: boardId, title },
  });
  expect(res.statusCode, res.body).toBe(201);
  return boardId;
}

function textPayload(contentId: string, title: string, text: string) {
  return {
    id: contentId,
    title,
    summary: '',
    kind: 'text' as const,
    payload: { doc: { type: 'doc' as const, content: [{ type: 'paragraph' as const, content: [{ type: 'text' as const, text }] }] } },
    template: null,
    attributes: {},
  };
}

async function makeText(app: FastifyInstance, cookie: string, title: string, text: string): Promise<{ id: string }> {
  const contentId = randomUUID();
  const res = await app.inject({
    method: 'POST',
    url: '/api/canvas/contents',
    headers: { cookie },
    payload: textPayload(contentId, title, text),
  });
  expect(res.statusCode, res.body).toBe(201);
  expect(res.json().content.payload.plain).toBe(text);
  return { id: contentId };
}

function imageBody(contentId: string, assetId: string) {
  return {
    id: contentId,
    title: '图片',
    summary: '',
    kind: 'image' as const,
    payload: { assetId, caption: '图' },
    template: null,
    attributes: {},
  };
}

function contentItem(
  itemId: string,
  contentId: string,
  position: { x: number; y: number } = { x: 40, y: 40 },
  size: { width: number; height: number } = { width: 280, height: 160 },
  style: 'card' | 'sticky' | 'free_text' | null = 'card',
) {
  return {
    id: itemId,
    kind: 'content' as const,
    contentId,
    regionId: null,
    treeParentItemId: null,
    order: 0,
    position,
    size,
    display: 'full' as const,
    style,
    collapsed: false,
  };
}

async function makeRelation(
  app: FastifyInstance,
  cookie: string,
  fromContentId: string,
  toContentId: string,
  label: string,
  board?: {
    boardId: string;
    expectedRevision: number;
    fromItemId: string | null;
    toItemId: string | null;
    hidden: boolean;
    appearance: null;
  },
): Promise<{ id: string }> {
  const relationId = randomUUID();
  const res = await app.inject({
    method: 'POST',
    url: '/api/canvas/relations',
    headers: { cookie },
    payload: { id: relationId, fromContentId, toContentId, label, description: '', ...(board ? { board } : {}) },
  });
  expect(res.statusCode, res.body).toBe(201);
  return { id: relationId };
}

async function sendCommand(app: FastifyInstance, cookie: string, boardId: string, expectedRevision: number, command: unknown, mutationId = randomUUID()) {
  return app.inject({
    method: 'POST',
    url: `/api/canvas/boards/${boardId}/commands`,
    headers: { cookie },
    payload: { expectedRevision, mutationId, command },
  });
}

function multipartAsset(bytes: Buffer, meta: string | undefined): { payload: Buffer; contentType: string } {
  const boundary = `----canvas${randomUUID().replaceAll('-', '')}`;
  const chunks = [
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="dot.png"\r\nContent-Type: image/png\r\n\r\n`),
    bytes,
  ];
  if (meta !== undefined) {
    chunks.push(Buffer.from(`\r\n--${boundary}\r\nContent-Disposition: form-data; name="meta"\r\n\r\n${meta}`));
  }
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

function postAsset(app: FastifyInstance, cookie: string, bytes: Buffer, meta: string | undefined) {
  const form = multipartAsset(bytes, meta);
  return app.inject({
    method: 'POST',
    url: '/api/canvas/assets',
    headers: { cookie, 'content-type': form.contentType },
    payload: form.payload,
  });
}

async function uploadPng(app: FastifyInstance, cookie: string, bytes: Buffer = png): Promise<string> {
  const assetId = randomUUID();
  const res = await postAsset(app, cookie, bytes, JSON.stringify({ id: assetId }));
  expect(res.statusCode, res.body).toBe(201);
  return assetId;
}

async function makeImage(app: FastifyInstance, cookie: string, assetId: string, title: string): Promise<string> {
  const contentId = randomUUID();
  const res = await app.inject({
    method: 'POST',
    url: '/api/canvas/contents',
    headers: { cookie },
    payload: { ...imageBody(contentId, assetId), title },
  });
  expect(res.statusCode, res.body).toBe(201);
  return contentId;
}

function applyHistory(app: FastifyInstance, cookie: string, historyId: string) {
  return app.inject({
    method: 'POST',
    url: `/api/canvas/history/${historyId}/apply`,
    headers: { cookie },
    payload: { tombstoneRevision: null },
  });
}

function historyIdOf(res: { json: () => { history?: { id?: string } } }): string {
  const id = res.json().history?.id;
  if (!id) throw new Error('missing history id');
  return id;
}

function patchContent(app: FastifyInstance, cookie: string, contentId: string, expectedRevision: number, title: string) {
  return app.inject({
    method: 'PATCH',
    url: `/api/canvas/contents/${contentId}`,
    headers: { cookie },
    payload: { expectedRevision, title },
  });
}

function patchRelation(app: FastifyInstance, cookie: string, relationId: string, expectedRevision: number, label: string) {
  return app.inject({
    method: 'PATCH',
    url: `/api/canvas/relations/${relationId}`,
    headers: { cookie },
    payload: { expectedRevision, label },
  });
}

function patchBoard(app: FastifyInstance, cookie: string, boardId: string, expectedRevision: number, title: string) {
  return app.inject({
    method: 'PATCH',
    url: `/api/canvas/boards/${boardId}`,
    headers: { cookie },
    payload: { expectedRevision, title },
  });
}

function putContentMaterials(app: FastifyInstance, cookie: string, contentId: string, expectedRevision: number, materialIds: string[]) {
  return app.inject({
    method: 'PUT',
    url: `/api/canvas/contents/${contentId}/materials`,
    headers: { cookie },
    payload: { expectedRevision, materialIds },
  });
}

async function placeThenMove(app: FastifyInstance, cookie: string, boardId: string, x: number) {
  const content = await makeText(app, cookie, `点${randomUUID().slice(0, 8)}`, '位置');
  const itemId = randomUUID();
  const size = { width: 280, height: 160 };
  const placed = await sendCommand(app, cookie, boardId, 1, {
    type: 'place_content',
    item: contentItem(itemId, content.id, { x: 40, y: 40 }, size),
  });
  expect(placed.statusCode, placed.body).toBe(200);
  const moved = await sendCommand(app, cookie, boardId, placed.json().revision, {
    type: 'move_resize',
    items: [{ id: itemId, position: { x, y: 40 }, size }],
  });
  expect(moved.statusCode, moved.body).toBe(200);
  return { itemId, movedId: historyIdOf(moved), revision: moved.json().revision as number };
}

async function forceLaterHistoryToSortFirst(earlierId: string, laterId: string): Promise<string> {
  return withSeedDb(async (db, userId) => {
    const rows = await db
      .select({ id: canvasHistory.id, createdAt: canvasHistory.createdAt })
      .from(canvasHistory)
      .where(and(eq(canvasHistory.userId, userId), inArray(canvasHistory.id, [earlierId, laterId])));
    const earlier = rows.find((row) => row.id === earlierId);
    const later = rows.find((row) => row.id === laterId);
    if (!earlier || !later) throw new Error('missing history rows');
    const stamp = earlier.createdAt instanceof Date ? earlier.createdAt : new Date(earlier.createdAt);
    await db
      .update(canvasHistory)
      .set({ createdAt: stamp })
      .where(and(eq(canvasHistory.userId, userId), inArray(canvasHistory.id, [earlierId, laterId])));
    if (earlierId > laterId) return 'equal-timestamp';
    await db
      .update(canvasHistory)
      .set({ createdAt: new Date(stamp.getTime() - 1) })
      .where(and(eq(canvasHistory.userId, userId), eq(canvasHistory.id, laterId)));
    return 'earlier-at';
  });
}

async function migrateCanvas(): Promise<void> {
  const pool = createPool();
  try {
    const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));
    await migrate(createDb(pool), { migrationsFolder });
  } finally {
    await pool.end();
  }
}

function trackedRevision(body: {
  content?: { revision?: number };
  relation?: { revision?: number };
  board?: { revision?: number };
  history?: { resources?: { kind: string; after: number | null }[] };
}, kind: 'content' | 'relation' | 'board'): number {
  const direct = kind === 'content' ? body.content?.revision : kind === 'relation' ? body.relation?.revision : body.board?.revision;
  if (typeof direct === 'number') return direct;
  const listed = body.history?.resources?.find((resource) => resource.kind === kind && resource.after !== null);
  if (typeof listed?.after !== 'number') throw new Error(`missing ${kind} revision`);
  return listed.after;
}

function expectIncreasing(values: number[]): void {
  for (let index = 1; index < values.length; index += 1) {
    const previous = values[index - 1];
    const current = values[index];
    expect(previous).toBeTypeOf('number');
    expect(current).toBeGreaterThan(previous ?? 0);
  }
}

async function historyRecordOf(historyId: string): Promise<{
  forward: { type?: string; expectedRevision?: number; title?: string };
  inverse: { type?: string; expectedRevision?: number; title?: string };
}> {
  return withSeedDb(async (db, userId) => {
    const rows = await db
      .select({ record: canvasHistory.record })
      .from(canvasHistory)
      .where(and(eq(canvasHistory.userId, userId), eq(canvasHistory.id, historyId)))
      .limit(1);
    const record = rows[0]?.record;
    if (!record || typeof record !== 'object') throw new Error('missing history record');
    return record as {
      forward: { type?: string; expectedRevision?: number; title?: string };
      inverse: { type?: string; expectedRevision?: number; title?: string };
    };
  });
}

async function itemX(app: FastifyInstance, cookie: string, boardId: string, itemId: string): Promise<number> {
  const shot = await app.inject({ method: 'GET', url: `/api/canvas/boards/${boardId}/snapshot`, headers: { cookie } });
  expect(shot.statusCode, shot.body).toBe(200);
  const item = shot.json().items.find((entry: { id: string }) => entry.id === itemId);
  return item.position.x as number;
}

function boardRevisionOf(body: { revision?: number; history?: { resources?: { kind: string; after: number | null }[] } }): number {
  if (typeof body.revision === 'number') return body.revision;
  const board = body.history?.resources?.find((resource) => resource.kind === 'board' && resource.after !== null);
  if (!board?.after) throw new Error('missing board revision');
  return board.after;
}

function danglingProblems(state: CanvasState): string[] {
  const contents = new Set(state.account.contents.map((item) => item.id));
  const boards = new Set(state.account.boards.map((item) => item.id));
  const relations = new Set(state.account.relations.map((item) => item.id));
  const problems: string[] = [];
  for (const item of state.account.items) {
    if (!boards.has(item.boardId)) problems.push(`item-board:${item.id}`);
    if (item.kind === 'content' && !contents.has(item.contentId)) problems.push(`item-content:${item.id}`);
    if (item.kind === 'board_ref' && !boards.has(item.targetBoardId)) problems.push(`item-ref:${item.id}`);
  }
  for (const relation of state.account.relations) {
    if (!contents.has(relation.fromContentId) || !contents.has(relation.toContentId)) problems.push(`relation:${relation.id}`);
  }
  for (const view of state.account.relationViews) {
    if (!boards.has(view.boardId) || !relations.has(view.relationId)) problems.push(`view:${view.relationId}`);
  }
  for (const link of state.account.materials) {
    if (!contents.has(link.contentId)) problems.push(`material-content:${link.contentId}`);
    if (link.ownerKind === 'content' && !contents.has(link.ownerId)) problems.push(`material-owner:${link.ownerId}`);
    if (link.ownerKind === 'relation' && !relations.has(link.ownerId)) problems.push(`material-relation:${link.ownerId}`);
  }
  return problems;
}

type BackupShape = {
  contents: { id: string; title: string; kind: string; payload: { assetId?: string } }[];
  materials: { ownerKind: string; ownerId: string; contentId: string }[];
  relations: { id: string; label: string }[];
  assets: { id: string; source: string; dataBase64?: string }[];
};

function backupTopology(backup: BackupShape) {
  const titles = new Map(backup.contents.map((content) => [content.id, content.title]));
  const labels = new Map(backup.relations.map((relation) => [relation.id, relation.label]));
  const files = new Map(backup.assets.filter((asset) => asset.source === 'embedded').map((asset) => [asset.id, asset.dataBase64]));
  return {
    titles: [...titles.values()].sort(),
    relations: [...labels.values()].sort(),
    materials: backup.materials.map((link) => ({
      ownerKind: link.ownerKind,
      owner: link.ownerKind === 'content' ? titles.get(link.ownerId) : labels.get(link.ownerId),
      content: titles.get(link.contentId),
    })).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))),
    images: backup.contents.filter((content) => content.kind === 'image').map((content) => ({
      title: content.title,
      bytes: files.get(content.payload.assetId ?? ''),
    })).sort((left, right) => left.title.localeCompare(right.title)),
  };
}

async function withSeedDb<T>(run: (db: ReturnType<typeof createDb>, userId: string) => Promise<T>): Promise<T> {
  const pool = createPool();
  const db = createDb(pool);
  try {
    if (!seedUsername) throw new Error('SEED_USERNAME is not set');
    const userId = await userIdOf(db, seedUsername);
    if (!userId) throw new Error('missing seed user');
    return await run(db, userId);
  } finally {
    await pool.end();
  }
}

async function expectAsset(app: FastifyInstance, cookie: string, assetId: string, mime: string, bytes?: Buffer) {
  const res = await app.inject({ method: 'GET', url: `/api/canvas/assets/${assetId}`, headers: { cookie } });
  expect(res.statusCode, res.body).toBe(200);
  expect(String(res.headers['content-type'])).toContain(mime);
  if (bytes) expect(Buffer.from(res.rawPayload).equals(bytes)).toBe(true);
  else expect(res.body).toContain('<svg');
}

async function search(app: FastifyInstance, cookie: string, q: string, boardId?: string) {
  const url = `/api/canvas/search?q=${encodeURIComponent(q)}${boardId ? `&boardId=${boardId}` : ''}`;
  const res = await app.inject({ method: 'GET', url, headers: { cookie } });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().hits as { kind: string; id: string; title: string; boardId: string | null; itemId: string | null }[];
}

function expectError(res: { statusCode: number; body: string; json: () => { error: { code: string; message: string } } }, status: number, code: string) {
  const body = res.json();
  expect(res.statusCode, JSON.stringify(body)).toBe(status);
  expect(body.error.code).toBe(code);
  return body;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(ready: () => boolean): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 4000) throw new Error('没有等到画布通知');
    await delay(30);
  }
}

function emptySnapshot(): Snapshot {
  return { contents: new Set(), boards: new Set(), relations: new Set(), assets: new Set(), items: new Set(), history: new Set() };
}

async function capture(username: string): Promise<Snapshot> {
  const pool = createPool();
  const db = createDb(pool);
  try {
    const userId = await userIdOf(db, username);
    if (!userId) return emptySnapshot();
    return await loadIds(db, userId);
  } finally {
    await pool.end();
  }
}

async function removeNewCanvas(
  db: ReturnType<typeof createDb>,
  username: string,
  keep: Snapshot,
): Promise<void> {
  const userId = await userIdOf(db, username);
  if (!userId) return;
  const current = await loadIds(db, userId);
  const contentIds = fresh(current.contents, keep.contents);
  const boardIds = fresh(current.boards, keep.boards);
  const relationIds = fresh(current.relations, keep.relations);
  const assetIds = fresh(current.assets, keep.assets);
  const itemIds = fresh(current.items, keep.items);
  const historyIds = fresh(current.history, keep.history);
  if (contentIds.length) {
    await db.delete(canvasAssetRefs).where(and(eq(canvasAssetRefs.userId, userId), inArray(canvasAssetRefs.contentId, contentIds)));
  }
  if (assetIds.length) {
    await db.delete(canvasAssetRefs).where(and(eq(canvasAssetRefs.userId, userId), inArray(canvasAssetRefs.assetId, assetIds)));
  }
  if (contentIds.length) {
    await db.delete(canvasMaterialLinks).where(and(
      eq(canvasMaterialLinks.userId, userId),
      or(inArray(canvasMaterialLinks.contentId, contentIds), and(eq(canvasMaterialLinks.ownerKind, 'content'), inArray(canvasMaterialLinks.ownerId, contentIds))),
    ));
  }
  if (relationIds.length) {
    await db.delete(canvasMaterialLinks).where(and(
      eq(canvasMaterialLinks.userId, userId),
      eq(canvasMaterialLinks.ownerKind, 'relation'),
      inArray(canvasMaterialLinks.ownerId, relationIds),
    ));
  }
  if (boardIds.length) {
    await db.delete(canvasRelationViews).where(and(eq(canvasRelationViews.userId, userId), inArray(canvasRelationViews.boardId, boardIds)));
  }
  if (relationIds.length) {
    await db.delete(canvasRelationViews).where(and(eq(canvasRelationViews.userId, userId), inArray(canvasRelationViews.relationId, relationIds)));
  }
  if (itemIds.length) {
    await db.delete(canvasBoardItems).where(and(eq(canvasBoardItems.userId, userId), inArray(canvasBoardItems.id, itemIds)));
  }
  if (boardIds.length) {
    await db.delete(canvasBoardItems).where(and(eq(canvasBoardItems.userId, userId), inArray(canvasBoardItems.boardId, boardIds)));
    await db.delete(canvasCommandReceipts).where(and(eq(canvasCommandReceipts.userId, userId), inArray(canvasCommandReceipts.boardId, boardIds)));
  }
  if (relationIds.length) await db.delete(canvasRelations).where(and(eq(canvasRelations.userId, userId), inArray(canvasRelations.id, relationIds)));
  if (contentIds.length) await db.delete(canvasContents).where(and(eq(canvasContents.userId, userId), inArray(canvasContents.id, contentIds)));
  if (boardIds.length) await db.delete(canvasBoards).where(and(eq(canvasBoards.userId, userId), inArray(canvasBoards.id, boardIds)));
  const tombstones = [...contentIds, ...boardIds, ...relationIds];
  if (tombstones.length) {
    await db.delete(canvasTombstones).where(and(eq(canvasTombstones.userId, userId), inArray(canvasTombstones.resourceId, tombstones)));
  }
  const headIds = [...contentIds, ...boardIds, ...relationIds];
  if (headIds.length) {
    await db.delete(canvasResourceHeads).where(and(eq(canvasResourceHeads.userId, userId), inArray(canvasResourceHeads.resourceId, headIds)));
  }
  if (historyIds.length) {
    await db.delete(canvasHistoryEffects).where(and(eq(canvasHistoryEffects.userId, userId), inArray(canvasHistoryEffects.historyId, historyIds)));
    await db.delete(canvasHistory).where(and(eq(canvasHistory.userId, userId), inArray(canvasHistory.id, historyIds)));
  }
  if (assetIds.length) await db.delete(canvasAssets).where(and(eq(canvasAssets.userId, userId), inArray(canvasAssets.id, assetIds)));
  await removeCanvasAssets(assetIds);
}

async function userIdOf(db: ReturnType<typeof createDb>, username: string): Promise<string | null> {
  const rows = await db.select({ id: users.id }).from(users).where(eq(users.username, username)).limit(1);
  return rows[0]?.id ?? null;
}

async function loadIds(db: ReturnType<typeof createDb>, userId: string): Promise<Snapshot> {
  const [contents, boards, relations, assets, items, history] = await Promise.all([
    db.select({ id: canvasContents.id }).from(canvasContents).where(eq(canvasContents.userId, userId)),
    db.select({ id: canvasBoards.id }).from(canvasBoards).where(eq(canvasBoards.userId, userId)),
    db.select({ id: canvasRelations.id }).from(canvasRelations).where(eq(canvasRelations.userId, userId)),
    db.select({ id: canvasAssets.id }).from(canvasAssets).where(eq(canvasAssets.userId, userId)),
    db.select({ id: canvasBoardItems.id }).from(canvasBoardItems).where(eq(canvasBoardItems.userId, userId)),
    db.select({ id: canvasHistory.id }).from(canvasHistory).where(eq(canvasHistory.userId, userId)),
  ]);
  return {
    contents: new Set(contents.map((row) => row.id)),
    boards: new Set(boards.map((row) => row.id)),
    relations: new Set(relations.map((row) => row.id)),
    assets: new Set(assets.map((row) => row.id)),
    items: new Set(items.map((row) => row.id)),
    history: new Set(history.map((row) => row.id)),
  };
}

function fresh(current: Set<string>, keep: Set<string>): string[] {
  return [...current].filter((item) => !keep.has(item));
}
