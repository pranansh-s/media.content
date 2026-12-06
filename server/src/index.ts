import { SHARED_VERSION } from '@media-content/shared';

import { createConfiguredApp } from './export';
import { createImageStore } from './images';

try {
  process.loadEnvFile?.();
} catch {}

const imageStore = createImageStore();
const app = createConfiguredApp({ imageDir: imageStore.dir });
const port = Number(process.env.PORT ?? 4000);
const host = process.env.SERVER_HOST ?? process.env.HOST ?? '0.0.0.0';

app.listen(port, host, () => {
  console.log(`media.content server (shared v${SHARED_VERSION}) listening on ${host}:${port}`);
});
