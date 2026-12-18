const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const AdmZip = require('adm-zip');
const {
  PET_PACKAGE_FORMAT_VERSION,
  PREVIOUS_PET_PACKAGE_FORMAT_VERSION,
  isDirectoryPetFormat,
  normalizeDirectoryPetManifest
} = require('./pet-state-profile');

const MAX_ARCHIVE_BYTES = 10 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 256;
const MAX_UNCOMPRESSED_BYTES = 10 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 128 * 1024;
const MAX_ATLAS_BYTES = 2 * 1024 * 1024;
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function normalizeEntryName(value) {
  const entryName = String(value || '');
  if (!entryName || entryName.includes('\0') || entryName.includes('\\') ||
      entryName.startsWith('/') || /^[a-z]:/i.test(entryName)) {
    throw new Error('宠物包包含无效文件路径');
  }
  const normalized = path.posix.normalize(entryName.replace(/^\.\//, ''));
  if (!normalized || normalized === '.' || normalized === '..' ||
      normalized.startsWith('../')) throw new Error('宠物包包含越界文件路径');
  return normalized;
}

function entrySize(entry) {
  const size = Number(entry?.header?.size);
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('.pethop 文件大小信息无效');
  return size;
}

function resolveArchiveReference(base, value) {
  const reference = String(value || '');
  if (!reference || reference.includes('\0') || reference.includes('\\') ||
      reference.startsWith('/') || /^[a-z]:/i.test(reference)) {
    throw new Error('宠物包包含无效文件路径');
  }
  const archiveName = path.posix.normalize(path.posix.join(base, reference));
  if (!archiveName || archiveName === '.' || archiveName === '..' || archiveName.startsWith('../')) {
    throw new Error('宠物包包含越界文件路径');
  }
  return archiveName;
}

function validateImageFile(name, data) {
  if (!IMAGE_EXTENSIONS.has(path.posix.extname(name).toLowerCase())) {
    throw new Error(`宠物帧仅支持 PNG、JPEG 或 WebP：${name}`);
  }
  if (!Buffer.isBuffer(data) || data.length < 1 || data.length > MAX_ATLAS_BYTES) {
    throw new Error(`宠物帧不能超过 2 MiB：${name}`);
  }
}

function visitDirectoryFrames(manifest, visitor) {
  if (Number(manifest.formatVersion) === PREVIOUS_PET_PACKAGE_FORMAT_VERSION) {
    for (const state of Object.values(manifest.states || {})) {
      state.animation.frames = (state.animation.frames || []).map(visitor);
    }
    return manifest;
  }
  const actions = manifest.actions || {};
  for (const action of Object.values(actions)) {
    for (const animation of Object.values(action?.directions || {})) {
      animation.frames = (animation.frames || []).map(visitor);
    }
  }
  return manifest;
}

function normalizeDirectoryManifest(manifest) {
  const installed = JSON.parse(JSON.stringify(manifest));
  normalizeDirectoryPetManifest(installed);
  visitDirectoryFrames(installed, (frame) => ({
    ...frame,
    image: `./${normalizeEntryName(frame.image)}`
  }));
  return installed;
}

function packageFromFiles(manifest, sourceFiles) {
  const id = String(manifest?.id || '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    throw new Error('宠物 ID 必须使用小写 kebab-case');
  }
  const formatVersion = Number(manifest.formatVersion);
  if (![3, PREVIOUS_PET_PACKAGE_FORMAT_VERSION, PET_PACKAGE_FORMAT_VERSION]
    .includes(formatVersion)) throw new Error('宠物包 formatVersion 必须为 3、4 或 5');
  const files = new Map();
  let installedManifest;
  if (formatVersion === 3) {
    installedManifest = JSON.parse(JSON.stringify(manifest));
    const sourceName = normalizeEntryName(String(manifest?.sprite?.image || ''));
    const data = sourceFiles.get(sourceName);
    if (!data) throw new Error(`宠物包缺少素材：${sourceName}`);
    validateImageFile(sourceName, data);
    const imageName = `spritesheet${path.posix.extname(sourceName).toLowerCase()}`;
    installedManifest.sprite.image = `./${imageName}`;
    files.set(imageName, data);
  } else {
    installedManifest = normalizeDirectoryManifest(manifest);
    const references = new Set();
    visitDirectoryFrames(installedManifest, (frame) => {
      references.add(normalizeEntryName(frame.image));
      return frame;
    });
    for (const resourceName of [...references].sort((a, b) => a.localeCompare(b, 'en'))) {
      const data = sourceFiles.get(resourceName);
      if (!data) throw new Error(`宠物包缺少帧：${resourceName}`);
      validateImageFile(resourceName, data);
      files.set(resourceName, data);
    }
  }
  const manifestFilename = `${id}.pet.json`;
  const manifestData = Buffer.from(`${JSON.stringify(installedManifest, null, 2)}\n`, 'utf8');
  if (manifestData.length > MAX_MANIFEST_BYTES) throw new Error('宠物 manifest 不能超过 128 KB');
  const hasher = crypto.createHash('sha256').update(manifestData);
  for (const [name, data] of files) hasher.update(name).update(data);
  return {
    id,
    files,
    manifestData,
    manifestFilename,
    packageHash: hasher.digest('hex')
  };
}

function readPetArchive(archivePath) {
  if (path.extname(archivePath).toLowerCase() !== '.pethop') {
    throw new Error('宠物包必须使用 .pethop 扩展名');
  }
  const stat = fs.statSync(archivePath);
  if (!stat.isFile() || stat.size > MAX_ARCHIVE_BYTES) {
    throw new Error('宠物包不能超过 10 MiB');
  }
  let entries;
  try {
    entries = new AdmZip(archivePath).getEntries();
  } catch {
    throw new Error('无法读取 .pethop 宠物包；文件必须使用 ZIP 容器');
  }
  if (entries.length < 1 || entries.length > MAX_ARCHIVE_ENTRIES) {
    throw new Error('宠物包文件数量无效');
  }
  const archiveFiles = new Map();
  let total = 0;
  for (const entry of entries) {
    const name = normalizeEntryName(entry.entryName);
    if (entry.isDirectory) continue;
    total += entrySize(entry);
    if (total > MAX_UNCOMPRESSED_BYTES) throw new Error('宠物包解压后不能超过 10 MiB');
    if (archiveFiles.has(name)) throw new Error(`宠物包包含重复文件：${name}`);
    archiveFiles.set(name, entry.getData());
  }
  const manifests = [...archiveFiles.keys()].filter((name) => name.toLowerCase().endsWith('.pet.json'));
  if (manifests.length !== 1) throw new Error('宠物包必须且只能包含一个 .pet.json');
  const manifestName = manifests[0];
  const manifestData = archiveFiles.get(manifestName);
  if (manifestData.length > MAX_MANIFEST_BYTES) throw new Error('宠物 manifest 不能超过 128 KB');
  let manifest;
  try {
    manifest = JSON.parse(manifestData.toString('utf8'));
  } catch {
    throw new Error('宠物包中的 manifest 不是有效 JSON');
  }
  const base = path.posix.dirname(manifestName);
  const resolvedManifest = JSON.parse(JSON.stringify(manifest));
  const sourceFiles = new Map();
  if (isDirectoryPetFormat(manifest.formatVersion)) {
    visitDirectoryFrames(resolvedManifest, (frame) => {
      const archiveName = resolveArchiveReference(base, frame?.image);
      const data = archiveFiles.get(archiveName);
      if (data) sourceFiles.set(archiveName, data);
      return { ...frame, image: archiveName };
    });
  } else {
    const archiveName = resolveArchiveReference(base, resolvedManifest?.sprite?.image);
    const data = archiveFiles.get(archiveName);
    if (data) sourceFiles.set(archiveName, data);
    resolvedManifest.sprite.image = archiveName;
  }
  return packageFromFiles(resolvedManifest, sourceFiles);
}

function readPetManifest(manifestPath) {
  if (path.extname(manifestPath).toLowerCase() !== '.json') {
    throw new Error('请选择 pethop formatVersion 3、4 或 5 的 .pet.json 文件');
  }
  const stat = fs.statSync(manifestPath);
  if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) {
    throw new Error('宠物 manifest 不能超过 128 KB');
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    throw new Error('宠物 manifest 不是有效 JSON');
  }
  const base = path.dirname(manifestPath);
  const sourceFiles = new Map();
  const references = [];
  if (isDirectoryPetFormat(manifest.formatVersion)) {
    visitDirectoryFrames(JSON.parse(JSON.stringify(manifest)), (frame) => {
      references.push(frame?.image);
      return frame;
    });
  } else {
    references.push(manifest?.sprite?.image);
  }
  for (const reference of references) {
    const normalized = normalizeEntryName(reference);
    const resolved = path.resolve(base, ...normalized.split('/'));
    const relative = path.relative(base, resolved);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error(`宠物资源路径越界：${reference}`);
    }
    sourceFiles.set(normalized, fs.readFileSync(resolved));
  }
  return packageFromFiles(manifest, sourceFiles);
}

