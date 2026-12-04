-- When feedback was marked done, so its debug log can be dropped a month later.
ALTER TABLE requests ADD COLUMN closed TEXT;
-- Rows already done get today, so their logs are kept for a month like any other.
UPDATE requests SET closed = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE status <> 'open';
