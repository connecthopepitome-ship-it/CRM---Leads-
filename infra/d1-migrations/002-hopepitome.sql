-- Additive migration 002: Hopepitome Lead Research Google Sheets Integration for Cloudflare D1
CREATE TABLE IF NOT EXISTS hopepitome_config (
  id TEXT PRIMARY KEY,
  spreadsheet_id TEXT NOT NULL,
  worksheet_name TEXT NOT NULL DEFAULT 'Leads',
  range TEXT NOT NULL DEFAULT 'A:AD',
  sync_enabled INTEGER NOT NULL DEFAULT 1,
  sync_interval_minutes INTEGER NOT NULL DEFAULT 15,
  mapping_json TEXT NOT NULL,
  auth_mode TEXT NOT NULL DEFAULT 'auto',
  status TEXT NOT NULL DEFAULT 'idle',
  last_sync_at TEXT,
  last_success_at TEXT,
  next_sync_at TEXT,
  last_error TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  detected_headers_json TEXT,
  last_run_stats_json TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hopepitome_sync_runs (
  id TEXT PRIMARY KEY,
  trigger TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  status TEXT NOT NULL,
  error TEXT,
  retries INTEGER NOT NULL DEFAULT 0,
  stats_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hopepitome_sync_logs (
  id TEXT PRIMARY KEY,
  sync_run_id TEXT NOT NULL,
  external_lead_id TEXT,
  lead_id TEXT,
  company_name TEXT,
  operation TEXT NOT NULL,
  reason TEXT,
  error_details TEXT,
  retries INTEGER NOT NULL DEFAULT 0,
  timestamp TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hopepitome_duplicates (
  id TEXT PRIMARY KEY,
  sync_run_id TEXT NOT NULL,
  external_lead_id TEXT NOT NULL,
  company_name TEXT,
  matched_lead_id TEXT NOT NULL,
  matched_company TEXT,
  match_reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_review',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_locks (
  id TEXT PRIMARY KEY,
  holder TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
