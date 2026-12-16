CREATE TABLE `devices` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`custom_name` text,
	`brand` text,
	`model` text,
	`ip` text,
	`targets` text NOT NULL,
	`preferred_kind` text,
	`remote` text,
	`remote_mode` text DEFAULT 'buttons' NOT NULL,
	`beta_note_hidden` integer DEFAULT false NOT NULL,
	`test_result` text,
	`last_used_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `devices_used_idx` ON `devices` (`last_used_at`);--> statement-breakpoint
CREATE TABLE `favorites` (
	`item_key` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`item` text NOT NULL,
	`added_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `favorites_added_idx` ON `favorites` (`added_at`);--> statement-breakpoint
CREATE TABLE `format_memory` (
	`device_id` text NOT NULL,
	`format_key` text NOT NULL,
	`played` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`device_id`, `format_key`),
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `network_folders` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`host` text NOT NULL,
	`share` text NOT NULL,
	`path` text DEFAULT '' NOT NULL,
	`user_name` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `playlist_items` (
	`id` text PRIMARY KEY NOT NULL,
	`playlist_id` text NOT NULL,
	`sort` real NOT NULL,
	`item_key` text NOT NULL,
	`kind` text NOT NULL,
	`item` text NOT NULL,
	FOREIGN KEY (`playlist_id`) REFERENCES `playlists`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `playlist_items_list_idx` ON `playlist_items` (`playlist_id`,`sort`);--> statement-breakpoint
CREATE TABLE `playlists` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `playlists_name_idx` ON `playlists` (`name_key`);--> statement-breakpoint
CREATE TABLE `queue_items` (
	`position` integer PRIMARY KEY NOT NULL,
	`original` integer NOT NULL,
	`item` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `recents` (
	`item_key` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`item` text NOT NULL,
	`played_at` integer NOT NULL,
	`device_name` text
);
--> statement-breakpoint
CREATE INDEX `recents_played_idx` ON `recents` (`played_at`);--> statement-breakpoint
CREATE TABLE `resume_positions` (
	`item_key` text PRIMARY KEY NOT NULL,
	`position_ms` integer NOT NULL,
	`duration_ms` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `rotations` (
	`item_key` text PRIMARY KEY NOT NULL,
	`degrees` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
