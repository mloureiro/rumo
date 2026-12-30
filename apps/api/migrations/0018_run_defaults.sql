ALTER TABLE "app_user" ADD COLUMN "default_model" text;--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "default_effort" "task_effort";--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "default_model" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "default_effort" "task_effort";--> statement-breakpoint
ALTER TABLE "app_user" ADD CONSTRAINT "app_user_default_model_shape" CHECK ("app_user"."default_model" ~ '^[A-Za-z0-9][]A-Za-z0-9._[-]{0,63}$');--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_default_model_shape" CHECK ("project"."default_model" ~ '^[A-Za-z0-9][]A-Za-z0-9._[-]{0,63}$');