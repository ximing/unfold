ALTER TABLE "canvas_history" ADD COLUMN IF NOT EXISTS "seq" bigint;
--> statement-breakpoint
ALTER TABLE "canvas_history" ADD COLUMN IF NOT EXISTS "origin" text;
--> statement-breakpoint
ALTER TABLE "canvas_history" ADD COLUMN IF NOT EXISTS "applied_history_id" uuid;
--> statement-breakpoint
ALTER TABLE "canvas_history" ADD COLUMN IF NOT EXISTS "client_id" text;
--> statement-breakpoint
WITH numbered AS (
	SELECT "id", row_number() OVER (PARTITION BY "user_id" ORDER BY "created_at", "id") AS n
	FROM "canvas_history"
	WHERE "seq" IS NULL
)
UPDATE "canvas_history" AS h
SET "seq" = numbered.n
FROM numbered
WHERE h."id" = numbered."id" AND h."seq" IS NULL;
--> statement-breakpoint
UPDATE "canvas_history" SET "origin" = 'command' WHERE "origin" IS NULL;
--> statement-breakpoint
ALTER TABLE "canvas_history" ALTER COLUMN "seq" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "canvas_history" ALTER COLUMN "origin" SET NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "canvas_history_user_seq_idx" ON "canvas_history" ("user_id","seq");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "canvas_history_applied_idx" ON "canvas_history" ("applied_history_id") WHERE "applied_history_id" IS NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "canvas_history" ADD CONSTRAINT "canvas_history_applied_fk" FOREIGN KEY ("applied_history_id") REFERENCES "canvas_history"("id");
EXCEPTION
	WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "canvas_history" ADD CONSTRAINT "canvas_history_origin_check" CHECK ("origin" IN ('command', 'undo', 'redo'));
EXCEPTION
	WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "canvas_history" ADD CONSTRAINT "canvas_history_link_check" CHECK (
		("origin" = 'command' AND "applied_history_id" IS NULL)
		OR ("origin" IN ('undo', 'redo') AND "applied_history_id" IS NOT NULL)
	);
EXCEPTION
	WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "canvas_history" ADD CONSTRAINT "canvas_history_client_check" CHECK ("client_id" IS NULL OR char_length("client_id") <= 80);
EXCEPTION
	WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "canvas_resource_heads" (
	"user_id" uuid NOT NULL REFERENCES "users"("id"),
	"resource_kind" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"logical_id" uuid NOT NULL,
	"present" boolean NOT NULL,
	"revision" integer,
	CONSTRAINT "canvas_resource_heads_pk" PRIMARY KEY("user_id","resource_kind","resource_id"),
	CONSTRAINT "canvas_resource_heads_kind_check" CHECK ("resource_kind" IN ('content', 'relation', 'board')),
	CONSTRAINT "canvas_resource_heads_state_check" CHECK (
		("present" = true AND "revision" IS NOT NULL AND "revision" >= 1)
		OR ("present" = false AND "revision" IS NULL)
	)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "canvas_history_effects" (
	"history_id" uuid NOT NULL REFERENCES "canvas_history"("id"),
	"user_id" uuid NOT NULL REFERENCES "users"("id"),
	"resource_kind" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"before_logical_id" uuid NOT NULL,
	"after_logical_id" uuid NOT NULL,
	CONSTRAINT "canvas_history_effects_pk" PRIMARY KEY("history_id","resource_kind","resource_id"),
	CONSTRAINT "canvas_history_effects_kind_check" CHECK ("resource_kind" IN ('content', 'relation', 'board')),
	CONSTRAINT "canvas_history_effects_logical_check" CHECK ("before_logical_id" <> "after_logical_id")
);