function installPetPackage(petPackage, installRoot, validateManifest) {
  if (typeof validateManifest !== 'function') throw new TypeError('validateManifest must be a function');
  fs.mkdirSync(installRoot, { recursive: true });
  const installDirectory = path.join(
    installRoot,
    `${petPackage.id}-${petPackage.packageHash.slice(0, 12)}`
  );
  const installedManifestPath = path.join(installDirectory, petPackage.manifestFilename);
  if (fs.existsSync(installDirectory)) {
    return { manifestPath: installedManifestPath, profile: validateManifest(installedManifestPath) };
  }
  const stagingDirectory = path.join(installRoot, `.import-${crypto.randomUUID()}`);
  fs.mkdirSync(stagingDirectory);
  try {
    fs.writeFileSync(path.join(stagingDirectory, petPackage.manifestFilename), petPackage.manifestData, { flag: 'wx' });
    for (const [resourceName, data] of petPackage.files) {
      const destination = path.join(stagingDirectory, ...resourceName.split('/'));
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, data, { flag: 'wx' });
    }
    const profile = validateManifest(path.join(stagingDirectory, petPackage.manifestFilename));
    fs.renameSync(stagingDirectory, installDirectory);
    return { manifestPath: installedManifestPath, profile };
  } catch (error) {
    fs.rmSync(stagingDirectory, { recursive: true, force: true });
    throw error;
  }
}

function installPetArchive(archivePath, installRoot, validateManifest) {
  return installPetPackage(readPetArchive(archivePath), installRoot, validateManifest);
}

function bundlePetPackage(petPackage) {
  const zip = new AdmZip();
  const fixedTime = new Date('2000-01-01T00:00:00.000Z');
  zip.addFile(petPackage.manifestFilename, petPackage.manifestData);
  for (const [resourceName, data] of petPackage.files) zip.addFile(resourceName, data);
  for (const entry of zip.getEntries()) entry.header.time = fixedTime;
  return zip.toBuffer();
}

module.exports = {
  MAX_ARCHIVE_BYTES,
  MAX_ARCHIVE_ENTRIES,
  MAX_UNCOMPRESSED_BYTES,
  MAX_ATLAS_BYTES,
  bundlePetPackage,
  installPetArchive,
  installPetPackage,
  readPetArchive,
  readPetManifest
};
