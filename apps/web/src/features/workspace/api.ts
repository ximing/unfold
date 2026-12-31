import {
  CANVAS_API_PREFIX,
  CANVAS_CLIENT_HEADER,
  assetResponseSchema,
  boardCommandRequestSchema,
  boardCommandResultSchema,
  boardListResponseSchema,
  boardMutationResponseSchema,
  boardResponseSchema,
  boardSnapshotSchema,
  canvasBackupSchema,
  canvasImportBodySchema,
  canvasImportResultSchema,
  canvasSearchResponseSchema,
  contentDetailResponseSchema,
  contentListResponseSchema,
  contentMaterialsResponseSchema,
  contentResponseSchema,
  contentUsageSchema,
  createBoardBodySchema,
  createRelationBodySchema,
  deleteContentBodySchema,
  deleteRevisionBodySchema,
  deletedBoardResponseSchema,
  deletedContentResponseSchema,
  deletedResponseSchema,
  duplicateContentBodySchema,
  duplicateContentResponseSchema,
  errorBodySchema,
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
  type BoardCommandRequest,
} from '@unfold/dto';
import type { z } from 'zod';
import { clientId } from '../../shared/live/client-id.js';

export type ApiError = {
  ok: false;
  status: number;
  code: string;
  message: string;
};

export type ApiResult<T> = { ok: true; data: T } | ApiError;

type Query = Record<string, string | undefined>;

function queryString(params: Query): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, value);
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

/**
 * `/api/canvas` 客户端。请求和响应都按 DTO schema 解析，不另造字段。
 * 页面只通过这里访问画布接口。
 */
export class CanvasApi {
  private readonly client: string;
  private readonly fetchImpl: typeof fetch;

  constructor(client = clientId(), fetchImpl: typeof fetch = fetch) {
    this.client = client;
    // 方法调用会把 this 绑到实例上。浏览器的 fetch 只接受全局对象，否则抛 Illegal invocation。
    this.fetchImpl = (input, init) => fetchImpl.call(globalThis, input, init);
  }

  listBoards(query?: z.input<typeof listBoardsQuerySchema>) {
    return this.get(`${CANVAS_API_PREFIX}/boards${queryString(query ?? {})}`, boardListResponseSchema, 200);
  }

  createBoard(body: z.input<typeof createBoardBodySchema>) {
    return this.send('POST', `${CANVAS_API_PREFIX}/boards`, body, boardMutationResponseSchema, 201);
  }

  getBoard(id: string) {
    return this.get(`${CANVAS_API_PREFIX}/boards/${id}`, boardResponseSchema, 200);
  }

  updateBoard(id: string, body: z.input<typeof updateBoardBodySchema>) {
    return this.send('PATCH', `${CANVAS_API_PREFIX}/boards/${id}`, body, boardMutationResponseSchema, 200);
  }

  deleteBoard(id: string, body: z.input<typeof deleteRevisionBodySchema>) {
    return this.send('DELETE', `${CANVAS_API_PREFIX}/boards/${id}`, body, deletedBoardResponseSchema, 200);
  }

  restoreBoard(id: string, body: z.input<typeof restoreBoardBodySchema>) {
    return this.send('POST', `${CANVAS_API_PREFIX}/boards/${id}/restore`, body, restoreBoardResponseSchema, 200);
  }

  snapshot(id: string) {
    return this.get(`${CANVAS_API_PREFIX}/boards/${id}/snapshot`, boardSnapshotSchema, 200);
  }

  boardCommand(id: string, body: BoardCommandRequest) {
    const parsed = boardCommandRequestSchema.safeParse(body);
    if (!parsed.success) return Promise.resolve(invalid('命令格式不正确'));
    return this.send('POST', `${CANVAS_API_PREFIX}/boards/${id}/commands`, parsed.data, boardCommandResultSchema, 200);
  }

  exportBoard(id: string) {
    return this.get(`${CANVAS_API_PREFIX}/boards/${id}/export`, canvasBackupSchema, 200);
  }

  listContents(query?: z.input<typeof listContentsQuerySchema>) {
    return this.get(`${CANVAS_API_PREFIX}/contents${queryString(query ?? {})}`, contentListResponseSchema, 200);
  }

  createContent(body: unknown) {
    return this.send('POST', `${CANVAS_API_PREFIX}/contents`, body, contentResponseSchema, 201);
  }

  getContent(id: string) {
    return this.get(`${CANVAS_API_PREFIX}/contents/${id}`, contentDetailResponseSchema, 200);
  }

  updateContent(id: string, body: unknown) {
    return this.send('PATCH', `${CANVAS_API_PREFIX}/contents/${id}`, body, contentResponseSchema, 200);
  }

