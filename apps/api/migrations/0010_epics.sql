CREATE TABLE "epic" (
	"owner" text DEFAULT current_setting('app.owner', true) NOT NULL,
	"id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"icon" text,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "epic_owner_id_pk" PRIMARY KEY("owner","id"),
	CONSTRAINT "epic_owner_id_project_unique" UNIQUE("owner","id","project_id"),
	CONSTRAINT "epic_name_sealed" CHECK ("name" ~ '^abe1[.][A-Za-z0-9_-]{38,}$' and char_length("name") <= 1643),
	CONSTRAINT "epic_icon_sealed" CHECK ("icon" ~ '^abe1[.][A-Za-z0-9_-]{38,}$' and char_length("icon") <= 213)
);
--> statement-breakpoint
ALTER TABLE "epic" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "epic_id" uuid;--> statement-breakpoint
ALTER TABLE "epic" ADD CONSTRAINT "epic_owner_app_user_username_fk" FOREIGN KEY ("owner") REFERENCES "public"."app_user"("username") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "epic" ADD CONSTRAINT "epic_project_fk" FOREIGN KEY ("owner","project_id") REFERENCES "public"."project"("owner","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "epic_project_idx" ON "epic" USING btree ("owner","project_id");--> statement-breakpoint
CREATE INDEX "task_epic_idx" ON "task" USING btree ("owner","epic_id");--> statement-breakpoint
CREATE POLICY "tenant" ON "epic" AS PERMISSIVE FOR ALL TO "board_app" USING ("owner" = (select current_setting('app.owner', true))) WITH CHECK ("owner" = (select current_setting('app.owner', true)));--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_epic_fk" FOREIGN KEY ("owner","epic_id","project_id") REFERENCES "public"."epic"("owner","id","project_id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "epic" TO "board_app";--> statement-breakpoint
ALTER TABLE "epic" FORCE ROW LEVEL SECURITY;
