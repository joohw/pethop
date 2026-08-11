const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const AdmZip = require('adm-zip');
const {
  MAX_ATLAS_BYTES,
  bundlePetPackage,
  installPetArchive,
  installPetManifest,
  readPetArchive,
  readPetManifest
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

function directoryManifest() {
  const state = (name) => ({
    animation: {
      frames: [{
        image: `./states/${name}/000.webp`,
        collider: name === 'idle'
          ? {
              type: 'polygon',
              points: [
                { x: -0.3, y: -0.4 },
                { x: 0.3, y: -0.4 },
                { x: 0.35, y: 0.4 },
                { x: -0.35, y: 0.4 }
              ]
            }
          : {
              type: 'ellipse',
              radiusX: 0.36,
              radiusY: 0.42,
              offsetX: 0,
              offsetY: 0.04
            }
      }],
      fps: name === 'idle' ? 4 : 10,
      playback: 'loop'
    },
    transitions: '*'
  });
  return {
    formatVersion: 4,
    id: 'directory-pet',
    name: 'Directory Pet',
    states: {
      idle: state('idle'),
      'move-right': state('move-right')
    }
  };
}

function v5Manifest() {
  const animation = (name, fps = 8, playback = 'loop') => ({
    frames: [{ image: `./actions/${name}/000.webp` }],
    collisionTrack: [{ time: 0, shape: 'body' }],
    fps,
    playback
  });
  return {
    formatVersion: 5,
    id: 'direction-pet',
    name: 'Direction Pet',
    collisionShapes: {
      body: { type: 'ellipse', radiusX: 0.36, radiusY: 0.42, offsetX: 0.08, offsetY: 0.04 }
    },
    actions: {
      idle: { directions: { right: animation('idle', 4) } },
      walk: { directions: { right: animation('walk-right') } },
      run: { directions: { right: animation('run-right', 12) } },
      jump: { directions: { right: animation('jump', 10, 'once-hold') } }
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

test('v4 JSON import copies every referenced frame and creates a bundle', (t) => {
  const root = tempDirectory(t);
  const source = path.join(root, 'source');
  const states = path.join(source, 'states');
  fs.mkdirSync(path.join(states, 'idle'), { recursive: true });
  fs.mkdirSync(path.join(states, 'move-right'), { recursive: true });
  const sourceManifest = path.join(source, 'directory-pet.pet.json');
  fs.writeFileSync(sourceManifest, JSON.stringify(directoryManifest()));
  fs.writeFileSync(path.join(states, 'idle', '000.webp'), Buffer.from('idle-frame'));
  fs.writeFileSync(path.join(states, 'move-right', '000.webp'), Buffer.from('move-frame'));

  const petPackage = readPetManifest(sourceManifest);
  assert.deepEqual([...petPackage.files.keys()], [
    'states/idle/000.webp',
    'states/move-right/000.webp'
  ]);
  const packagedManifest = JSON.parse(petPackage.manifestData.toString('utf8'));
  assert.equal(packagedManifest.states.idle.animation.frames[0].collider.type, 'polygon');
  const bundle = bundlePetPackage(petPackage);
  assert.ok(bundle.length > 0);
  const installed = installPetManifest(
    sourceManifest,
    path.join(root, 'installed'),
    (installedManifest) => JSON.parse(fs.readFileSync(installedManifest, 'utf8'))
  );
  assert.equal(installed.profile.formatVersion, 4);
  assert.ok(fs.existsSync(path.join(path.dirname(installed.manifestPath), 'states', 'idle', '000.webp')));
});

test('v5 JSON import bundles only explicit frames while directions derive at runtime', (t) => {
  const root = tempDirectory(t);
  const source = path.join(root, 'source');
  fs.mkdirSync(source, { recursive: true });
  const sourceManifest = path.join(source, 'direction-pet.pet.json');
  fs.writeFileSync(sourceManifest, JSON.stringify(v5Manifest()));
  for (const name of ['idle', 'walk-right', 'run-right', 'jump']) {
    const target = path.join(source, 'actions', name, '000.webp');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.from(`${name}-frame`));
  }

  const petPackage = readPetManifest(sourceManifest);
  assert.deepEqual([...petPackage.files.keys()], [
    'actions/idle/000.webp',
    'actions/jump/000.webp',
    'actions/run-right/000.webp',
    'actions/walk-right/000.webp'
  ]);
  assert.equal(petPackage.files.has('actions/walk-left/000.webp'), false);
  assert.ok(bundlePetPackage(petPackage).length > 0);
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
    /不能超过 2 MiB/
  );
});

test('ZIP import accepts an atlas above the previous 900 KB limit', (t) => {
  const root = tempDirectory(t);
  const archivePath = path.join(root, 'pet.zip');
  const zip = new AdmZip();
  zip.addFile('test-pet.pet.json', Buffer.from(JSON.stringify(manifest())));
  zip.addFile('spritesheet.webp', Buffer.alloc(1200000));
  zip.writeZip(archivePath);

  assert.equal(readPetArchive(archivePath).files.get('spritesheet.webp').length, 1200000);
});
