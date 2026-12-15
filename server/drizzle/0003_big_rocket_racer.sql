ALTER TABLE `accounts` ADD `member_id` text REFERENCES members(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `accounts_member_idx` ON `accounts` (`member_id`);--> statement-breakpoint
ALTER TABLE `categories` ADD `member_id` text REFERENCES members(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `categories_member_idx` ON `categories` (`member_id`);--> statement-breakpoint
ALTER TABLE `categorization_rules` ADD `member_id` text REFERENCES members(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `categorization_rules_member_idx` ON `categorization_rules` (`member_id`);--> statement-breakpoint
ALTER TABLE `category_groups` ADD `member_id` text REFERENCES members(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `category_groups_member_idx` ON `category_groups` (`member_id`);--> statement-breakpoint
ALTER TABLE `import_profiles` ADD `member_id` text REFERENCES members(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `import_profiles_member_idx` ON `import_profiles` (`member_id`);--> statement-breakpoint
ALTER TABLE `monthly_budgets` ADD `member_id` text REFERENCES members(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `monthly_budgets_member_idx` ON `monthly_budgets` (`member_id`);--> statement-breakpoint
ALTER TABLE `recurring_items` ADD `member_id` text REFERENCES members(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `recurring_items_member_idx` ON `recurring_items` (`member_id`);--> statement-breakpoint
ALTER TABLE `settings` ADD `member_id` text REFERENCES members(id) ON DELETE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX `settings_member_idx` ON `settings` (`member_id`);--> statement-breakpoint
ALTER TABLE `transactions` ADD `member_id` text REFERENCES members(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `transactions_member_idx` ON `transactions` (`member_id`);--> statement-breakpoint
CREATE INDEX `transactions_member_date_idx` ON `transactions` (`member_id`,`date`);