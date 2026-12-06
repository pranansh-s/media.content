import { randomUUID } from 'node:crypto';

import type { Client, Row } from '@libsql/client';
import type {
  Asset,
  AssetStatus,
  Brand,
  Campaign,
  CampaignPlan,
  CampaignStatus,
  CampaignSummary,
  CreateBrandRequest,
  GeneratableChannel,
  ImageChannel,
  ImageRevision,
  StyleId,
  TextChannel,
  TextRevision,
  UpdateBrandRequest,
} from '@media-content/shared';

import { DEFAULT_BRAND } from '../fixtures/brand';

export type ChunkSource = 'references' | 'url' | 'revision';

export interface BrandChunk {
  id: string;
  source: ChunkSource;
  ref: string | null;
  text: string;
  embedding: Float32Array;
}

export interface AssetContext {
  asset: Asset;
  campaign: {
    id: string;
    prompt: string;
    styleId: StyleId | null;
    styleText: string | null;
    plan: CampaignPlan | null;
  };
  brand: Brand;
}

export type Store = ReturnType<typeof createStore>;

function toBrand(row: Row): Brand {
  return {
    id: String(row.id),
    name: String(row.name),
    tagline: row.tagline === null ? null : String(row.tagline),
    writingStyle: row.writing_style === null ? null : String(row.writing_style),
    references: row.references_text === null ? null : String(row.references_text),
  };
}

function toRevision(row: Row, kind: 'text' | 'image'): TextRevision | ImageRevision {
  const base = {
    id: String(row.id),
    createdAt: String(row.created_at),
    prompt: row.prompt === null ? null : String(row.prompt),
    source: String(row.source) as 'generated' | 'refined' | 'manual',
  };
  return kind === 'text'
    ? { ...base, body: row.body === null ? '' : String(row.body) }
    : {
        ...base,
        url: row.url === null ? '' : String(row.url),
        alt: row.alt === null ? '' : String(row.alt),
      };
}

function toEmbedding(blob: unknown): Float32Array {
  if (blob instanceof ArrayBuffer) return new Float32Array(blob);
  if (ArrayBuffer.isView(blob)) {
    return new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength));
  }
  throw new Error('Invalid embedding blob');
}

function toBlobBytes(embedding: Float32Array): Uint8Array {
  return new Uint8Array(embedding.buffer, embedding.byteOffset, embedding.byteLength);
}

function toCampaignSummary(row: Row): CampaignSummary {
  return {
    id: String(row.id),
    brandId: String(row.brand_id),
    prompt: String(row.prompt),
    styleId: row.style_id === null ? null : (String(row.style_id) as StyleId),
    plan: row.plan_json ? (JSON.parse(String(row.plan_json)) as CampaignPlan) : null,
    channels: JSON.parse(String(row.channels)) as GeneratableChannel[],
    status: String(row.status) as CampaignStatus,
    createdAt: String(row.created_at),
  };
}

