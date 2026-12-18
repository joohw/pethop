import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

process.env.CONTROL_SECRET ||= 'test-control-secret-with-at-least-32-bytes';
process.env.ROOM_SECRET ||= 'test-room-secret-with-at-least-32-bytes';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          CONTROL_SECRET: 'test-control-secret-with-at-least-32-bytes',
          ROOM_SECRET: 'test-room-secret-with-at-least-32-bytes'
        }
      }
    })
  ],
  test: {
    testTimeout: 10000
  }
});
