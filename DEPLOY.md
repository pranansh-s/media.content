# Deployment — Vercel + Turso ($0/mo)

media.content deploys as a **single Vercel project** with **Turso** (hosted SQLite) as the database:

- **Frontend + API**: Vercel Hobby ($0/mo) — Next.js serves pages and mounts the `@media-content/server` Express app at `/api/*` (`web/src/app/api/[...path]/route.ts`) with Fluid Compute (`maxDuration = 300`).
- **Database**: Turso Starter ($0/mo free tier — 100 DBs, 5 GB storage, 500M row reads/mo).

## Prerequisites

- A Vercel account (free Hobby plan)
- A Turso account (free Starter plan — no credit card required)
- Clerk keys (free tier) and a Gemini API key (free tier)
- The repository pushed to GitHub

## 1. Create a Turso database

Install the Turso CLI (or use the Turso web dashboard):

```bash
# macOS
brew install tursodatabase/tap/turso

# Sign up / log in
turso auth login

# Create the database in US East (iad / aws-us-east-1) to colocate with Vercel iad1
turso db create media-content --region aws-us-east-1

# Print the database URL (libsql://...)
turso db show media-content --url

# Create an auth token
turso db tokens create media-content
```

Save both `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`. Schema creation and default brand seeding happen automatically on the first request.

## 2. Deploy to Vercel

### Import the project

1. In the Vercel dashboard → **Add New Project** → import the GitHub repo
2. **Root Directory**: `web`
3. **Framework Preset**: Next.js (auto-detected)
4. **Node.js Version**: `20.x` (or `22.x`)

Vercel automatically detects the pnpm monorepo, installs workspace packages (`@media-content/shared` and `@media-content/server`), and runs `next build` inside `web/`.

### Set environment variables

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Your Clerk publishable key |
| `CLERK_SECRET_KEY` | Your Clerk secret key |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Your Gemini API key |
| `GEMINI_TEXT_MODEL` | `gemini-3.1-flash-lite` |
| `GEMINI_EMBEDDING_MODEL` | `gemini-embedding-001` |
| `GEMINI_CONCURRENCY` | `2` (safe for Gemini free-tier RPM limits) |
| `TURSO_DATABASE_URL` | `libsql://media-content-<your-org>.turso.io` |
| `TURSO_AUTH_TOKEN` | Token from `turso db tokens create` |

### Region

Set the Vercel Function Region to **Washington, D.C. (`iad1`)** in **Project Settings → Functions** so functions, Turso (`aws-us-east-1`), and the Gemini API sit in the same region.

### Verify

1. Health check:
   ```bash
   curl https://your-app.vercel.app/api/health
   # → {"status":"ok"}
   ```
2. Open `https://your-app.vercel.app` — landing page renders with fonts and animations.
3. Sign in via Clerk → `/studio` loads the seeded default brand from Turso.
4. Generate a campaign — SSE events stream in real time.
5. Add references (text or URL) to the brand and generate again — RAG chunks are stored in Turso and retrieved in prompts.

## Local development

You can run just `web` (it serves both UI and `/api/*` using a local SQLite file via `@libsql/client`):

```bash
# Copy env vars into web/.env (see web/.env.example)
# GOOGLE_GENERATIVE_AI_API_KEY, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, CLERK_SECRET_KEY
pnpm --filter @media-content/web dev
```

Or run `server/` standalone on `:4000` if you prefer:

```bash
pnpm --filter @media-content/server dev
```

## Architecture

```
Browser ──▶ Vercel (CDN + Next.js App Router)
               ├── Pages (/, /studio, /sign-in) ──▶ Next.js SSR / RSC
               └── /api/* (catch-all route.ts)  ──▶ Express 5 (Fluid Compute, 300s)
                                                      ├── Turso (libSQL over HTTPS)
                                                      └── Gemini API (text + embeddings)
```

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `/api/health` returns `503` | `TURSO_DATABASE_URL` or `TURSO_AUTH_TOKEN` invalid | Verify both env vars in Vercel; check `turso db show` |
| `500` on `/api/*` | Missing `GOOGLE_GENERATIVE_AI_API_KEY` | Add key in Vercel Project Settings → Environment Variables |
| Build fails: "Clerk keys missing" | Clerk env vars not set | Add `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` in Vercel |
| `429` errors on generation | Gemini free-tier RPM limit | Retry logic handles this automatically; keep `GEMINI_CONCURRENCY=2` |
