import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  index,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  avatarKey: text('avatar_key'),
  canvasRoute: text('canvas_route').notNull().default('straight'),
  canvasGrid: boolean('canvas_grid').notNull().default(true),
  canvasSnap: boolean('canvas_snap').notNull().default(false),
  canvasLabels: text('canvas_labels').notNull().default('always'),
  canvasMarkers: boolean('canvas_markers').notNull().default(true),
  canvasMinimap: boolean('canvas_minimap').notNull().default(true),
  canvasGrow: text('canvas_grow').notNull().default('down'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (table) => [
  check('users_canvas_route_check', sql`${table.canvasRoute} IN ('straight', 'curve', 'orthogonal')`),
  check('users_canvas_labels_check', sql`${table.canvasLabels} IN ('always', 'focus')`),
  check('users_canvas_grow_check', sql`${table.canvasGrow} IN ('up', 'down', 'left', 'right')`),
]);

export const collections = pgTable('collections', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  title: text('title').notNull(),
  edgeDash: text('edge_dash').notNull().default('solid'),
  edgeWidth: text('edge_width').notNull().default('thin'),
  edgeColor: text('edge_color').notNull().default('gray'),
  edgeArrow: text('edge_arrow').notNull().default('end'),
  outlineVersion: integer('outline_version').notNull().default(0),
  outlineInitialized: boolean('outline_initialized').notNull().default(false),
  layoutDirection: text('layout_direction').notNull().default('right'),
  mindmapAnchored: boolean('mindmap_anchored').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (table) => [
  check('collections_edge_dash_check', sql`${table.edgeDash} IN ('solid', 'dashed', 'dotted')`),
  check('collections_edge_width_check', sql`${table.edgeWidth} IN ('thin', 'medium', 'thick')`),
  check('collections_edge_color_check', sql`${table.edgeColor} IN ('gray', 'blue', 'green', 'red')`),
  check('collections_edge_arrow_check', sql`${table.edgeArrow} IN ('end', 'none')`),
  check('collections_layout_direction_check', sql`${table.layoutDirection} IN ('right', 'left', 'both')`),
]);

export const nodes = pgTable(
  'nodes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    kind: text('kind').notNull().default('text'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [check('nodes_kind_check', sql`${table.kind} IN ('text', 'image')`)],
);

export const memberships = pgTable(
  'memberships',
  {
    collectionId: uuid('collection_id')
      .notNull()
      .references(() => collections.id),
    nodeId: uuid('node_id')
      .notNull()
      .references(() => nodes.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    x: doublePrecision('x'),
    y: doublePrecision('y'),
    z: integer('z'),
    imageWidth: integer('image_width'),
    parentNodeId: uuid('parent_node_id').references(() => nodes.id, { onDelete: 'set null' }),
    outlineOrder: integer('outline_order').notNull().default(0),
    layoutSide: text('layout_side'),
    freeX: doublePrecision('free_x'),
    freeY: doublePrecision('free_y'),
    freeCaptured: boolean('free_captured').notNull().default(false),
  },
  (table) => [
    primaryKey({ columns: [table.collectionId, table.nodeId] }),
    check(
      'memberships_image_width_check',
      sql`${table.imageWidth} IS NULL OR (${table.imageWidth} >= 120 AND ${table.imageWidth} <= 480)`,
    ),
    check(
      'memberships_parent_not_self_check',
      sql`${table.parentNodeId} IS NULL OR ${table.parentNodeId} <> ${table.nodeId}`,
    ),
    check(
      'memberships_layout_side_check',
      sql`${table.layoutSide} IS NULL OR ${table.layoutSide} IN ('left', 'right')`,
    ),
  ],
);

export const edges = pgTable(
  'edges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    fromId: uuid('from_id')
      .notNull()
      .references(() => nodes.id),
    toId: uuid('to_id')
      .notNull()
      .references(() => nodes.id),
    label: text('label').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    check('edges_no_self_loop', sql`${table.fromId} <> ${table.toId}`),
    check('edges_label_not_blank', sql`btrim(${table.label}) <> ''`),
    uniqueIndex('edges_user_from_to_label_active')
      .on(table.userId, table.fromId, table.toId, table.label)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);

export const collectionEdges = pgTable(
  'collection_edges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    fromId: uuid('from_id')
      .notNull()
      .references(() => collections.id),
    toId: uuid('to_id')
      .notNull()
      .references(() => collections.id),
    label: text('label').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    check('collection_edges_no_self_loop', sql`${table.fromId} <> ${table.toId}`),
    check('collection_edges_label_not_blank', sql`btrim(${table.label}) <> ''`),
    uniqueIndex('collection_edges_user_from_to_label_active')
      .on(table.userId, table.fromId, table.toId, table.label)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);

export const collectionInclusions = pgTable(
  'collection_inclusions',
  {
    parentId: uuid('parent_id')
      .notNull()
      .references(() => collections.id),
    childId: uuid('child_id')
      .notNull()
      .references(() => collections.id),
    x: doublePrecision('x').notNull(),
    y: doublePrecision('y').notNull(),
    collapsed: boolean('collapsed').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.parentId, table.childId] }),
    check('collection_inclusions_no_self', sql`${table.parentId} <> ${table.childId}`),
    index('collection_inclusions_child_idx').on(table.childId),
  ],
);

