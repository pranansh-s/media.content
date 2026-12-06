import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { createClient as createHttpClient, type Client } from '@libsql/client/http';

export const DEFAULT_DB_PATH = join(process.cwd(), 'data', 'media-content.db');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS brands (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tagline TEXT,
  writing_style TEXT,
  references_text TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  prompt TEXT NOT NULL,
  style_id TEXT,
  style_text TEXT,
  plan_json TEXT,
  channels TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS revisions (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  prompt TEXT,
  source TEXT NOT NULL,
  body TEXT,
  url TEXT,
  alt TEXT,
  position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS brand_chunks (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  ref TEXT,
  text TEXT NOT NULL,
  embedding BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_campaigns_brand ON campaigns(brand_id, created_at);
CREATE INDEX IF NOT EXISTS idx_assets_campaign ON assets(campaign_id);
CREATE INDEX IF NOT EXISTS idx_revisions_asset ON revisions(asset_id, position);
CREATE INDEX IF NOT EXISTS idx_brand_chunks_brand ON brand_chunks(brand_id);
`;

function toLibsqlUrl(pathOrUrl: string): string {
  if (pathOrUrl === ':memory:') return ':memory:';
  if (/^(file|libsql|https?|wss?):/i.test(pathOrUrl)) {
    if (pathOrUrl.startsWith('file:')) {
      mkdirSync(dirname(pathOrUrl.slice('file:'.length)), { recursive: true });
    }
    return pathOrUrl;
  }
  mkdirSync(dirname(pathOrUrl), { recursive: true });
  return `file:${pathOrUrl}`;
}

function resolveDbUrl(pathOrUrl?: string): string {
  if (pathOrUrl) return toLibsqlUrl(pathOrUrl);
  if (process.env.TURSO_DATABASE_URL) return toLibsqlUrl(process.env.TURSO_DATABASE_URL);
  if (process.env.VERCEL === '1') {
    throw new Error('TURSO_DATABASE_URL is not set — add it to your Vercel project environment variables');
  }
  return toLibsqlUrl(process.env.DB_PATH || DEFAULT_DB_PATH);
}

export function openDatabase(pathOrUrl?: string, authToken: string | undefined = process.env.TURSO_AUTH_TOKEN): Client {
  const url = resolveDbUrl(pathOrUrl);
  if (/^(libsql|https?|wss?):/i.test(url)) {
    return createHttpClient({ url, authToken });
  }
  const require = createRequire(import.meta.url);
  const { createClient } = require('@libsql/client') as typeof import('@libsql/client');
  return createClient({ url });
}

export async function ensureSchema(db: Client): Promise<void> {
  await db.execute('PRAGMA foreign_keys = ON');
  await db.executeMultiple(SCHEMA);
}
