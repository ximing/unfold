CREATE TABLE "canvas_contents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "users"("id"),
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"payload" jsonb NOT NULL,
	"plain" text NOT NULL,
	"template" text,
	"attributes" jsonb NOT NULL,
	"revision" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "canvas_contents_id_user_unique" UNIQUE("id","user_id"),
	CONSTRAINT "canvas_contents_kind_check" CHECK ("kind" IN ('text', 'code', 'formula', 'image')),
	CONSTRAINT "canvas_contents_template_check" CHECK ("template" IS NULL OR "template" IN ('person', 'event', 'place', 'period', 'group')),
	CONSTRAINT "canvas_contents_revision_check" CHECK ("revision" >= 1)
);
--> statement-breakpoint
CREATE INDEX "canvas_contents_user_active_idx" ON "canvas_contents" ("user_id") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "canvas_boards" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "users"("id"),
	"title" text NOT NULL,
	"revision" integer NOT NULL,
	"appearance" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "canvas_boards_id_user_unique" UNIQUE("id","user_id"),
	CONSTRAINT "canvas_boards_revision_check" CHECK ("revision" >= 1)
);
--> statement-breakpoint
CREATE INDEX "canvas_boards_user_active_idx" ON "canvas_boards" ("user_id") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "canvas_relations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "users"("id"),
	"from_content_id" uuid NOT NULL,
	"to_content_id" uuid NOT NULL,
	"label" text NOT NULL,
	"description" text NOT NULL,
	"revision" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "canvas_relations_id_user_unique" UNIQUE("id","user_id"),
	CONSTRAINT "canvas_relations_endpoints_user_fk" FOREIGN KEY ("from_content_id","user_id") REFERENCES "canvas_contents"("id","user_id"),
	CONSTRAINT "canvas_relations_target_user_fk" FOREIGN KEY ("to_content_id","user_id") REFERENCES "canvas_contents"("id","user_id"),
	CONSTRAINT "canvas_relations_no_self_check" CHECK ("from_content_id" <> "to_content_id"),
	CONSTRAINT "canvas_relations_revision_check" CHECK ("revision" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "canvas_relations_active_key" ON "canvas_relations" ("user_id","from_content_id","to_content_id","label") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "canvas_board_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"board_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"content_id" uuid,
	"target_board_id" uuid,
	"region_id" uuid,
	"tree_parent_item_id" uuid,
	"sort_order" integer NOT NULL,
	"x" double precision NOT NULL,
	"y" double precision NOT NULL,
	"w" double precision NOT NULL,
	"h" double precision NOT NULL,
	"display" text,
	"style" text,
	"layout" text,
	"title" text,
	"collapsed" boolean NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "canvas_board_items_id_user_unique" UNIQUE("id","user_id"),
	CONSTRAINT "canvas_board_items_board_user_fk" FOREIGN KEY ("board_id","user_id") REFERENCES "canvas_boards"("id","user_id"),
	CONSTRAINT "canvas_board_items_content_user_fk" FOREIGN KEY ("content_id","user_id") REFERENCES "canvas_contents"("id","user_id"),
	CONSTRAINT "canvas_board_items_target_user_fk" FOREIGN KEY ("target_board_id","user_id") REFERENCES "canvas_boards"("id","user_id"),
	CONSTRAINT "canvas_board_items_kind_check" CHECK (
		("kind" = 'content' AND "content_id" IS NOT NULL AND "target_board_id" IS NULL AND "layout" IS NULL AND "title" IS NULL AND "display" IN ('compact', 'summary', 'full'))
		OR ("kind" = 'region' AND "content_id" IS NULL AND "target_board_id" IS NULL AND "region_id" IS NULL AND "tree_parent_item_id" IS NULL AND "layout" IN ('free', 'mindmap') AND "title" IS NOT NULL AND "display" IS NULL AND "style" IS NULL)
		OR ("kind" = 'board_ref' AND "target_board_id" IS NOT NULL AND "content_id" IS NULL AND "display" = 'compact' AND "style" IS NULL AND "layout" IS NULL AND "title" IS NULL AND "target_board_id" <> "board_id")
	),
	CONSTRAINT "canvas_board_items_style_check" CHECK ("style" IS NULL OR "style" IN ('card', 'sticky', 'free_text')),
	CONSTRAINT "canvas_board_items_order_check" CHECK ("sort_order" >= 0)
);
--> statement-breakpoint
CREATE INDEX "canvas_board_items_board_idx" ON "canvas_board_items" ("board_id");
--> statement-breakpoint
CREATE INDEX "canvas_board_items_content_idx" ON "canvas_board_items" ("content_id");
--> statement-breakpoint
CREATE TABLE "canvas_material_links" (
	"user_id" uuid NOT NULL REFERENCES "users"("id"),
	"owner_kind" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"content_id" uuid NOT NULL,
	"sort_order" integer NOT NULL,
	CONSTRAINT "canvas_material_links_pk" PRIMARY KEY("owner_kind","owner_id","content_id"),
	CONSTRAINT "canvas_material_links_content_user_fk" FOREIGN KEY ("content_id","user_id") REFERENCES "canvas_contents"("id","user_id"),
	CONSTRAINT "canvas_material_links_owner_kind_check" CHECK ("owner_kind" IN ('content', 'relation')),
	CONSTRAINT "canvas_material_links_order_check" CHECK ("sort_order" >= 0)
);
--> statement-breakpoint
CREATE INDEX "canvas_material_links_owner_idx" ON "canvas_material_links" ("user_id","owner_kind","owner_id");
--> statement-breakpoint
CREATE TABLE "canvas_relation_views" (
	"user_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"relation_id" uuid NOT NULL,
	"from_item_id" uuid,
	"to_item_id" uuid,
	"hidden" boolean NOT NULL,
	"appearance" jsonb,
	CONSTRAINT "canvas_relation_views_pk" PRIMARY KEY("board_id","relation_id"),
	CONSTRAINT "canvas_relation_views_board_user_fk" FOREIGN KEY ("board_id","user_id") REFERENCES "canvas_boards"("id","user_id"),
	CONSTRAINT "canvas_relation_views_relation_user_fk" FOREIGN KEY ("relation_id","user_id") REFERENCES "canvas_relations"("id","user_id")
);
--> statement-breakpoint
CREATE INDEX "canvas_relation_views_relation_idx" ON "canvas_relation_views" ("relation_id");
--> statement-breakpoint
CREATE TABLE "canvas_assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "users"("id"),
	"mime" text NOT NULL,
	"byte_size" integer NOT NULL,
	"storage_key" text,
	"builtin_key" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "canvas_assets_id_user_unique" UNIQUE("id","user_id"),
	CONSTRAINT "canvas_assets_source_check" CHECK (
		("builtin_key" IS NULL AND "storage_key" IS NOT NULL AND "byte_size" > 0 AND "mime" IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif'))
		OR ("builtin_key" = 'inspiration' AND "storage_key" IS NULL AND "byte_size" = 0 AND "mime" = 'image/svg+xml')
	)
);
--> statement-breakpoint
CREATE INDEX "canvas_assets_user_idx" ON "canvas_assets" ("user_id");
--> statement-breakpoint
CREATE TABLE "canvas_asset_refs" (
	"asset_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"content_id" uuid NOT NULL,
	CONSTRAINT "canvas_asset_refs_pk" PRIMARY KEY("content_id","asset_id"),
	CONSTRAINT "canvas_asset_refs_asset_user_fk" FOREIGN KEY ("asset_id","user_id") REFERENCES "canvas_assets"("id","user_id"),
	CONSTRAINT "canvas_asset_refs_content_user_fk" FOREIGN KEY ("content_id","user_id") REFERENCES "canvas_contents"("id","user_id")
);
--> statement-breakpoint
CREATE TABLE "canvas_command_receipts" (
	"user_id" uuid NOT NULL REFERENCES "users"("id"),
	"board_id" uuid NOT NULL,
	"mutation_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"response" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "canvas_command_receipts_pk" PRIMARY KEY("user_id","board_id","mutation_id"),
	CONSTRAINT "canvas_command_receipts_board_user_fk" FOREIGN KEY ("board_id","user_id") REFERENCES "canvas_boards"("id","user_id")
);
--> statement-breakpoint
CREATE INDEX "canvas_command_receipts_expires_idx" ON "canvas_command_receipts" ("expires_at");
--> statement-breakpoint
CREATE TABLE "canvas_history" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "users"("id"),
	"record" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "canvas_history_user_idx" ON "canvas_history" ("user_id","created_at");
--> statement-breakpoint
CREATE TABLE "canvas_tombstones" (
	"user_id" uuid NOT NULL REFERENCES "users"("id"),
	"resource_kind" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"history_id" uuid NOT NULL,
	"open" boolean NOT NULL,
	CONSTRAINT "canvas_tombstones_pk" PRIMARY KEY("user_id","resource_kind","resource_id"),
	CONSTRAINT "canvas_tombstones_kind_check" CHECK ("resource_kind" IN ('content', 'relation', 'board')),
	CONSTRAINT "canvas_tombstones_revision_check" CHECK ("revision" >= 1)
);
