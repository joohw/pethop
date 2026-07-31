const fs = require('node:fs');
const path = require('node:path');

const LIBRARY_VERSION = 1;

function pathIsInside(rootPath, candidatePath) {
  const relative = path.relative(path.resolve(rootPath), path.resolve(candidatePath));
  return relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative);
}

function readEntries(libraryPath) {
  try {
    const library = JSON.parse(fs.readFileSync(libraryPath, 'utf8'));
    if (library?.version !== LIBRARY_VERSION || !Array.isArray(library.pets)) return [];
    return library.pets;
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error(`PET_LIBRARY_FALLBACK ${error.message}`);
    }
    return [];
  }
}

function registerInstalledPet(libraryPath, installRoot, installed) {
  if (!installed || typeof installed.id !== 'string' ||
      typeof installed.manifestPath !== 'string' ||
      !pathIsInside(installRoot, installed.manifestPath)) {
    throw new Error('本地宠物登记信息无效');
  }
  const pets = readEntries(libraryPath)
    .filter((entry) => entry?.id !== installed.id);
  pets.push({
    id: installed.id,
    manifestPath: path.resolve(installed.manifestPath),
    importedAt: new Date().toISOString()
  });
  fs.mkdirSync(path.dirname(libraryPath), { recursive: true });
  fs.writeFileSync(
    libraryPath,
    JSON.stringify({ version: LIBRARY_VERSION, pets }, null, 2),
    'utf8'
  );
}

function loadInstalledPets(libraryPath, installRoot, validateManifest) {
  if (typeof validateManifest !== 'function') {
    throw new TypeError('validateManifest must be a function');
  }
  const pets = [];
  const seen = new Set();
  for (const entry of readEntries(libraryPath).slice().reverse()) {
    if (!entry || typeof entry.id !== 'string' ||
        typeof entry.manifestPath !== 'string' ||
        seen.has(entry.id) ||
        !pathIsInside(installRoot, entry.manifestPath)) continue;
    try {
      const profile = validateManifest(entry.manifestPath);
      if (profile.id !== entry.id) continue;
      seen.add(entry.id);
      pets.push({
        id: entry.id,
        manifestPath: entry.manifestPath,
        profile
      });
    } catch (error) {
      console.error(`PET_LIBRARY_ENTRY_SKIPPED ${entry.id} ${error.message}`);
    }
  }
  return pets.reverse();
}

module.exports = {
  LIBRARY_VERSION,
  loadInstalledPets,
  pathIsInside,
  registerInstalledPet
};