export function createStore(db: Client) {
  async function hydrateAsset(row: Row): Promise<Asset> {
    const id = String(row.id);
    const kind = String(row.kind) as 'text' | 'image';
    const { rows: revisionRows } = await db.execute({
      sql: 'SELECT * FROM revisions WHERE asset_id = ? ORDER BY position',
      args: [id],
    });
    const base = {
      id,
      campaignId: String(row.campaign_id),
      status: String(row.status) as AssetStatus,
    };
    return kind === 'text'
      ? {
          ...base,
          kind: 'text',
          channel: String(row.channel) as TextChannel,
          revisions: revisionRows.map(revision => toRevision(revision, 'text') as TextRevision),
        }
      : {
          ...base,
          kind: 'image',
          channel: String(row.channel) as ImageChannel,
          revisions: revisionRows.map(revision => toRevision(revision, 'image') as ImageRevision),
        };
  }

  async function hydrateCampaign(row: Row): Promise<Campaign> {
    const id = String(row.id);
    const { rows: assetRows } = await db.execute({
      sql: 'SELECT * FROM assets WHERE campaign_id = ? ORDER BY rowid',
      args: [id],
    });
    const assets = await Promise.all(assetRows.map(hydrateAsset));
    return {
      ...toCampaignSummary(row),
      assets,
    };
  }

  return {
    async seedDefaultBrand(): Promise<Brand> {
      const { rows } = await db.execute('SELECT COUNT(*) AS count FROM brands');
      const count = Number(rows[0]?.count ?? 0);
      if (count === 0) {
        await db.execute({
          sql: 'INSERT INTO brands (id, name, tagline, writing_style, references_text, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          args: [
            DEFAULT_BRAND.id,
            DEFAULT_BRAND.name,
            DEFAULT_BRAND.tagline,
            DEFAULT_BRAND.writingStyle,
            DEFAULT_BRAND.references,
            new Date().toISOString(),
          ],
        });
      }
      const brands = await this.listBrands();
      return brands[0]!;
    },

    async listBrands(): Promise<Brand[]> {
      const { rows } = await db.execute('SELECT * FROM brands ORDER BY created_at');
      return rows.map(toBrand);
    },

    async getBrand(id: string): Promise<Brand | null> {
      const { rows } = await db.execute({ sql: 'SELECT * FROM brands WHERE id = ?', args: [id] });
      return rows[0] ? toBrand(rows[0]) : null;
    },

    async createBrand(input: CreateBrandRequest): Promise<Brand> {
      const brand: Brand = { id: randomUUID(), ...input };
      await db.execute({
        sql: 'INSERT INTO brands (id, name, tagline, writing_style, references_text, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        args: [
          brand.id,
          brand.name,
          brand.tagline,
          brand.writingStyle,
          brand.references,
          new Date().toISOString(),
        ],
      });
      return brand;
    },

    async updateBrand(id: string, input: UpdateBrandRequest): Promise<Brand | null> {
      const result = await db.execute({
        sql: 'UPDATE brands SET name = ?, tagline = ?, writing_style = ?, references_text = ? WHERE id = ?',
        args: [input.name, input.tagline, input.writingStyle, input.references, id],
      });
      return result.rowsAffected > 0 ? { id, ...input } : null;
    },

    async deleteBrand(id: string): Promise<'deleted' | 'not_found' | 'last_brand'> {
      const { rows: existing } = await db.execute({ sql: 'SELECT id FROM brands WHERE id = ?', args: [id] });
      if (existing.length === 0) return 'not_found';
      const { rows } = await db.execute('SELECT COUNT(*) AS count FROM brands');
      if (Number(rows[0]?.count ?? 0) <= 1) return 'last_brand';
      await db.execute({ sql: 'DELETE FROM brands WHERE id = ?', args: [id] });
      return 'deleted';
    },

    async insertCampaign(campaign: Campaign, styleText: string | null): Promise<void> {
      await db.batch(
        [
          {
            sql: 'INSERT INTO campaigns (id, brand_id, prompt, style_id, style_text, plan_json, channels, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            args: [
              campaign.id,
              campaign.brandId,
              campaign.prompt,
              campaign.styleId,
              styleText,
              campaign.plan ? JSON.stringify(campaign.plan) : null,
              JSON.stringify(campaign.channels),
              campaign.status,
              campaign.createdAt,
            ],
          },
          ...campaign.assets.map(asset => ({
            sql: 'INSERT INTO assets (id, campaign_id, kind, channel, status) VALUES (?, ?, ?, ?, ?)',
            args: [asset.id, campaign.id, asset.kind, asset.channel, asset.status],
          })),
        ],
        'write'
      );
    },

    async setCampaignStatus(id: string, status: CampaignStatus): Promise<void> {
      await db.execute({ sql: 'UPDATE campaigns SET status = ? WHERE id = ?', args: [status, id] });
    },

    async setCampaignPlan(id: string, plan: CampaignPlan): Promise<void> {
      await db.execute({
        sql: 'UPDATE campaigns SET plan_json = ? WHERE id = ?',
        args: [JSON.stringify(plan), id],
      });
    },

    async updateAssetStatus(id: string, status: AssetStatus): Promise<void> {
      await db.execute({ sql: 'UPDATE assets SET status = ? WHERE id = ?', args: [status, id] });
    },

    async failInFlightAssets(campaignId: string): Promise<void> {
      await db.execute({
        sql: "UPDATE assets SET status = 'failed' WHERE campaign_id = ? AND status IN ('pending','generating')",
        args: [campaignId],
      });
    },

    async reconcileStuckStatuses(): Promise<void> {
      await db.batch(
        [
          "UPDATE assets SET status = 'failed' WHERE status IN ('pending','generating')",
          "UPDATE campaigns SET status = 'failed' WHERE status = 'generating'",
        ],
        'write'
      );
    },

    async appendRevision(assetId: string, revision: TextRevision | ImageRevision): Promise<Asset> {
      const { rows } = await db.execute({
        sql: 'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM revisions WHERE asset_id = ?',
        args: [assetId],
      });
      const next = Number(rows[0]?.next ?? 0);
      await db.execute({
        sql: 'INSERT INTO revisions (id, asset_id, created_at, prompt, source, body, url, alt, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        args: [
          revision.id,
          assetId,
          revision.createdAt,
          revision.prompt,
          revision.source,
          'body' in revision ? revision.body : null,
          'url' in revision ? revision.url : null,
          'alt' in revision ? revision.alt : null,
          next,
        ],
      });
      const { rows: assetRows } = await db.execute({ sql: 'SELECT * FROM assets WHERE id = ?', args: [assetId] });
      return hydrateAsset(assetRows[0]!);
    },

    async listCampaigns(brandId: string, query?: string): Promise<CampaignSummary[]> {
      const { rows } = query
        ? await db.execute({
            sql: 'SELECT * FROM campaigns WHERE brand_id = ? AND prompt LIKE ? ORDER BY created_at DESC',
            args: [brandId, `%${query}%`],
          })
        : await db.execute({
            sql: 'SELECT * FROM campaigns WHERE brand_id = ? ORDER BY created_at DESC',
            args: [brandId],
          });
      return rows.map(toCampaignSummary);
    },

    async listImageUrlsForCampaign(campaignId: string): Promise<string[]> {
      const { rows } = await db.execute({
        sql: 'SELECT r.url AS url FROM revisions r JOIN assets a ON a.id = r.asset_id WHERE a.campaign_id = ? AND r.url IS NOT NULL',
        args: [campaignId],
      });
      return rows.map(r => String(r.url));
    },

    async listImageUrlsForBrand(brandId: string): Promise<string[]> {
      const { rows } = await db.execute({
        sql: 'SELECT r.url AS url FROM revisions r JOIN assets a ON a.id = r.asset_id JOIN campaigns c ON c.id = a.campaign_id WHERE c.brand_id = ? AND r.url IS NOT NULL',
        args: [brandId],
      });
      return rows.map(r => String(r.url));
    },

    async deleteCampaign(campaignId: string): Promise<boolean> {
      const result = await db.execute({ sql: 'DELETE FROM campaigns WHERE id = ?', args: [campaignId] });
      return result.rowsAffected > 0;
    },

    async getRevision(
      assetId: string,
      revisionId: string
    ): Promise<((TextRevision | ImageRevision) & { kind: 'text' | 'image' }) | null> {
      const { rows: assetRows } = await db.execute({ sql: 'SELECT * FROM assets WHERE id = ?', args: [assetId] });
      const assetRow = assetRows[0];
      if (!assetRow) return null;
      const { rows: revRows } = await db.execute({
        sql: 'SELECT * FROM revisions WHERE id = ? AND asset_id = ?',
        args: [revisionId, assetId],
      });
      const row = revRows[0];
      if (!row) return null;
      const kind = String(assetRow.kind) as 'text' | 'image';
      return { ...toRevision(row, kind), kind };
    },

    async getCampaign(id: string): Promise<Campaign | null> {
      const { rows } = await db.execute({ sql: 'SELECT * FROM campaigns WHERE id = ?', args: [id] });
      return rows[0] ? hydrateCampaign(rows[0]) : null;
    },

    async getAssetContext(assetId: string): Promise<AssetContext | null> {
      const { rows: assetRows } = await db.execute({ sql: 'SELECT * FROM assets WHERE id = ?', args: [assetId] });
      const assetRow = assetRows[0];
      if (!assetRow) return null;
      const { rows: campaignRows } = await db.execute({
        sql: 'SELECT * FROM campaigns WHERE id = ?',
        args: [String(assetRow.campaign_id)],
      });
      const campaignRow = campaignRows[0]!;
      const { rows: brandRows } = await db.execute({
        sql: 'SELECT * FROM brands WHERE id = ?',
        args: [String(campaignRow.brand_id)],
      });
      const brandRow = brandRows[0]!;
      return {
        asset: await hydrateAsset(assetRow),
        campaign: {
          id: String(campaignRow.id),
          prompt: String(campaignRow.prompt),
          styleId: campaignRow.style_id === null ? null : (String(campaignRow.style_id) as StyleId),
          styleText: campaignRow.style_text === null ? null : String(campaignRow.style_text),
          plan: campaignRow.plan_json ? (JSON.parse(String(campaignRow.plan_json)) as CampaignPlan) : null,
        },
        brand: toBrand(brandRow),
      };
    },

    async replaceChunks(
      brandId: string,
      source: ChunkSource,
      chunks: { ref: string | null; text: string; embedding: Float32Array }[]
    ): Promise<void> {
      await db.batch(
        [
          {
            sql: 'DELETE FROM brand_chunks WHERE brand_id = ? AND source = ?',
            args: [brandId, source],
          },
          ...chunks.map(chunk => ({
            sql: 'INSERT INTO brand_chunks (id, brand_id, source, ref, text, embedding) VALUES (?, ?, ?, ?, ?, ?)',
            args: [randomUUID(), brandId, source, chunk.ref, chunk.text, toBlobBytes(chunk.embedding)],
          })),
        ],
        'write'
      );
    },

    async appendChunk(
      brandId: string,
      source: ChunkSource,
      ref: string | null,
      text: string,
      embedding: Float32Array
    ): Promise<void> {
      await db.execute({
        sql: 'INSERT INTO brand_chunks (id, brand_id, source, ref, text, embedding) VALUES (?, ?, ?, ?, ?, ?)',
        args: [randomUUID(), brandId, source, ref, text, toBlobBytes(embedding)],
      });
    },

    async appendChunkIfUnderCap(
      brandId: string,
      source: ChunkSource,
      ref: string | null,
      text: string,
      embedding: Float32Array,
      cap: number
    ): Promise<boolean> {
      const result = await db.execute({
        sql: `INSERT INTO brand_chunks (id, brand_id, source, ref, text, embedding)
              SELECT ?, ?, ?, ?, ?, ?
              WHERE (SELECT COUNT(*) FROM brand_chunks WHERE brand_id = ? AND source = ?) < ?`,
        args: [randomUUID(), brandId, source, ref, text, toBlobBytes(embedding), brandId, source, cap],
      });
      return result.rowsAffected > 0;
    },

    async listChunks(brandId: string): Promise<BrandChunk[]> {
      const { rows } = await db.execute({
        sql: 'SELECT * FROM brand_chunks WHERE brand_id = ?',
        args: [brandId],
      });
      return rows.map(row => ({
        id: String(row.id),
        source: String(row.source) as ChunkSource,
        ref: row.ref === null ? null : String(row.ref),
        text: String(row.text),
        embedding: toEmbedding(row.embedding),
      }));
    },

    async countChunks(brandId: string, source?: ChunkSource): Promise<number> {
      const { rows } = source
        ? await db.execute({
            sql: 'SELECT COUNT(*) AS count FROM brand_chunks WHERE brand_id = ? AND source = ?',
            args: [brandId, source],
          })
        : await db.execute({
            sql: 'SELECT COUNT(*) AS count FROM brand_chunks WHERE brand_id = ?',
            args: [brandId],
          });
      return Number(rows[0]?.count ?? 0);
    },
  };
}
