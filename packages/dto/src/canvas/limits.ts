/** 前后端共用的画布限制。改数值时同步契约附录。 */

export const CANVAS_API_PREFIX = '/api/canvas';

export const CANVAS_TITLE_MAX = 160;
export const CANVAS_SUMMARY_MAX = 500;
export const CANVAS_RELATION_LABEL_MAX = 80;
export const CANVAS_RELATION_DESCRIPTION_MAX = 2000;
export const CANVAS_CODE_SOURCE_MAX = 200_000;
export const CANVAS_LATEX_MAX = 8_000;
export const CANVAS_CAPTION_MAX = 500;
export const CANVAS_LANGUAGE_MAX = 40;
export const CANVAS_ATTRIBUTE_LINE_MAX = 200;
export const CANVAS_ATTRIBUTE_NOTE_MAX = 2000;
export const CANVAS_PERIOD_MAX = 80;
export const CANVAS_EXCERPT_MAX = 240;
export const CANVAS_QUERY_MAX = 200;
export const CANVAS_CLIENT_ID_MAX = 80;

/** 内容 payload 的 UTF-8 JSON 上限，与现有富文本 1 MiB 一致。 */
export const CANVAS_PAYLOAD_MAX_BYTES = 1024 * 1024;
export const CANVAS_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const CANVAS_BACKUP_MAX_BYTES = 40 * 1024 * 1024;

export const CANVAS_BOARD_ITEM_MAX = 2_000;
export const CANVAS_RELATION_PROJECTION_MAX = 5_000;
export const CANVAS_MATERIAL_DIRECT_MAX = 200;
/** 最长路径上的边数，不是节点数。 */
export const CANVAS_MATERIAL_DEPTH_MAX = 100;
export const CANVAS_HISTORY_LIMIT = 40;

export const CANVAS_LIST_LIMIT_DEFAULT = 50;
export const CANVAS_LIST_LIMIT_MAX = 100;
export const CANVAS_SEARCH_LIMIT_DEFAULT = 20;
export const CANVAS_SEARCH_LIMIT_MAX = 50;

export const CANVAS_COORD_MIN = -1_000_000;
export const CANVAS_COORD_MAX = 1_000_000;
export const CANVAS_ITEM_MIN_WIDTH = 80;
export const CANVAS_ITEM_MAX_WIDTH = 100_000;
export const CANVAS_ITEM_MIN_HEIGHT = 40;
export const CANVAS_ITEM_MAX_HEIGHT = 200_000;

/** 命令回执保留时间。过期后同一个 mutationId 不再视为重试。 */
export const CANVAS_MUTATION_RECEIPT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const CANVAS_ASSET_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export const CANVAS_BUILTIN_ASSET_KEYS = ['inspiration'] as const;
