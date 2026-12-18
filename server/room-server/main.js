const crypto = require('node:crypto');
const {
  DEFAULT_CONNECTION_TICKET_TTL_MS,
  DEFAULT_EMPTY_ROOM_TTL_MS,
  DEFAULT_PENDING_ROOM_TTL_MS,
  DEFAULT_PORT,
  createEphemeralRoomServer
} = require('./room-server');

function integerEnvironment(name, fallback, maximum) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > maximum) {
    throw new Error(`${name} must be an integer between 0 and ${maximum}`);
  }
  return parsed;
}

async function main() {
  const host = process.env.PETHOP_ROOM_SERVER_HOST || '0.0.0.0';
  const port = integerEnvironment('PETHOP_ROOM_SERVER_PORT', DEFAULT_PORT, 65535);
  const emptyRoomTtlMs = integerEnvironment(
    'PETHOP_EMPTY_ROOM_TTL_MS',
    DEFAULT_EMPTY_ROOM_TTL_MS,
    24 * 60 * 60 * 1000
  );
  const pendingRoomTtlMs = integerEnvironment(
    'PETHOP_PENDING_ROOM_TTL_MS',
    DEFAULT_PENDING_ROOM_TTL_MS,
    24 * 60 * 60 * 1000
  );
  const connectionTicketTtlMs = integerEnvironment(
    'PETHOP_CONNECTION_TICKET_TTL_MS',
    DEFAULT_CONNECTION_TICKET_TTL_MS,
    24 * 60 * 60 * 1000
  );
  const roomServer = createEphemeralRoomServer({
    host,
    port,
    secret: process.env.PETHOP_ROOM_SECRET || crypto.randomBytes(32),
    emptyRoomTtlMs,
    pendingRoomTtlMs,
    connectionTicketTtlMs
  });
  const address = await roomServer.listen();
  process.stdout.write(`${JSON.stringify({
    event: 'pethop-room-server-listening',
    host: address.address,
    port: address.port,
    emptyRoomTtlMs,
    pendingRoomTtlMs,
    connectionTicketTtlMs
  })}\n`);

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await roomServer.close();
  };
  process.once('SIGINT', () => shutdown().finally(() => process.exit(0)));
  process.once('SIGTERM', () => shutdown().finally(() => process.exit(0)));
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error.message}\n`);
  process.exitCode = 1;
});
