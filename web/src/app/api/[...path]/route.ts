import { createServer } from 'node:http';

import { createConfiguredApp } from '@media-content/server';

export const runtime = 'nodejs';
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

let baseUrlPromise: Promise<string> | null = null;

function getBaseUrl(): Promise<string> {
  if (!baseUrlPromise) {
    baseUrlPromise = new Promise((resolve, reject) => {
      const server = createServer(createConfiguredApp());
      server.once('error', err => {
        baseUrlPromise = null;
        reject(err);
      });
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
          reject(new Error('Failed to bind internal API server'));
          return;
        }
        resolve(`http://127.0.0.1:${address.port}`);
      });
    });
  }
  return baseUrlPromise;
}

async function handler(req: Request): Promise<Response> {
  try {
    const baseUrl = await getBaseUrl();
    const incoming = new URL(req.url);
    const target = `${baseUrl}${incoming.pathname}${incoming.search}`;

    const headers = new Headers(req.headers);
    headers.delete('host');
    headers.delete('connection');
    headers.delete('content-length');

    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const init: RequestInit & { duplex?: 'half' } = {
      method: req.method,
      headers,
      redirect: 'manual',
      signal: req.signal,
      ...(hasBody && req.body ? { body: req.body, duplex: 'half' } : {}),
    };

    const upstream = await fetch(target, init);
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: upstream.headers,
    });
  } catch (err) {
    console.error('[api]', err);
    const message = err instanceof Error ? err.message : 'Internal server error';
    return Response.json({ error: message, code: 'internal_error' }, { status: 500 });
  }
}

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
