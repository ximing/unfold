import { canvasMessages } from '@unfold/dto';
import { httpStatusFor, type CoreIssue } from '@unfold/canvas-core';
import type { z } from 'zod';

const known = new Set<string>(Object.values(canvasMessages));

export type ErrorBody = { error: { code: string; message: string } };

export type CanvasFailure = { ok: false; status: number; body: ErrorBody };

export function fail(status: number, code: string, message: string): CanvasFailure {
  return { ok: false, status, body: { error: { code, message } } };
}

export function failIssue(issue: CoreIssue): CanvasFailure {
  const mapped = httpStatusFor(issue);
  return fail(mapped.status, mapped.code, issue.message);
}

export function failZod(error: { issues: { message: string }[] }): CanvasFailure {
  const message = error.issues.find((issue) => known.has(issue.message))?.message ?? canvasMessages.invalidBody;
  return fail(400, 'invalid_body', message);
}

export const notFound = fail(404, 'not_found', canvasMessages.notFound);
export const duplicateId = fail(409, 'conflict', canvasMessages.duplicateId);

export class CanvasRollback extends Error {
  readonly failure: CanvasFailure;

  constructor(failure: CanvasFailure) {
    super(failure.body.error.message);
    this.failure = failure;
  }
}

export function parseResponse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(parsed.error.message);
  return parsed.data;
}

export function postgresCode(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth += 1) {
    if ('code' in current && typeof current.code === 'string' && current.code !== 'CANVAS') return current.code;
    current = 'cause' in current ? current.cause : undefined;
  }
  return null;
}
