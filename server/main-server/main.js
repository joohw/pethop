const crypto = require('node:crypto');
const {
  DEFAULT_PORT,
  DEFAULT_NODE_POLL_INTERVAL_MS,
  DEFAULT_ROOM_SERVER_URLS,
  DEFAULT_SESSION_TTL_MS,
  createPetnetControlServer
} = require('./control-server');
const { createR2AssetStoreFromEnvironment } = require('./r2-asset-store');

function integerEnvironment(name, fallback, maximum) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > maximum) {
    throw new Error(`${name} must be an integer between 0 and ${maximum}`);
  }
  return parsed;
}

function roomServerUrls() {
  const value = process.env.PETHOP_ROOM_SERVER_URLS;
  if (!value) return DEFAULT_ROOM_SERVER_URLS;
  const urls = value.split(',').map((item) => item.trim()).filter(Boolean);
  if (urls.length === 0) throw new Error('PETHOP_ROOM_SERVER_URLS must not be empty');
  return urls;
}

async function main() {
  const host = process.env.PETHOP_SERVER_HOST || '0.0.0.0';
  const port = integerEnvironment('PETHOP_SERVER_PORT', DEFAULT_PORT, 65535);
  const sessionTtlMs = integerEnvironment(
    'PETHOP_SESSION_TTL_MS',
    DEFAULT_SESSION_TTL_MS,
    30 * 24 * 60 * 60 * 1000
  );
  const nodePollIntervalMs = integerEnvironment(
    'PETHOP_NODE_POLL_INTERVAL_MS',
    DEFAULT_NODE_POLL_INTERVAL_MS,
    60_000
  );
  const controlServer = createPetnetControlServer({
    host,
    port,
    sessionTtlMs,
    nodePollIntervalMs,
    roomServerUrls: roomServerUrls(),
    assetStore: createR2AssetStoreFromEnvironment(),
    secret: process.env.PETHOP_CONTROL_SECRET || crypto.randomBytes(32)
  });
  const address = await controlServer.listen();
  process.stdout.write(`${JSON.stringify({
    event: 'pethop-control-server-listening',
    host: address.address,
    port: address.port,
    roomServerUrls: controlServer.directory.roomServerUrls,
    assetStorageConfigured: controlServer.assetStorageConfigured,
    sessionTtlMs,
    nodePollIntervalMs
  })}\n`);

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await controlServer.close();
  };
  process.once('SIGINT', () => shutdown().finally(() => process.exit(0)));
  process.once('SIGTERM', () => shutdown().finally(() => process.exit(0)));
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error.message}\n`);
  process.exitCode = 1;
});
