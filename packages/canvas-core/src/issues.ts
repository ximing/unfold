import { canvasMessages } from '@unfold/dto';
import type { CoreIssue } from './types.js';

export type HttpErrorCode = 'not_found' | 'conflict' | 'invalid_body' | 'payload_too_large';

/**
 * 核心问题到 HTTP。文件和备份超限是 413；正文超过 1 MiB 仍是 400，文案为「这篇文稿太大了」。
 * 关系投影超限不是文件，返回 400。
 */
export function httpStatusFor(issue: CoreIssue): { status: number; code: HttpErrorCode } {
  if (issue.code === 'not_found') return { status: 404, code: 'not_found' };
  if (issue.code === 'conflict') return { status: 409, code: 'conflict' };
  if (issue.message === canvasMessages.imageTooBig || issue.message === canvasMessages.backupTooBig) {
    return { status: 413, code: 'payload_too_large' };
  }
  return { status: 400, code: 'invalid_body' };
}
