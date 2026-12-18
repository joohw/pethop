import { DurableObject } from 'cloudflare:workers';

const MAX_RULES_PER_REQUEST = 8;
const MAX_COUNTER_NAME_LENGTH = 64;
const MAX_WINDOW_MS = 24 * 60 * 60 * 1000;

function positiveInteger(value, name, maximum = Number.MAX_SAFE_INTEGER) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > maximum) {
    throw new TypeError(`invalid-${name}`);
  }
  return number;
}

function normalizeRules(rules, now) {
  if (!Array.isArray(rules) || rules.length < 1 || rules.length > MAX_RULES_PER_REQUEST) {
    throw new TypeError('invalid-rules');
  }
  const names = new Set();
  return rules.map((rule) => {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
      throw new TypeError('invalid-rule');
    }
    const name = String(rule.name || '');
    if (!/^[a-z][a-z0-9.-]*$/.test(name) ||
        name.length > MAX_COUNTER_NAME_LENGTH || names.has(name)) {
      throw new TypeError('invalid-counter-name');
    }
    names.add(name);
    const amount = positiveInteger(rule.amount ?? 1, 'counter-amount');
    const limit = positiveInteger(rule.limit, 'counter-limit');
    const windowMs = positiveInteger(rule.windowMs, 'counter-window', MAX_WINDOW_MS);
    const windowStartedAt = Math.floor(now / windowMs) * windowMs;
    return {
      name,
      amount,
      limit,
      windowStartedAt,
      expiresAt: windowStartedAt + windowMs
    };
  });
}

function parseState(value) {
  if (typeof value !== 'string') return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export class AbuseGuard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.alarmAt = null;
    this.schemaDeleted = false;
    this.ready = Promise.resolve(ctx.blockConcurrencyWhile(async () => {
      this.ensureSchema();
      this.alarmAt = await ctx.storage.getAlarm();
    }));
  }

  ensureSchema() {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS guard_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        counters TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      )
    `);
    this.schemaDeleted = false;
  }

  async consume(rules) {
    await this.ready;
    if (this.schemaDeleted) this.ensureSchema();

    const now = Date.now();
    const normalized = normalizeRules(rules, now);
    const row = this.ctx.storage.sql.exec(
      'SELECT counters FROM guard_state WHERE id = 1'
    ).toArray()[0];
    const counters = parseState(row?.counters);
    const staged = [];

    for (const rule of normalized) {
      const current = counters[rule.name];
      const used = current?.windowStartedAt === rule.windowStartedAt &&
        Number.isSafeInteger(current.used) && current.used >= 0
        ? current.used
        : 0;
      if (used > rule.limit - rule.amount) {
        return {
          allowed: false,
          counter: rule.name,
          retryAfterSeconds: Math.max(1, Math.ceil((rule.expiresAt - now) / 1000)),
          remaining: Math.max(0, rule.limit - used)
        };
      }
      staged.push({ rule, used: used + rule.amount });
    }

    for (const { rule, used } of staged) {
      counters[rule.name] = {
        windowStartedAt: rule.windowStartedAt,
        expiresAt: rule.expiresAt,
        used
      };
    }
    for (const [name, counter] of Object.entries(counters)) {
      if (!counter || !Number.isFinite(counter.expiresAt) || counter.expiresAt <= now) {
        delete counters[name];
      }
    }
    const expiresAt = Math.min(...Object.values(counters).map((counter) => counter.expiresAt));
    this.ctx.storage.sql.exec(
      `INSERT INTO guard_state (id, counters, expires_at)
       VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET counters = excluded.counters, expires_at = excluded.expires_at`,
      JSON.stringify(counters),
      expiresAt
    );
    if (this.alarmAt !== expiresAt) {
      await this.ctx.storage.setAlarm(expiresAt);
      this.alarmAt = expiresAt;
    }

    return {
      allowed: true,
      remaining: Math.min(...staged.map(({ rule, used }) => rule.limit - used))
    };
  }

  async alarm() {
    await this.ready;
    if (this.schemaDeleted) return;
    const now = Date.now();
    const row = this.ctx.storage.sql.exec(
      'SELECT counters FROM guard_state WHERE id = 1'
    ).toArray()[0];
    const counters = parseState(row?.counters);
    for (const [name, counter] of Object.entries(counters)) {
      if (!counter || !Number.isFinite(counter.expiresAt) || counter.expiresAt <= now) {
        delete counters[name];
      }
    }
    const remaining = Object.values(counters);
    if (remaining.length === 0) {
      await this.ctx.storage.deleteAll();
      this.schemaDeleted = true;
      this.alarmAt = null;
      return;
    }
    const expiresAt = Math.min(...remaining.map((counter) => counter.expiresAt));
    this.ctx.storage.sql.exec(
      'UPDATE guard_state SET counters = ?, expires_at = ? WHERE id = 1',
      JSON.stringify(counters),
      expiresAt
    );
    await this.ctx.storage.setAlarm(expiresAt);
    this.alarmAt = expiresAt;
  }
}
