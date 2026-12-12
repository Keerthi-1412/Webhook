CREATE TABLE `endpoints` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`created_at` text NOT NULL,
	`forward_url` text,
	`forward_enabled` integer DEFAULT false NOT NULL,
	`signing_provider` text DEFAULT 'none' NOT NULL,
	`signing_secret` text,
	`max_body_bytes` integer DEFAULT 1048576 NOT NULL,
	`retry_max_attempts` integer DEFAULT 5 NOT NULL,
	`retry_base_delay_ms` integer DEFAULT 1000 NOT NULL,
	`retry_max_delay_ms` integer DEFAULT 60000 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `endpoints_key_unique` ON `endpoints` (`key`);--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`endpoint_id` text NOT NULL,
	`received_at` text NOT NULL,
	`method` text NOT NULL,
	`path` text NOT NULL,
	`headers` text NOT NULL,
	`query` text NOT NULL,
	`body_raw` text NOT NULL,
	`body_encoding` text NOT NULL,
	`content_type` text,
	`source_ip` text,
	`signature_valid` integer,
	`signature_error` text,
	`status` text NOT NULL,
	FOREIGN KEY (`endpoint_id`) REFERENCES `endpoints`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `events_endpoint_received_idx` ON `events` (`endpoint_id`,`received_at`,`id`);