export const cards = pgTable(
  'cards',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    ownerKind: text('owner_kind').notNull(),
    ownerId: uuid('owner_id').notNull(),
    cardType: text('card_type').notNull(),
    position: integer('position').notNull().default(0),
    content: jsonb('content').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    check(
      'cards_owner_kind_check',
      sql`${table.ownerKind} IN ('node', 'edge', 'collection_edge')`,
    ),
    check(
      'cards_card_type_check',
      sql`${table.cardType} IN ('note', 'code', 'formula', 'person', 'event', 'place', 'period', 'group', 'rich')`,
    ),
  ],
);

export const assets = pgTable(
  'assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    ownerKind: text('owner_kind').notNull(),
    ownerId: uuid('owner_id').notNull(),
    mime: text('mime').notNull(),
    byteSize: integer('byte_size').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('assets_owner_kind_check', sql`${table.ownerKind} IN ('node', 'card')`),
    uniqueIndex('assets_node_owner_unique')
      .on(table.ownerId)
      .where(sql`${table.ownerKind} = 'node'`),
  ],
);

export const canvasContents = pgTable(
  'canvas_contents',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    payload: jsonb('payload').notNull(),
    plain: text('plain').notNull(),
    template: text('template'),
    attributes: jsonb('attributes').notNull(),
    revision: integer('revision').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('canvas_contents_id_user_unique').on(table.id, table.userId),
    index('canvas_contents_user_active_idx').on(table.userId).where(sql`${table.deletedAt} IS NULL`),
    check('canvas_contents_kind_check', sql`${table.kind} IN ('text', 'code', 'formula', 'image')`),
    check('canvas_contents_template_check', sql`${table.template} IS NULL OR ${table.template} IN ('person', 'event', 'place', 'period', 'group')`),
    check('canvas_contents_revision_check', sql`${table.revision} >= 1`),
  ],
);

export const canvasBoards = pgTable(
  'canvas_boards',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    title: text('title').notNull(),
    revision: integer('revision').notNull(),
    appearance: jsonb('appearance').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('canvas_boards_id_user_unique').on(table.id, table.userId),
    index('canvas_boards_user_active_idx').on(table.userId).where(sql`${table.deletedAt} IS NULL`),
    check('canvas_boards_revision_check', sql`${table.revision} >= 1`),
  ],
);

export const canvasRelations = pgTable(
  'canvas_relations',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    fromContentId: uuid('from_content_id').notNull(),
    toContentId: uuid('to_content_id').notNull(),
    label: text('label').notNull(),
    description: text('description').notNull(),
    revision: integer('revision').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('canvas_relations_id_user_unique').on(table.id, table.userId),
    uniqueIndex('canvas_relations_active_key')
      .on(table.userId, table.fromContentId, table.toContentId, table.label)
      .where(sql`${table.deletedAt} IS NULL`),
    check('canvas_relations_no_self_check', sql`${table.fromContentId} <> ${table.toContentId}`),
    check('canvas_relations_revision_check', sql`${table.revision} >= 1`),
  ],
);

