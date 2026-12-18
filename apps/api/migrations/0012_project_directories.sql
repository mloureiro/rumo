CREATE TABLE "directory_request" (
	"owner" text DEFAULT current_setting('app.owner', true) NOT NULL,
	"id" uuid NOT NULL,
	"machine_id" text NOT NULL,
	"project_id" uuid NOT NULL,
	"path" text NOT NULL,
	"state" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "directory_request_owner_id_pk" PRIMARY KEY("owner","id"),
	CONSTRAINT "directory_request_state" CHECK ("directory_request"."state" in ('pending', 'refused')),
	CONSTRAINT "directory_request_reason" CHECK ("directory_request"."reason" is null or "directory_request"."reason" in ('not-found', 'not-a-directory', 'already-listed', 'too-many')),
	CONSTRAINT "directory_request_path_sealed" CHECK ("path" ~ '^abe1[.][A-Za-z0-9_-]{38,}$' and char_length("path") <= 5504)
);
--> statement-breakpoint
ALTER TABLE "directory_request" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "directory" ADD COLUMN "last_used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "directory_request" ADD CONSTRAINT "directory_request_owner_app_user_username_fk" FOREIGN KEY ("owner") REFERENCES "public"."app_user"("username") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "directory_request" ADD CONSTRAINT "directory_request_machine_fk" FOREIGN KEY ("owner","machine_id") REFERENCES "public"."machine"("owner","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "directory_request" ADD CONSTRAINT "directory_request_project_fk" FOREIGN KEY ("owner","project_id") REFERENCES "public"."project"("owner","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "directory_request_machine_idx" ON "directory_request" USING btree ("owner","machine_id","state");--> statement-breakpoint
CREATE POLICY "tenant" ON "directory_request" AS PERMISSIVE FOR ALL TO "board_app" USING ("owner" = (select current_setting('app.owner', true))) WITH CHECK ("owner" = (select current_setting('app.owner', true)));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "directory_request" TO "board_app";--> statement-breakpoint
ALTER TABLE "directory_request" FORCE ROW LEVEL SECURITY;