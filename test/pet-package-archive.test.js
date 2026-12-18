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

test('.pethop import installs only the manifest and referenced atlas into local storage', (t) => {
  const root = tempDirectory(t);
  const archivePath = path.join(root, 'pet.pethop');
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

test('.pethop import uses the ZIP container and installs normally', (t) => {
  const root = tempDirectory(t);
  const archivePath = path.join(root, 'test-pet.pethop');
  const zip = new AdmZip();
  zip.addFile('test-pet.pet.json', Buffer.from(JSON.stringify(manifest())));
  zip.addFile('spritesheet.webp', Buffer.from('fake-webp'));
  zip.writeZip(archivePath);

  const petPackage = readPetArchive(archivePath);
  assert.equal(petPackage.id, 'test-pet');
  assert.equal(petPackage.files.get('spritesheet.webp').toString(), 'fake-webp');
});

test('archive reader rejects the legacy .zip extension', (t) => {
  const root = tempDirectory(t);
  const archivePath = path.join(root, 'pet.zip');
  fs.writeFileSync(archivePath, Buffer.from('zip'));
  assert.throws(() => readPetArchive(archivePath), /必须使用 \.pethop/);
});

test('v4 manifest source collects every referenced frame for .pethop bundling', (t) => {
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
});

test('v5 manifest source bundles only explicit frames while directions derive at runtime', (t) => {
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

test('.pethop import rejects multiple manifests', (t) => {
  const root = tempDirectory(t);
  const archivePath = path.join(root, 'pet.pethop');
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

test('.pethop import rejects an atlas path outside the archive root', (t) => {
  const root = tempDirectory(t);
  const archivePath = path.join(root, 'pet.pethop');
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

test('.pethop import rejects an atlas larger than the runtime limit', (t) => {
  const root = tempDirectory(t);
  const archivePath = path.join(root, 'pet.pethop');
  const zip = new AdmZip();
  zip.addFile('test-pet.pet.json', Buffer.from(JSON.stringify(manifest())));
  zip.addFile('spritesheet.webp', Buffer.alloc(MAX_ATLAS_BYTES + 1));
  zip.writeZip(archivePath);

  assert.throws(
    () => readPetArchive(archivePath),
    /不能超过 2 MiB/
  );
});

test('.pethop import accepts an atlas above the previous 900 KB limit', (t) => {
  const root = tempDirectory(t);
  const archivePath = path.join(root, 'pet.pethop');
  const zip = new AdmZip();
  zip.addFile('test-pet.pet.json', Buffer.from(JSON.stringify(manifest())));
  zip.addFile('spritesheet.webp', Buffer.alloc(1200000));
  zip.writeZip(archivePath);

  assert.equal(readPetArchive(archivePath).files.get('spritesheet.webp').length, 1200000);
});

test('pet imports deduplicate renamed and bundled files but accept updated content', t => {
  const root = tempDirectory(t);
  const { createPetService } = require('../src/pet-service');
  const commands = new Map();
  const events = [];
  const service = createPetService({
    userData: root,
    getOverlay: () => null,
    onAssetChanged() {},
    publishClientState() {},
    publishEvent: name => events.push(name)
  });
  service.register({ register: (name, callback) => commands.set(name, callback) });
  const importFile = file => commands.get('pets.importFile')({ path: file });
  const bundled = readPetManifest(path.resolve(__dirname, '../assets/pets/default/default.pet.json'));
  const file = path.join(root, 'pet.pethop');
  fs.writeFileSync(file, bundlePetPackage(bundled));
  const duplicate = importFile(file);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.pet.removable, false);
  const library = path.join(root, 'pet-library.json');
  assert.equal(fs.existsSync(library), false);

  const writeVersion = name => {
    const zip = new AdmZip();
    zip.addFile('demo.pet.json', Buffer.from(JSON.stringify({ ...manifest(), name })));
    zip.addFile('spritesheet.webp', Buffer.from('RIFF0000WEBP'));
    zip.writeZip(file);
  };
  writeVersion('First');
  assert.equal(importFile(file).duplicate, false);
  const previous = fs.readFileSync(library, 'utf8');
  const copy = path.join(root, 'renamed.pethop');
  fs.copyFileSync(file, copy);
  assert.equal(importFile(copy).duplicate, true);
  assert.equal(fs.readFileSync(library, 'utf8'), previous);
  writeVersion('Second');
  const updated = importFile(file);
  assert.equal(updated.duplicate, false);
  assert.equal(updated.pet.name, 'Second');
  assert.equal(updated.pets.filter(pet => pet.id === 'test-pet').length, 1);
  assert.deepEqual(events, ['pets.changed', 'pets.changed']);
  assert.equal(service.replacePetProfileResult(file).ok, true);
  assert.equal(service.name, 'Second');
  fs.writeFileSync(file, bundlePetPackage(bundled));
  assert.equal(service.replacePetProfileResult(file).ok, true);
  assert.equal(service.name, duplicate.pet.name);
  assert.equal(JSON.parse(fs.readFileSync(library, 'utf8')).pets.length, 1);
});