  deleteContent(id: string, body: z.input<typeof deleteContentBodySchema>) {
    return this.send('DELETE', `${CANVAS_API_PREFIX}/contents/${id}`, body, deletedContentResponseSchema, 200);
  }

  restoreContent(id: string, body: z.input<typeof restoreContentBodySchema>) {
    return this.send('POST', `${CANVAS_API_PREFIX}/contents/${id}/restore`, body, restoreContentResponseSchema, 200);
  }

  contentUsage(id: string) {
    return this.get(`${CANVAS_API_PREFIX}/contents/${id}/usage`, contentUsageSchema, 200);
  }

  duplicateContent(id: string, body: z.input<typeof duplicateContentBodySchema>) {
    return this.send('POST', `${CANVAS_API_PREFIX}/contents/${id}/duplicate`, body, duplicateContentResponseSchema, 201);
  }

  putContentMaterials(id: string, body: z.input<typeof materialsPutBodySchema>) {
    return this.send('PUT', `${CANVAS_API_PREFIX}/contents/${id}/materials`, body, contentMaterialsResponseSchema, 200);
  }

  createRelation(body: z.input<typeof createRelationBodySchema>) {
    return this.send('POST', `${CANVAS_API_PREFIX}/relations`, body, relationResponseSchema, 201);
  }

  getRelation(id: string) {
    return this.get(`${CANVAS_API_PREFIX}/relations/${id}`, relationDetailResponseSchema, 200);
  }

  updateRelation(id: string, body: z.input<typeof patchRelationBodySchema>) {
    return this.send('PATCH', `${CANVAS_API_PREFIX}/relations/${id}`, body, relationResponseSchema, 200);
  }

  deleteRelation(id: string, body: z.input<typeof deleteRevisionBodySchema>) {
    return this.send('DELETE', `${CANVAS_API_PREFIX}/relations/${id}`, body, deletedResponseSchema, 200);
  }

  restoreRelation(id: string, body: z.input<typeof restoreRelationBodySchema>) {
    return this.send('POST', `${CANVAS_API_PREFIX}/relations/${id}/restore`, body, restoreRelationResponseSchema, 200);
  }

  putRelationMaterials(id: string, body: z.input<typeof materialsPutBodySchema>) {
    return this.send('PUT', `${CANVAS_API_PREFIX}/relations/${id}/materials`, body, relationMaterialsResponseSchema, 200);
  }

  createAsset(id: string, file: File) {
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('meta', JSON.stringify({ id }));
    return this.send('POST', `${CANVAS_API_PREFIX}/assets`, form, assetResponseSchema, 201);
  }

  assetUrl(id: string): string {
    return canvasAssetUrl(id);
  }

  applyHistory(id: string, body: z.input<typeof historyApplyBodySchema>) {
    return this.send('POST', `${CANVAS_API_PREFIX}/history/${id}/apply`, body, historyApplyResponseSchema, 200);
  }

  search(query: z.input<typeof searchQuerySchema>) {
    return this.get(`${CANVAS_API_PREFIX}/search${queryString(query)}`, canvasSearchResponseSchema, 200);
  }

  importCanvas(body: z.input<typeof canvasImportBodySchema>) {
    return this.send('POST', `${CANVAS_API_PREFIX}/import`, body, canvasImportResultSchema, 201);
  }

  private get<T>(path: string, schema: z.ZodType<T>, status: number) {
    return this.send('GET', path, undefined, schema, status);
  }

  private async send<T>(
    method: string,
    path: string,
    body: unknown,
    schema: z.ZodType<T>,
    status: number,
  ): Promise<ApiResult<T>> {
    const form = body instanceof FormData;
    let response: Response;
    try {
      response = await this.fetchImpl(path, {
        method,
        credentials: 'include',
        headers: {
          ...(form || body === undefined ? {} : { 'content-type': 'application/json' }),
          [CANVAS_CLIENT_HEADER]: this.client,
        },
        body: body === undefined ? undefined : form ? body : JSON.stringify(body),
      });
    } catch {
      return { ok: false, status: 0, code: 'network', message: '网络没有连上' };
    }
    return readBody(response, schema, status);
  }
}

export function canvasAssetUrl(id: string): string {
  return `${CANVAS_API_PREFIX}/assets/${id}`;
}

function invalid(message: string): ApiError {
  return { ok: false, status: 400, code: 'invalid_body', message };
}

async function readBody<T>(response: Response, schema: z.ZodType<T>, status: number): Promise<ApiResult<T>> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (response.status !== status) {
    const error = errorBodySchema.safeParse(payload);
    return {
      ok: false,
      status: response.status,
      code: error.success ? error.data.error.code : 'invalid_body',
      message: error.success ? error.data.error.message : '没有完成',
    };
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) return invalid('响应格式不正确');
  return { ok: true, data: parsed.data };
}
