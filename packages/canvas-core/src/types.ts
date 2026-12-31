import type {
  Board,
  BoardItem,
  BoardPatch,
  BoardRelationView,
  BoardSnapshot,
  Content,
  DomainOperation,
  KnowledgeRelation,
  MaterialLink,
  ResourceRevision,
} from '@unfold/dto';

/** 内存中的账号画布。没有 userId，文件读写不在这里。 */
export type CanvasAccount = {
  contents: Content[];
  boards: Board[];
  items: BoardItem[];
  relations: KnowledgeRelation[];
  relationViews: BoardRelationView[];
  materials: MaterialLink[];
};

export type CoreIssue = {
  code: 'invalid' | 'not_found' | 'conflict' | 'payload_too_large';
  message: string;
};

export type ApplyContext = {
  now: string;
  assetIds?: ReadonlySet<string>;
  /** 服务端必须传入。缺省时核心仍执行，方便纯函数串联。 */
  expectedBoardRevision?: number;
};

export type ApplySuccess = {
  ok: true;
  account: CanvasAccount;
  inverse: DomainOperation;
  resources: ResourceRevision[];
  label: string;
  patch: BoardPatch;
  snapshot: BoardSnapshot | null;
};

export type ApplyResult = ApplySuccess | { ok: false; issues: CoreIssue[] };

export type BoardCommandResult = ApplySuccess & { snapshot: BoardSnapshot };
