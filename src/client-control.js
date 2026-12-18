'use strict';

function cloneSnapshot(value) {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

class ClientControlCenter {
  constructor({ getSnapshot = () => ({}), revision = 0 } = {}) {
    if (typeof getSnapshot !== 'function') {
      throw new TypeError('ClientControlCenter requires a snapshot provider');
    }
    this.getSnapshot = getSnapshot;
    this.revision = Number.isInteger(revision) && revision >= 0 ? revision : 0;
    this.handlers = new Map();
    this.listeners = new Set();
    this.eventListeners = new Set();
  }

  register(method, handler) {
    if (typeof method !== 'string' || !method || method.length > 64 ||
        typeof handler !== 'function') {
      throw new TypeError('Client capability requires a method name and handler');
    }
    this.handlers.set(method, handler);
    return this;
  }

  has(method) {
    return this.handlers.has(method);
  }

  async invoke(method, payload = {}) {
    if (typeof method !== 'string' || !/^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)*$/.test(method) ||
        method.length > 64) {
      return { ok: false, error: '客户端命令无效' };
    }
    const handler = this.handlers.get(method);
    if (!handler) return { ok: false, error: `不支持的客户端能力：${method}` };
    const params = payload === undefined || payload === null ? {} : payload;
    if (typeof params !== 'object' || Array.isArray(params)) {
      return { ok: false, error: '客户端命令参数无效' };
    }
    try {
      const value = await handler(params);
      this.publish();
      return { ok: true, value };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }

  snapshot() {
    const value = this.getSnapshot();
    const body = value && typeof value === 'object' ? cloneSnapshot(value) : {};
    return { ...body, revision: this.revision };
  }

  publish() {
    this.revision += 1;
    const snapshot = this.snapshot();
    for (const listener of [...this.listeners]) {
      try {
        listener(snapshot);
      } catch (error) {
        console.error(`CLIENT_SUBSCRIBER_FAILED ${error.message}`);
      }
    }
    return snapshot;
  }

  subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('Client subscriber must be a function');
    }
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onEvent(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('Client event subscriber must be a function');
    }
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  publishEvent(topic, payload = null) {
    if (typeof topic !== 'string' || !topic ||
        !/^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9-]*)*$/.test(topic) ||
        topic.length > 64) {
      throw new TypeError('Client event topic is invalid');
    }
    const event = { topic, payload: cloneSnapshot(payload) };
    for (const listener of [...this.eventListeners]) {
      try {
        listener(event);
      } catch (error) {
        console.error(`CLIENT_EVENT_SUBSCRIBER_FAILED ${error.message}`);
      }
    }
    return event;
  }
}

module.exports = { ClientControlCenter };
