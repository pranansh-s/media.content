import { createApp } from './app';
import { DEFAULT_DB_PATH, openDatabase } from './db/database';
import { GeminiProvider } from './providers/gemini-provider';

export { createApp, type AppOptions } from './app';
export { DEFAULT_DB_PATH, ensureSchema, openDatabase } from './db/database';
export { createStore, type Store } from './db/store';
export { GeminiProvider } from './providers/gemini-provider';

export function createConfiguredApp(options: { imageDir?: string } = {}) {
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    throw new Error('GOOGLE_GENERATIVE_AI_API_KEY is not set — add it to your environment (see server/.env.example)');
  }

  const textProvider = new GeminiProvider();

  return createApp({
    provider: {
      generateText: spec => textProvider.generateText(spec),
      generateImage: async () => {
        throw new Error('Image generation is on the roadmap and not available yet');
      },
    },
    db: openDatabase(process.env.TURSO_DATABASE_URL || process.env.DB_PATH || DEFAULT_DB_PATH),
    imageDir: options.imageDir,
  });
}
