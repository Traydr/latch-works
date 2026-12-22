-- 0026_gather_box_tokens: the tokens Gather Box sends pages to To archive with, by hash.
-- Additive: a new table, nothing else changes.
CREATE TABLE "gather_box_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "gather_box_tokens_token_hash_unique" ON "gather_box_tokens" USING btree ("token_hash");