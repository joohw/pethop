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
  const previousEntries = readEntries(libraryPath);
  const pets = previousEntries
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
  const installedManifest = path.resolve(installed.manifestPath);
  for (const entry of previousEntries) {
    if (entry?.id !== installed.id || typeof entry.manifestPath !== 'string' ||
        path.resolve(entry.manifestPath) === installedManifest ||
        !pathIsInside(installRoot, entry.manifestPath)) continue;
    const previousDirectory = path.dirname(entry.manifestPath);
    if (pathIsInside(installRoot, previousDirectory)) {
      try {
        fs.rmSync(previousDirectory, { recursive: true, force: true });
      } catch (error) {
        console.error(`PET_LIBRARY_OLD_PACKAGE_CLEANUP_FAILED ${installed.id} ${error.message}`);
      }
    }
  }
}

function removeInstalledPet(libraryPath, installRoot, id) {
  if (typeof id !== 'string' || !id.trim()) {
    throw new Error('要删除的宠物标识无效');
  }
  const entries = readEntries(libraryPath);
  const entry = entries.slice().reverse().find((candidate) =>
    candidate?.id === id &&
    typeof candidate.manifestPath === 'string' &&
    pathIsInside(installRoot, candidate.manifestPath)
  );
  if (!entry) return false;

  const installDirectory = path.dirname(entry.manifestPath);
  if (!pathIsInside(installRoot, installDirectory)) {
    throw new Error('拒绝删除本地宠物目录之外的文件');
  }
  const pets = entries.filter((candidate) => candidate?.id !== id);
  fs.mkdirSync(path.dirname(libraryPath), { recursive: true });
  fs.writeFileSync(
    libraryPath,
    JSON.stringify({ version: LIBRARY_VERSION, pets }, null, 2),
    'utf8'
  );
  fs.rmSync(installDirectory, { recursive: true, force: true });
  return true;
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
  registerInstalledPet,
  removeInstalledPet
};
