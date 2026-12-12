CREATE TABLE `delivery_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`endpoint_id` text NOT NULL,
	`kind` text NOT NULL,
	`attempt_number` integer NOT NULL,
	`target_url` text NOT NULL,
	`request_headers` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`response_status` integer,
	`response_body_preview` text,
	`error_message` text,
	`outcome` text NOT NULL,
	`next_retry_at` text,
	`dead_letter` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`endpoint_id`) REFERENCES `endpoints`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `delivery_attempts_event_idx` ON `delivery_attempts` (`event_id`,`attempt_number`);--> statement-breakpoint
CREATE INDEX `delivery_attempts_endpoint_dead_idx` ON `delivery_attempts` (`endpoint_id`,`dead_letter`);--> statement-breakpoint
CREATE TABLE `delivery_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`endpoint_id` text NOT NULL,
	`kind` text NOT NULL,
	`target_url` text NOT NULL,
	`attempt_number` integer NOT NULL,
	`run_at` text NOT NULL,
	`locked_at` text,
	`locked_by` text,
	`state` text DEFAULT 'queued' NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`endpoint_id`) REFERENCES `endpoints`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `delivery_jobs_state_run_idx` ON `delivery_jobs` (`state`,`run_at`);