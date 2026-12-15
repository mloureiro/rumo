CREATE TABLE "task_dependency" (
	"owner" text DEFAULT current_setting('app.owner', true) NOT NULL,
	"task_id" text NOT NULL,
	"blocker_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "task_dependency_owner_task_id_blocker_id_pk" PRIMARY KEY("owner","task_id","blocker_id"),
	CONSTRAINT "task_dependency_not_self" CHECK ("task_dependency"."task_id" <> "task_dependency"."blocker_id")
);
--> statement-breakpoint
ALTER TABLE "task_dependency" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "task_dependency" ADD CONSTRAINT "task_dependency_owner_app_user_username_fk" FOREIGN KEY ("owner") REFERENCES "public"."app_user"("username") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_dependency" ADD CONSTRAINT "task_dependency_task_fk" FOREIGN KEY ("owner","task_id") REFERENCES "public"."task"("owner","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_dependency" ADD CONSTRAINT "task_dependency_blocker_fk" FOREIGN KEY ("owner","blocker_id") REFERENCES "public"."task"("owner","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_dependency_blocker_idx" ON "task_dependency" USING btree ("owner","blocker_id");--> statement-breakpoint
CREATE POLICY "tenant" ON "task_dependency" AS PERMISSIVE FOR ALL TO "board_app" USING ("owner" = (select current_setting('app.owner', true))) WITH CHECK ("owner" = (select current_setting('app.owner', true)));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "task_dependency" TO "board_app";--> statement-breakpoint
ALTER TABLE "task_dependency" FORCE ROW LEVEL SECURITY;