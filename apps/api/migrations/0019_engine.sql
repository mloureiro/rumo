ALTER TABLE "schedule" ADD COLUMN "engine" text;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "engine" text;--> statement-breakpoint
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_engine_shape" CHECK ("schedule"."engine" ~ '^[a-z][a-z0-9-]{0,15}(:[a-z0-9][a-z0-9-]{0,31})?$');--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_engine_shape" CHECK ("task"."engine" ~ '^[a-z][a-z0-9-]{0,15}(:[a-z0-9][a-z0-9-]{0,31})?$');