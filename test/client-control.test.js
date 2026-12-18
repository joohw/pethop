const assert = require('node:assert/strict');
const test = require('node:test');

const { ClientControlCenter } = require('../src/client-control');
const {
  CLIENT_TOOLS,
  DEFAULT_CLIENT_TOOL_ID,
  actionForToolId,
  isClientToolId,
  publicToolDescriptor,
  toolById
} = require('../src/client-tools');

test('the shared client tool catalog owns desktop tool ids, actions, and labels', () => {
  assert.deepEqual(CLIENT_TOOLS.map((tool) => tool.id), [
    'move', 'slingshot', 'punch', 'heart'
  ]);
  assert.equal(DEFAULT_CLIENT_TOOL_ID, 'move');
  assert.deepEqual(CLIENT_TOOLS.map((tool) => tool.action), [
    'grab', 'slingshot', 'punch', 'heart'
  ]);
  assert.equal(toolById('move').label, '移动');
  assert.equal(toolById('slingshot').label, '弹弓');
  assert.equal(actionForToolId('slingshot'), 'slingshot');
  assert.equal(isClientToolId('missing'), false);
  assert.deepEqual(publicToolDescriptor(toolById('punch')), {
    id: 'punch',
    label: '捶打',
    icon: 'punch',
    instruction: '点击宠物锤一下'
  });
});

test('client control routes capabilities and publishes cloned snapshots', async () => {
  let state = { tools: { activeId: 'move' }, count: 0 };
  const center = new ClientControlCenter({ getSnapshot: () => state });
  center.register('tools.activate', async ({ toolId }) => {
    state = { ...state, tools: { activeId: toolId }, count: state.count + 1 };
    return { activeId: toolId };
  });
  center.register('tools.read', () => ({ activeId: state.tools.activeId }));

  const seen = [];
  const unsubscribe = center.subscribe((snapshot) => seen.push(snapshot));
  const result = await center.invoke('tools.activate', { toolId: 'slingshot' });

  assert.deepEqual(result, { ok: true, value: { activeId: 'slingshot' } });
  assert.equal(center.snapshot().tools.activeId, 'slingshot');
  assert.equal(center.snapshot().revision, 1);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].tools.activeId, 'slingshot');
  assert.notStrictEqual(seen[0].tools, state.tools);

  await center.invoke('tools.read');
  assert.equal(center.snapshot().revision, 2);
  assert.equal(seen.length, 2);

  unsubscribe();
  await center.invoke('tools.read');
  assert.equal(seen.length, 2);
  assert.equal(center.snapshot().revision, 3);
});

test('client control returns errors without publishing or throwing', async () => {
  const center = new ClientControlCenter({
    getSnapshot: () => ({ version: '1.2.3' })
  });
  center.register('failing.command', () => {
    throw new Error('能力执行失败');
  });
  let published = 0;
  center.subscribe(() => { published += 1; });

  assert.deepEqual(await center.invoke('missing.command'), {
    ok: false,
    error: '不支持的客户端能力：missing.command'
  });
  assert.deepEqual(await center.invoke('bad method'), {
    ok: false,
    error: '客户端命令无效'
  });
  assert.deepEqual(await center.invoke('failing.command', []), {
    ok: false,
    error: '客户端命令参数无效'
  });
  assert.deepEqual(await center.invoke('failing.command'), {
    ok: false,
    error: '能力执行失败'
  });
  assert.equal(published, 0);
  assert.equal(center.snapshot().revision, 0);
  assert.equal(center.snapshot().version, '1.2.3');
});

test('subscriber failures do not break client publication', async () => {
  const center = new ClientControlCenter({ getSnapshot: () => ({ ok: true }) });
  center.register('noop', () => null);
  const received = [];
  const originalError = console.error;
  console.error = () => {};
  try {
    center.subscribe(() => { throw new Error('bad view'); });
    center.subscribe((snapshot) => received.push(snapshot));
    assert.deepEqual(await center.invoke('noop'), { ok: true, value: null });
  } finally {
    console.error = originalError;
  }
  assert.equal(received.length, 1);
});

test('client control publishes topic events to isolated subscribers', () => {
  const center = new ClientControlCenter({ getSnapshot: () => ({ version: '1.0.0' }) });
  const received = [];
  const remove = center.onEvent((event) => received.push(event));
  const originalError = console.error;
  console.error = () => {};
  let payload;
  try {
    center.onEvent(() => { throw new Error('bad event view'); });
    payload = { panel: 'pets' };
    center.publishEvent('hud.open-panel', payload);
    payload.panel = 'settings';
  } finally {
    console.error = originalError;
  }
  assert.deepEqual(received, [{ topic: 'hud.open-panel', payload: { panel: 'pets' } }]);
  assert.notStrictEqual(received[0].payload, payload);
  assert.throws(() => center.publishEvent('bad topic', {}), /topic is invalid/);
  remove();
  center.publishEvent('hud.open-panel', { panel: 'lan' });
  assert.equal(received.length, 1);
});
