const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const AdmZip = require('adm-zip');
const {
  MAX_ATLAS_BYTES,
  installPetArchive,
  installPetManifest,
  readPetArchive
} = require('../src/pet-package-archive');

function tempDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pethop-pet-archive-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function manifest(image = './spritesheet.webp') {
  return {
    formatVersion: 3,
    id: 'test-pet',
    name: 'Test Pet',
    sprite: {
      image,
      cellWidth: 192,
      cellHeight: 208,
      columns: 8
    },
    animations: {
      idle: { row: 0, frames: [0], fps: 4, playback: 'loop' },
      'move-right': { row: 1, frames: [0], fps: 10, playback: 'loop' }
    }
  };
}

test('ZIP import installs only the manifest and referenced atlas into local storage', (t) => {
  const root = tempDirectory(t);
  const archivePath = path.join(root, 'pet.zip');
  const zip = new AdmZip();
  zip.addFile(
    'package/test-pet.pet.json',
    Buffer.from(JSON.stringify(manifest('../spritesheet.webp')))
  );
  zip.addFile('spritesheet.webp', Buffer.from('fake-webp'));
  zip.addFile('package/ignored.js', Buffer.from('do not install'));
  zip.writeZip(archivePath);

  const installed = installPetArchive(
    archivePath,
    path.join(root, 'installed'),
    (manifestPath) => {
      const value = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      assert.equal(value.sprite.image, './spritesheet.webp');
      assert.ok(fs.existsSync(path.join(path.dirname(manifestPath), value.sprite.image)));
      return { id: value.id };
    }
  );

  assert.deepEqual(installed.profile, { id: 'test-pet' });
  assert.deepEqual(
    fs.readdirSync(path.dirname(installed.manifestPath)).sort(),
    ['spritesheet.webp', 'test-pet.pet.json']
  );
  fs.unlinkSync(archivePath);
  assert.ok(fs.existsSync(installed.manifestPath));
});

test('JSON import copies the manifest and atlas into local storage', (t) => {
  const root = tempDirectory(t);
  const source = path.join(root, 'source');
  fs.mkdirSync(source);
  const sourceManifest = path.join(source, 'test-pet.pet.json');
  fs.writeFileSync(sourceManifest, JSON.stringify(manifest()));
  fs.writeFileSync(path.join(source, 'spritesheet.webp'), Buffer.from('fake-webp'));

  const installed = installPetManifest(
    sourceManifest,
    path.join(root, 'installed'),
    (manifestPath) => JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  );
  fs.rmSync(source, { recursive: true, force: true });

  assert.equal(installed.profile.id, 'test-pet');
  assert.ok(fs.existsSync(installed.manifestPath));
  assert.ok(fs.existsSync(path.join(path.dirname(installed.manifestPath), 'spritesheet.webp')));
});

test('ZIP import rejects multiple manifests', (t) => {
  const root = tempDirectory(t);
  const archivePath = path.join(root, 'pet.zip');
  const zip = new AdmZip();
  zip.addFile('one.pet.json', Buffer.from(JSON.stringify(manifest())));
  zip.addFile('two.pet.json', Buffer.from(JSON.stringify(manifest())));
  zip.addFile('spritesheet.webp', Buffer.from('fake-webp'));
  zip.writeZip(archivePath);

  assert.throws(
    () => readPetArchive(archivePath),
    /必须且只能包含一个/
  );
});

test('ZIP import rejects an atlas path outside the archive root', (t) => {
  const root = tempDirectory(t);
  const archivePath = path.join(root, 'pet.zip');
  const zip = new AdmZip();
  zip.addFile(
    'test-pet.pet.json',
    Buffer.from(JSON.stringify(manifest('../../spritesheet.webp')))
  );
  zip.addFile('spritesheet.webp', Buffer.from('fake-webp'));
  zip.writeZip(archivePath);

  assert.throws(
    () => readPetArchive(archivePath),
    /越界文件路径/
  );
});

test('ZIP import rejects an atlas larger than the runtime limit', (t) => {
  const root = tempDirectory(t);
  const archivePath = path.join(root, 'pet.zip');
  const zip = new AdmZip();
  zip.addFile('test-pet.pet.json', Buffer.from(JSON.stringify(manifest())));
  zip.addFile('spritesheet.webp', Buffer.alloc(MAX_ATLAS_BYTES + 1));
  zip.writeZip(archivePath);

  assert.throws(
    () => readPetArchive(archivePath),
    /atlas 不能超过 2 MiB/
  );
});

test('ZIP import accepts an atlas above the previous 900 KB limit', (t) => {
  const root = tempDirectory(t);
  const archivePath = path.join(root, 'pet.zip');
  const zip = new AdmZip();
  zip.addFile('test-pet.pet.json', Buffer.from(JSON.stringify(manifest())));
  zip.addFile('spritesheet.webp', Buffer.alloc(1200000));
  zip.writeZip(archivePath);

  assert.equal(readPetArchive(archivePath).imageData.length, 1200000);
});
