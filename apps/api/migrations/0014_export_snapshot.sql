CREATE TABLE "account_export_page" (
	"owner" text DEFAULT current_setting('app.owner', true) NOT NULL,
	"snapshot" uuid NOT NULL,
	"account_table" text NOT NULL,
	"seq" integer NOT NULL,
	"rows" text NOT NULL,
	"more" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_export_page_owner_snapshot_account_table_seq_pk" PRIMARY KEY("owner","snapshot","account_table","seq"),
	CONSTRAINT "account_export_page_seq_range" CHECK ("account_export_page"."seq" >= 0)
);
--> statement-breakpoint
ALTER TABLE "account_export_page" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "account_export_page" ADD CONSTRAINT "account_export_page_owner_app_user_username_fk" FOREIGN KEY ("owner") REFERENCES "public"."app_user"("username") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant" ON "account_export_page" AS PERMISSIVE FOR ALL TO "board_app" USING ("owner" = (select current_setting('app.owner', true))) WITH CHECK ("owner" = (select current_setting('app.owner', true)));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "account_export_page" TO "board_app";--> statement-breakpoint
ALTER TABLE "account_export_page" FORCE ROW LEVEL SECURITY;