export const canvasBoardItems = pgTable(
  'canvas_board_items',
  {
    id: uuid('id').primaryKey(),
    boardId: uuid('board_id').notNull(),
    userId: uuid('user_id').notNull(),
    kind: text('kind').notNull(),
    contentId: uuid('content_id'),
    targetBoardId: uuid('target_board_id'),
    regionId: uuid('region_id'),
    treeParentItemId: uuid('tree_parent_item_id'),
    sortOrder: integer('sort_order').notNull(),
    x: doublePrecision('x').notNull(),
    y: doublePrecision('y').notNull(),
    w: doublePrecision('w').notNull(),
    h: doublePrecision('h').notNull(),
    display: text('display'),
    style: text('style'),
    layout: text('layout'),
    title: text('title'),
    collapsed: boolean('collapsed').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('canvas_board_items_id_user_unique').on(table.id, table.userId),
    index('canvas_board_items_board_idx').on(table.boardId),
    index('canvas_board_items_content_idx').on(table.contentId),
    check('canvas_board_items_kind_check', sql`
      (${table.kind} = 'content' AND ${table.contentId} IS NOT NULL AND ${table.targetBoardId} IS NULL AND ${table.layout} IS NULL AND ${table.title} IS NULL AND ${table.display} IN ('compact', 'summary', 'full'))
      OR (${table.kind} = 'region' AND ${table.contentId} IS NULL AND ${table.targetBoardId} IS NULL AND ${table.regionId} IS NULL AND ${table.treeParentItemId} IS NULL AND ${table.layout} IN ('free', 'mindmap') AND ${table.title} IS NOT NULL AND ${table.display} IS NULL AND ${table.style} IS NULL)
      OR (${table.kind} = 'board_ref' AND ${table.targetBoardId} IS NOT NULL AND ${table.contentId} IS NULL AND ${table.display} = 'compact' AND ${table.style} IS NULL AND ${table.layout} IS NULL AND ${table.title} IS NULL AND ${table.targetBoardId} <> ${table.boardId})
    `),
    check('canvas_board_items_style_check', sql`${table.style} IS NULL OR ${table.style} IN ('card', 'sticky', 'free_text')`),
    check('canvas_board_items_order_check', sql`${table.sortOrder} >= 0`),
  ],
);

export const canvasMaterialLinks = pgTable(
  'canvas_material_links',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    ownerKind: text('owner_kind').notNull(),
    ownerId: uuid('owner_id').notNull(),
    contentId: uuid('content_id').notNull(),
    sortOrder: integer('sort_order').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.ownerKind, table.ownerId, table.contentId] }),
    index('canvas_material_links_owner_idx').on(table.userId, table.ownerKind, table.ownerId),
    check('canvas_material_links_owner_kind_check', sql`${table.ownerKind} IN ('content', 'relation')`),
    check('canvas_material_links_order_check', sql`${table.sortOrder} >= 0`),
  ],
);

export const canvasRelationViews = pgTable(
  'canvas_relation_views',
  {
    userId: uuid('user_id').notNull(),
    boardId: uuid('board_id').notNull(),
    relationId: uuid('relation_id').notNull(),
    fromItemId: uuid('from_item_id'),
    toItemId: uuid('to_item_id'),
    hidden: boolean('hidden').notNull(),
    appearance: jsonb('appearance'),
  },
  (table) => [
    primaryKey({ columns: [table.boardId, table.relationId] }),
    index('canvas_relation_views_relation_idx').on(table.relationId),
  ],
);

export const canvasAssets = pgTable(
  'canvas_assets',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    mime: text('mime').notNull(),
    byteSize: integer('byte_size').notNull(),
    storageKey: text('storage_key'),
    builtinKey: text('builtin_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('canvas_assets_id_user_unique').on(table.id, table.userId),
    index('canvas_assets_user_idx').on(table.userId),
    check('canvas_assets_source_check', sql`
      (${table.builtinKey} IS NULL AND ${table.storageKey} IS NOT NULL AND ${table.byteSize} > 0 AND ${table.mime} IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif'))
      OR (${table.builtinKey} = 'inspiration' AND ${table.storageKey} IS NULL AND ${table.byteSize} = 0 AND ${table.mime} = 'image/svg+xml')
    `),
  ],
);

