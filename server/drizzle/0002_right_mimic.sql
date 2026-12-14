CREATE TABLE `members` (
	`id` text PRIMARY KEY NOT NULL,
	`external_identity` text NOT NULL,
	`email` text,
	`display_name` text NOT NULL,
	`role` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `members_external_identity_idx` ON `members` (`external_identity`);