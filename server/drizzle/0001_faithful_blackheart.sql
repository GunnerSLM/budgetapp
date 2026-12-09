CREATE INDEX `categories_group_idx` ON `categories` (`group_id`);--> statement-breakpoint
CREATE INDEX `monthly_budgets_month_idx` ON `monthly_budgets` (`month`);--> statement-breakpoint
CREATE INDEX `transaction_splits_category_idx` ON `transaction_splits` (`category_id`);--> statement-breakpoint
CREATE INDEX `transactions_category_idx` ON `transactions` (`category_id`);--> statement-breakpoint
CREATE INDEX `transactions_transfer_peer_idx` ON `transactions` (`transfer_peer_id`);--> statement-breakpoint
CREATE INDEX `transactions_recurring_item_idx` ON `transactions` (`recurring_item_id`);