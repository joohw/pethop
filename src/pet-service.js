'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { normalizePetProfile } = require('./pet-profile-loader');
const {
  PET_PACKAGE_FORMAT_VERSION,
  directionalActionAnimationName,
  isDirectoryPetFormat
} = require('./pet-state-profile');
const { installPetPackage, readPetArchive, readPetManifest } = require('./pet-package-archive');
const {
  loadInstalledPets,
  registerInstalledPet,
  removeInstalledPet
} = require('./pet-library');
const { discoverBuiltInPets } = require('./built-in-pets');

function createPetService({
  userData, dialog, getOverlay, onAssetChanged, publishClientState, publishEvent
}) {
  const DEFAULT_BUILT_IN_PET_ID = 'orange-owl';
  const BUILT_IN_PETS = discoverBuiltInPets(
    path.join(__dirname, '..', 'assets', 'pets'),
    {
      defaultPetId: DEFAULT_BUILT_IN_PET_ID,
      onWarning: (message) => console.error(`BUILT_IN_PET_SKIPPED ${message}`)
    }
  );
  let petProfileSelection = { kind: 'built-in', id: DEFAULT_BUILT_IN_PET_ID };
  let petProfile = loadPetProfile();

  function defaultPetProfile() {
    return builtInPetProfile(DEFAULT_BUILT_IN_PET_ID);
  }

  function builtInPetProfile(id) {
    const definition = BUILT_IN_PETS.find((pet) => pet.id === id);
    if (!definition) throw new Error(`内置宠物不存在：${id}`);
    return normalizePetProfile(
      JSON.parse(fs.readFileSync(definition.manifestPath, 'utf8')),
      definition.manifestPath
    );
  }

  function petPreferencePath() {
    return path.join(userData, 'pet-preference.json');
  }

  function installedPetDirectory() {
    return path.join(userData, 'pets');
  }

  function petLibraryPath() {
    return path.join(userData, 'pet-library.json');
  }

  function installedPetProfiles() {
    return loadInstalledPets(
      petLibraryPath(),
      installedPetDirectory(),
      loadPetProfileFromPath
    );
  }

  function petManagementEntry(profile, kind, selected, removable = false) {
    const directoryFormat = isDirectoryPetFormat(profile.formatVersion);
    const previewAnimationName = Number(profile.formatVersion) === PET_PACKAGE_FORMAT_VERSION
      ? directionalActionAnimationName(profile.pet.defaultAnimation, 'right')
      : profile.pet.defaultAnimation;
    const previewAnimation = profile.pet.animations[previewAnimationName];
    const animationPreviews = Object.entries(profile.pet.animations).map(([name, definition]) => {
      if (directoryFormat) {
        return {
          name,
          row: 0,
          frames: definition.frames.slice(),
          fps: definition.fps,
          playback: definition.playback,
          flipX: Boolean(definition.flipX),
          dataUrl: definition.frameDataUrls[0],
          frameDataUrls: definition.frameDataUrls.slice(),
          collisionShapes: profile.pet.collisionShapes || {},
          collisionTrack: Array.isArray(definition.collisionTrack)
            ? definition.collisionTrack.map((keyframe) => ({ ...keyframe }))
            : []
        };
      }
      let resolved = definition;
      let flipX = false;
      const visited = new Set([name]);
      while (resolved.source) {
        flipX = flipX !== Boolean(resolved.flipX);
        if (visited.has(resolved.source)) {
          resolved = previewAnimation;
          flipX = false;
          break;
        }
        visited.add(resolved.source);
        resolved = profile.pet.animations[resolved.source];
      }
      return {
        name,
        row: resolved.row,
        frames: resolved.frames.slice(),
        fps: resolved.fps,
        playback: resolved.playback,
        flipX
      };
    });
    const defaultPreview = animationPreviews.find(({ name }) =>
      name === previewAnimationName
    );
    return {
      key: `${kind}:${profile.id}`,
      id: profile.id,
      name: profile.name,
      kind,
      selected,
      removable,
      formatVersion: profile.formatVersion,
      defaultAnimation: profile.pet.defaultAnimation,
      animations: Object.keys(profile.pet.animations),
      hash: profile.pet.hash,
      previewDataUrl: directoryFormat
        ? defaultPreview.frameDataUrls[0]
        : profile.pet.dataUrl,
      previewAnimation: defaultPreview,
      animationPreviews,
      sprite: {
        cellWidth: profile.pet.sprite.cellWidth,
        cellHeight: profile.pet.sprite.cellHeight,
        columns: directoryFormat ? 1 : profile.pet.sprite.columns,
        rows: directoryFormat ? 1 : 9
      }
    };
  }

  function petManagementEntries() {
    const entries = BUILT_IN_PETS.map((pet) => {
      const profile = builtInPetProfile(pet.id);
      return petManagementEntry(
        profile,
        'built-in',
        petProfileSelection.kind === 'built-in' && petProfileSelection.id === pet.id
      );
    });
    for (const installed of installedPetProfiles()) {
      entries.push(petManagementEntry(
        installed.profile,
        'installed',
        petProfileSelection.kind === 'installed' && petProfileSelection.id === installed.id,
        true
      ));
    }
    if (petProfileSelection.kind === 'external' && petProfile) {
      entries.push(petManagementEntry(petProfile, 'external', true));
    }
    // Older libraries may already contain a copy of a bundled pet.
    const unique = new Map();
    for (const entry of entries) {
      const key = entry.id + ':' + entry.hash;
      if (!unique.has(key) || entry.selected) unique.set(key, entry);
    }
    return [...unique.values()];
  }

  function sendPetProfile() {
    const overlay = getOverlay();
    if (overlay && !overlay.isDestroyed()) overlay.webContents.send('pet-profile', petProfile);
  }

  function sendPetLibraryChanged() {
    publishEvent('pets.changed', petManagementEntries());
  }

  function loadPetProfile() {
    try {
      const saved = JSON.parse(fs.readFileSync(petPreferencePath(), 'utf8'));
      if (typeof saved.builtInId === 'string') {
        const profile = builtInPetProfile(saved.builtInId);
        petProfileSelection = { kind: 'built-in', id: saved.builtInId };
        return profile;
      }
      if (typeof saved.installedPetId === 'string') {
        const installed = installedPetProfiles().find((pet) => pet.id === saved.installedPetId);
        if (!installed) throw new Error(`已导入宠物不存在：${saved.installedPetId}`);
        petProfileSelection = {
          kind: 'installed',
          id: installed.id,
          path: installed.manifestPath
        };
        return installed.profile;
      }
      if (typeof saved.path === 'string') {
        const profile = loadPetProfileFromPath(saved.path);
        petProfileSelection = { kind: 'external', path: saved.path };
        return profile;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') console.error(`PET_PROFILE_FALLBACK ${error.message}`);
    }
    petProfileSelection = { kind: 'built-in', id: DEFAULT_BUILT_IN_PET_ID };
    return defaultPetProfile();
  }

  function loadPetProfileFromPath(filePath) {
    if (path.extname(filePath).toLowerCase() !== '.json') {
      throw new Error('请选择 pethop formatVersion 3、4 或 5 的 .pet.json 文件');
    }
    const manifest = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return normalizePetProfile(manifest, filePath);
  }

  function importPetProfileFromPath(filePath) {
    if (!filePath.toLowerCase().endsWith('.pethop')) {
      throw new Error('请选择 .pethop 宠物包');
    }
    const archive = readPetArchive(filePath);
    // Compare the normalized manifest and referenced files, not the ZIP name or timestamps.
    const bundled = BUILT_IN_PETS.find(pet => pet.id === archive.id);
    if (bundled && readPetManifest(bundled.manifestPath).packageHash === archive.packageHash) {
      return { profile: builtInPetProfile(archive.id), kind: 'built-in', duplicate: true };
    }
    const existing = installedPetProfiles().find(pet => pet.id === archive.id);
    if (existing && readPetManifest(existing.manifestPath).packageHash === archive.packageHash) {
      return { profile: existing.profile, kind: 'installed', duplicate: true };
    }
    const imported = installPetPackage(archive, installedPetDirectory(), loadPetProfileFromPath);
    registerInstalledPet(
      petLibraryPath(),
      installedPetDirectory(),
      { id: imported.profile.id, manifestPath: imported.manifestPath }
    );
    return { ...imported, kind: 'installed', duplicate: false };
  }

  function importPetProfileResult(filePath) {
    try {
      if (typeof filePath !== 'string' || !filePath || filePath.length > 4096 ||
          !path.isAbsolute(filePath)) {
        throw new Error('宠物包路径无效');
      }
      const lowerPath = filePath.toLowerCase();
      if (!lowerPath.endsWith('.pethop')) {
        throw new Error('请选择 .pethop 宠物包');
      }
      const imported = importPetProfileFromPath(filePath);
      const pets = petManagementEntries();
      if (!imported.duplicate) {
        publishClientState();
        publishEvent('pets.changed', pets);
      }
      return {
        ok: true,
        pets,
        duplicate: imported.duplicate,
        pet: pets.find(pet => pet.id === imported.profile.id && pet.kind === imported.kind)
          ?? pets.find(pet => pet.id === imported.profile.id)
      };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  function replacePetProfileResult(filePath) {
    try {
      if (typeof filePath !== 'string' || !filePath || filePath.length > 4096 ||
          !path.isAbsolute(filePath) || !filePath.toLowerCase().endsWith('.pethop')) {
        throw new Error('请选择 .pethop 宠物包');
      }
      const imported = importPetProfileFromPath(filePath);
      activateManagedPet(imported.kind, imported.profile.id);
      return { ok: true, id: imported.profile.id, name: imported.profile.name };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  function profileNetworkAsset(profile = petProfile) {
    const wireProfile = profile.pet.wireProfile || {
      formatVersion: profile.formatVersion,
      id: profile.id,
      name: profile.name,
      sprite: profile.pet.sprite,
      animations: profile.pet.animations,
      states: profile.pet.states,
      defaultAnimation: profile.pet.defaultAnimation
    };
    return {
      hash: profile.pet.hash,
      mimeType: profile.pet.mimeType,
      dataUrl: profile.pet.dataUrl,
      profile: wireProfile
    };
  }

  function activatePetProfile(profile, preference, selection) {
    petProfile = profile;
    petProfileSelection = selection;
    fs.mkdirSync(path.dirname(petPreferencePath()), { recursive: true });
    fs.writeFileSync(petPreferencePath(), JSON.stringify(preference, null, 2), 'utf8');
    onAssetChanged(profileNetworkAsset(profile));
    sendPetProfile();
    publishClientState();
    sendPetLibraryChanged();
  }

  function activateManagedPet(kind, id) {
    if (kind === 'built-in') {
      activatePetProfile(
        builtInPetProfile(id),
        { builtInId: id },
        { kind: 'built-in', id }
      );
      return;
    }
    if (kind === 'installed') {
      const installed = installedPetProfiles().find((pet) => pet.id === id);
      if (!installed) throw new Error(`已导入宠物不存在：${id}`);
      activatePetProfile(
        installed.profile,
        { installedPetId: installed.id },
        { kind: 'installed', id: installed.id, path: installed.manifestPath }
      );
      return;
    }
    throw new Error('该宠物来源不能被手动启用');
  }

  function switchBuiltInPet(id) {
    try {
      activateManagedPet('built-in', id);
    } catch (error) {
      dialog.showErrorBox('无法切换宠物', error.message);
    }
  }

  function switchInstalledPet(id) {
    try {
      activateManagedPet('installed', id);
    } catch (error) {
      dialog.showErrorBox('无法切换宠物', error.message);
    }
  }

  function petSwitchMenuItems() {
    const items = BUILT_IN_PETS.map((pet) => ({
      label: pet.name,
      type: 'radio',
      checked: petProfileSelection.kind === 'built-in' && petProfileSelection.id === pet.id,
      click: () => switchBuiltInPet(pet.id)
    }));
    const installed = installedPetProfiles();
    if (installed.length > 0) {
      items.push(
        ...installed.map((pet) => ({
          label: `已导入 · ${pet.profile.name}`,
          type: 'radio',
          checked: petProfileSelection.kind === 'installed' &&
            petProfileSelection.id === pet.id,
          click: () => switchInstalledPet(pet.id)
        }))
      );
    }
    if (petProfileSelection.kind === 'external') {
      items.push(
        {
          label: `外部：${petProfile?.name || path.basename(petProfileSelection.path)}`,
          type: 'radio',
          checked: true,
          enabled: false
        }
      );
    }
    return items;
  }

  function clientPetItems() {
    const items = BUILT_IN_PETS.map((pet) => ({
      key: `built-in:${pet.id}`,
      kind: 'built-in',
      id: pet.id,
      name: pet.name,
      selected: petProfileSelection.kind === 'built-in' && petProfileSelection.id === pet.id
    }));
    let installed = [];
    try {
      installed = installedPetProfiles();
    } catch (error) {
      console.error(`CLIENT_PET_LIST_FAILED ${error.message}`);
    }
    for (const pet of installed) {
      items.push({
        key: `installed:${pet.id}`,
        kind: 'installed',
        id: pet.id,
        name: pet.profile.name,
        selected: petProfileSelection.kind === 'installed' && petProfileSelection.id === pet.id
      });
    }
    if (petProfileSelection.kind === 'external' && petProfile) {
      items.push({
        key: `external:${petProfile.id}`,
        kind: 'external',
        id: petProfile.id,
        name: petProfile.name,
        selected: true
      });
    }
    return items;
  }

  function importManagedPetFromFile(filePath) {
    const result = importPetProfileResult(filePath);
    if (!result.ok) throw new Error(result.error || '宠物包导入失败');
    return { pets: result.pets, pet: result.pet, duplicate: result.duplicate };
  }

  async function importPetFromDialog() {
    const options = {
      title: '导入宠物包',
      properties: ['openFile'],
      filters: [
        { name: 'pethop 宠物包', extensions: ['pethop'] }
      ]
    };
    const overlay = getOverlay();
    const result = overlay && !overlay.isDestroyed()
      ? await dialog.showOpenDialog(overlay, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) {
      return { canceled: true, pets: petManagementEntries() };
    }
    return importManagedPetFromFile(result.filePaths[0]);
  }

  function removeManagedPet(id) {
    if (typeof id !== 'string' || !id || id.length > 100) {
      throw new Error('宠物标识无效');
    }
    const installed = installedPetProfiles().find((pet) => pet.id === id);
    if (!installed) throw new Error(`已安装宠物不存在：${id}`);
    if (petProfileSelection.kind === 'installed' && petProfileSelection.id === id) {
      activateManagedPet('built-in', DEFAULT_BUILT_IN_PET_ID);
    }
    if (!removeInstalledPet(petLibraryPath(), installedPetDirectory(), id)) {
      throw new Error(`无法删除宠物：${id}`);
    }
    publishClientState();
    const pets = petManagementEntries();
    sendPetLibraryChanged();
    return { pets };
  }

  function register(clientControl) {
    clientControl.register('pet.activate', (payload) => {
      const kind = payload.kind;
      const id = payload.id;
      if ((kind !== 'built-in' && kind !== 'installed') ||
          typeof id !== 'string' || !id || id.length > 100) {
        throw new Error('宠物选择无效');
      }
      activateManagedPet(kind, id);
      return { activeKey: `${kind}:${id}`, pets: petManagementEntries() };
    });
    clientControl.register('pet.remove', (payload) => removeManagedPet(payload.id));
    clientControl.register('pets.list', () => petManagementEntries());
    clientControl.register('pets.import', () => importPetFromDialog());
    clientControl.register('pets.importFile', (payload) => {
      if (typeof payload.path !== 'string' || !payload.path ||
          payload.path.length > 4096 || !path.isAbsolute(payload.path)) {
        throw new Error('宠物包路径无效');
      }
      return importManagedPetFromFile(payload.path);
    });
  }

  return {
    register, clientPetItems, petSwitchMenuItems, profileNetworkAsset,
    replacePetProfileResult, sendPetProfile,
    get name() { return petProfile.name; }
  };
}

module.exports = { createPetService };
