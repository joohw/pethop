const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const assetRoot = path.join(__dirname, '..', 'assets', 'pets', 'default');
const manifestPath = path.join(assetRoot, 'default.pet.json');
const exampleManifestPath = path.join(__dirname, '..', 'examples', 'orange-owl.pet.json');
const auroraRoot = path.join(__dirname, '..', 'assets', 'pets', 'aurora-owl');
const auroraManifestPath = path.join(auroraRoot, 'aurora-owl.pet.json');
const fireworkRabbitRoot = path.join(__dirname, '..', 'assets', 'pets', 'firework-rabbit');
const fireworkRabbitManifestPath = path.join(fireworkRabbitRoot, 'firework-rabbit.pet.json');
const newBuiltInPets = [
  { id: 'cloud-sheep', name: '绵绵' },
  { id: 'mecha-shiba', name: '扳手' },
  { id: 'delivery-penguin', name: '闪送' }
];

function readWebpSize(filePath) {
  const webp = fs.readFileSync(filePath);
  assert.equal(webp.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(webp.subarray(8, 12).toString('ascii'), 'WEBP');
  let offset = 12;
  while (offset + 8 <= webp.length) {
    const type = webp.subarray(offset, offset + 4).toString('ascii');
    const length = webp.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (type === 'VP8L') {
      assert.equal(webp[data], 0x2f);
      const bits = webp.readUInt32LE(data + 1);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1
      };
    }
    if (type === 'VP8X') {
      return {
        width: webp.readUIntLE(data + 4, 3) + 1,
        height: webp.readUIntLE(data + 7, 3) + 1
      };
    }
    offset = data + length + (length % 2);
  }
  throw new Error(`${filePath} has no supported WebP image chunk`);
}

test('default pet is a pethop v3 animated atlas', () => {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const exampleManifest = JSON.parse(fs.readFileSync(exampleManifestPath, 'utf8'));
  assert.equal(manifest.formatVersion, 3);
  assert.equal(manifest.id, 'orange-owl');
  assert.equal(manifest.name, '橘团');
  assert.deepEqual(manifest.sprite, {
    image: './spritesheet.webp',
    cellWidth: 192,
    cellHeight: 208,
    columns: 8,
    anchor: { x: 0.5, y: 0.9 }
  });
  assert.ok(manifest.animations.idle.frames.length > 1);
  assert.equal(manifest.animations.idle.row, 0);
  assert.equal(manifest.animations['move-right'].frames.length, 8);
  assert.equal(manifest.animations['move-right'].row, 1);
  assert.deepEqual(manifest.animations['move-left'], {
    source: 'move-right',
    flipX: true
  });
  assert.deepEqual(
    manifest.animations['move-down'].frames,
    [0, 1, 2, 3, 2, 1, 0, 1]
  );
  assert.deepEqual(
    exampleManifest.animations['move-down'].frames,
    manifest.animations['move-down'].frames
  );
  assert.deepEqual(Object.keys(manifest.animations), [
    'idle',
    'move-right',
    'move-left',
    'move-up',
    'move-down',
    'hit',
    'dizzy',
    'sleep',
    'interact'
  ]);
  assert.deepEqual(
    readWebpSize(path.join(assetRoot, manifest.sprite.image)),
    { width: 1536, height: 1872 }
  );
});

test('Capybara is a complete selectable pethop v3 pet', () => {
  const manifest = JSON.parse(fs.readFileSync(auroraManifestPath, 'utf8'));
  assert.equal(manifest.formatVersion, 3);
  assert.equal(manifest.id, 'aurora-owl');
  assert.equal(manifest.name, '卡皮巴拉');
  assert.deepEqual(
    Object.keys(manifest.animations),
    ['idle', 'move-right', 'move-left', 'move-up', 'move-down', 'hit', 'dizzy', 'sleep', 'interact']
  );
  assert.deepEqual(
    readWebpSize(path.join(auroraRoot, manifest.sprite.image)),
    { width: 1536, height: 1872 }
  );
  assert.ok(fs.statSync(path.join(auroraRoot, manifest.sprite.image)).size <= 2 * 1024 * 1024);
});

test('Firework Rabbit is a complete selectable pethop v3 pet', () => {
  const manifest = JSON.parse(fs.readFileSync(fireworkRabbitManifestPath, 'utf8'));
  assert.equal(manifest.formatVersion, 3);
  assert.equal(manifest.id, 'firework-rabbit');
  assert.equal(manifest.name, '烟花兔');
  assert.deepEqual(
    Object.keys(manifest.animations),
    ['idle', 'move-right', 'move-left', 'move-up', 'move-down', 'hit', 'dizzy', 'sleep', 'interact']
  );
  assert.deepEqual(
    readWebpSize(path.join(fireworkRabbitRoot, manifest.sprite.image)),
    { width: 1536, height: 1872 }
  );
  assert.ok(
    fs.statSync(path.join(fireworkRabbitRoot, manifest.sprite.image)).size <= 2 * 1024 * 1024
  );
});

for (const pet of newBuiltInPets) {
  test(`${pet.name} is a complete selectable pethop v3 pet`, () => {
    const petRoot = path.join(__dirname, '..', 'assets', 'pets', pet.id);
    const petManifestPath = path.join(petRoot, `${pet.id}.pet.json`);
    const manifest = JSON.parse(fs.readFileSync(petManifestPath, 'utf8'));
    assert.equal(manifest.formatVersion, 3);
    assert.equal(manifest.id, pet.id);
    assert.equal(manifest.name, pet.name);
    assert.deepEqual(
      Object.keys(manifest.animations),
      ['idle', 'move-right', 'move-left', 'move-up', 'move-down', 'hit', 'dizzy', 'sleep', 'interact']
    );
    assert.deepEqual(
      readWebpSize(path.join(petRoot, manifest.sprite.image)),
      { width: 1536, height: 1872 }
    );
    assert.ok(fs.statSync(path.join(petRoot, manifest.sprite.image)).size <= 2 * 1024 * 1024);
  });
}