export const canvasAssetRefs = pgTable(
  'canvas_asset_refs',
  {
    assetId: uuid('asset_id').notNull(),
    userId: uuid('user_id').notNull(),
    contentId: uuid('content_id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.contentId, table.assetId] })],
);

export const canvasCommandReceipts = pgTable(
  'canvas_command_receipts',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    boardId: uuid('board_id').notNull(),
    mutationId: uuid('mutation_id').notNull(),
    fingerprint: text('fingerprint').notNull(),
    response: jsonb('response').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.boardId, table.mutationId] }),
    index('canvas_command_receipts_expires_idx').on(table.expiresAt),
  ],
);

export const canvasHistory = pgTable(
  'canvas_history',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    record: jsonb('record').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    origin: text('origin').notNull(),
    appliedHistoryId: uuid('applied_history_id').references((): AnyPgColumn => canvasHistory.id),
    clientId: text('client_id'),
  },
  (table) => [
    index('canvas_history_user_idx').on(table.userId, table.createdAt),
    uniqueIndex('canvas_history_user_seq_idx').on(table.userId, table.seq),
    uniqueIndex('canvas_history_applied_idx').on(table.appliedHistoryId).where(sql`${table.appliedHistoryId} IS NOT NULL`),
    check('canvas_history_origin_check', sql`${table.origin} IN ('command', 'undo', 'redo')`),
    check(
      'canvas_history_link_check',
      sql`(${table.origin} = 'command' AND ${table.appliedHistoryId} IS NULL) OR (${table.origin} IN ('undo', 'redo') AND ${table.appliedHistoryId} IS NOT NULL)`,
    ),
    check('canvas_history_client_check', sql`${table.clientId} IS NULL OR char_length(${table.clientId}) <= 80`),
  ],
);

export const canvasResourceHeads = pgTable(
  'canvas_resource_heads',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    resourceKind: text('resource_kind').notNull(),
    resourceId: uuid('resource_id').notNull(),
    logicalId: uuid('logical_id').notNull(),
    present: boolean('present').notNull(),
    revision: integer('revision'),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.resourceKind, table.resourceId] }),
    check('canvas_resource_heads_kind_check', sql`${table.resourceKind} IN ('content', 'relation', 'board')`),
    check(
      'canvas_resource_heads_state_check',
      sql`(${table.present} = true AND ${table.revision} IS NOT NULL AND ${table.revision} >= 1) OR (${table.present} = false AND ${table.revision} IS NULL)`,
    ),
  ],
);

export const canvasHistoryEffects = pgTable(
  'canvas_history_effects',
  {
    historyId: uuid('history_id')
      .notNull()
      .references(() => canvasHistory.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    resourceKind: text('resource_kind').notNull(),
    resourceId: uuid('resource_id').notNull(),
    beforeLogicalId: uuid('before_logical_id').notNull(),
    afterLogicalId: uuid('after_logical_id').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.historyId, table.resourceKind, table.resourceId] }),
    check('canvas_history_effects_kind_check', sql`${table.resourceKind} IN ('content', 'relation', 'board')`),
    check('canvas_history_effects_logical_check', sql`${table.beforeLogicalId} <> ${table.afterLogicalId}`),
  ],
);

export const canvasTombstones = pgTable(
  'canvas_tombstones',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    resourceKind: text('resource_kind').notNull(),
    resourceId: uuid('resource_id').notNull(),
    revision: integer('revision').notNull(),
    historyId: uuid('history_id').notNull(),
    open: boolean('open').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.resourceKind, table.resourceId] }),
    check('canvas_tombstones_kind_check', sql`${table.resourceKind} IN ('content', 'relation', 'board')`),
    check('canvas_tombstones_revision_check', sql`${table.revision} >= 1`),
  ],
);
