const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const AdmZip = require('adm-zip');

const MAX_ARCHIVE_BYTES = 10 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 64;
const MAX_UNCOMPRESSED_BYTES = 10 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 128 * 1024;
const MAX_ATLAS_BYTES = 2 * 1024 * 1024;
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function normalizeEntryName(value) {
  const entryName = String(value || '');
  if (!entryName || entryName.includes('\0') || entryName.includes('\\') ||
      entryName.startsWith('/') || /^[a-z]:/i.test(entryName)) {
    throw new Error('ZIP 包含无效文件路径');
  }
  const normalized = path.posix.normalize(entryName.replace(/^\.\//, ''));
  if (!normalized || normalized === '.' || normalized === '..' ||
      normalized.startsWith('../')) {
    throw new Error('ZIP 包含越界文件路径');
  }
  return normalized;
}

function entrySize(entry) {
  const size = Number(entry?.header?.size);
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new Error('ZIP 文件大小信息无效');
  }
  return size;
}

function createPetPackage(manifest, imageData, imageExtension) {
  const id = String(manifest?.id || '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    throw new Error('宠物 ID 必须使用小写 kebab-case');
  }
  if (!IMAGE_EXTENSIONS.has(imageExtension)) {
    throw new Error('宠物素材仅支持 PNG、JPEG 或 WebP');
  }
  if (imageData.length > MAX_ATLAS_BYTES) {
    throw new Error('宠物 atlas 不能超过 2 MiB');
  }

  const installedManifest = JSON.parse(JSON.stringify(manifest));
  const imageFilename = `spritesheet${imageExtension}`;
  installedManifest.sprite.image = `./${imageFilename}`;
  const manifestData = Buffer.from(`${JSON.stringify(installedManifest, null, 2)}\n`, 'utf8');
  const packageHash = crypto.createHash('sha256')
    .update(manifestData)
    .update(imageData)
    .digest('hex');
  return {
    id,
    imageData,
    imageFilename,
    manifestData,
    manifestFilename: `${id}.pet.json`,
    packageHash
  };
}

function readPetArchive(archivePath) {
  const archiveStat = fs.statSync(archivePath);
  if (!archiveStat.isFile() || archiveStat.size > MAX_ARCHIVE_BYTES) {
    throw new Error('宠物 ZIP 不能超过 10 MiB');
  }

  let entries;
  try {
    entries = new AdmZip(archivePath).getEntries();
  } catch {
    throw new Error('无法读取宠物 ZIP');
  }
  if (entries.length < 1 || entries.length > MAX_ARCHIVE_ENTRIES) {
    throw new Error('宠物 ZIP 文件数量无效');
  }

  const files = new Map();
  let uncompressedBytes = 0;
  for (const entry of entries) {
    const name = normalizeEntryName(entry.entryName);
    if (entry.isDirectory) continue;
    const size = entrySize(entry);
    uncompressedBytes += size;
    if (uncompressedBytes > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('宠物 ZIP 解压后不能超过 10 MiB');
    }
    if (files.has(name)) throw new Error(`宠物 ZIP 包含重复文件：${name}`);
    files.set(name, entry);
  }

  const manifests = [...files.entries()].filter(([name]) =>
    name.toLowerCase().endsWith('.pet.json')
  );
  if (manifests.length !== 1) {
    throw new Error('宠物 ZIP 必须且只能包含一个 .pet.json');
  }
  const [manifestEntryName, manifestEntry] = manifests[0];
  if (entrySize(manifestEntry) > MAX_MANIFEST_BYTES) {
    throw new Error('宠物 manifest 不能超过 128 KB');
  }

  let manifest;
  try {
    manifest = JSON.parse(manifestEntry.getData().toString('utf8'));
  } catch {
    throw new Error('宠物 ZIP 中的 manifest 不是有效 JSON');
  }
  const imageReference = String(manifest?.sprite?.image || '');
  if (!imageReference || imageReference.includes('\\') ||
      imageReference.startsWith('/') || /^[a-z]:/i.test(imageReference)) {
    throw new Error('宠物 ZIP 中的 sprite.image 路径无效');
  }

  const manifestDirectory = path.posix.dirname(manifestEntryName);
  const imageEntryName = normalizeEntryName(
    path.posix.join(manifestDirectory, imageReference)
  );
  const imageEntry = files.get(imageEntryName);
  if (!imageEntry) throw new Error(`宠物 ZIP 缺少素材：${imageReference}`);
  const imageExtension = path.posix.extname(imageEntryName).toLowerCase();
  if (!IMAGE_EXTENSIONS.has(imageExtension)) {
    throw new Error('宠物素材仅支持 PNG、JPEG 或 WebP');
  }
  if (entrySize(imageEntry) > MAX_ATLAS_BYTES) {
    throw new Error('宠物 atlas 不能超过 2 MiB');
  }
  const imageData = imageEntry.getData();
  if (imageData.length > MAX_ATLAS_BYTES) {
    throw new Error('宠物 atlas 不能超过 2 MiB');
  }

  return createPetPackage(manifest, imageData, imageExtension);
}

function readPetManifest(manifestPath) {
  if (path.extname(manifestPath).toLowerCase() !== '.json') {
    throw new Error('请选择 pethop formatVersion 3 的 .pet.json 文件');
  }
  const manifestStat = fs.statSync(manifestPath);
  if (!manifestStat.isFile() || manifestStat.size > MAX_MANIFEST_BYTES) {
    throw new Error('宠物 manifest 不能超过 128 KB');
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    throw new Error('宠物 manifest 不是有效 JSON');
  }
  const imageReference = String(manifest?.sprite?.image || '').trim();
  if (!imageReference) throw new Error('宠物包缺少 sprite.image');
  const imagePath = path.resolve(path.dirname(manifestPath), imageReference);
  const imageExtension = path.extname(imagePath).toLowerCase();
  if (!IMAGE_EXTENSIONS.has(imageExtension)) {
    throw new Error('宠物素材仅支持 PNG、JPEG 或 WebP');
  }
  const imageData = fs.readFileSync(imagePath);
  return createPetPackage(manifest, imageData, imageExtension);
}

function installPetPackage(petPackage, installRoot, validateManifest) {
  if (typeof validateManifest !== 'function') {
    throw new TypeError('validateManifest must be a function');
  }
  fs.mkdirSync(installRoot, { recursive: true });

  const directoryName = `${petPackage.id}-${petPackage.packageHash.slice(0, 12)}`;
  const installDirectory = path.join(installRoot, directoryName);
  const installedManifestPath = path.join(installDirectory, petPackage.manifestFilename);
  if (fs.existsSync(installDirectory)) {
    return {
      manifestPath: installedManifestPath,
      profile: validateManifest(installedManifestPath)
    };
  }

  const stagingDirectory = path.join(installRoot, `.import-${crypto.randomUUID()}`);
  fs.mkdirSync(stagingDirectory);
  try {
    const stagedManifestPath = path.join(stagingDirectory, petPackage.manifestFilename);
    fs.writeFileSync(stagedManifestPath, petPackage.manifestData, { flag: 'wx' });
    fs.writeFileSync(
      path.join(stagingDirectory, petPackage.imageFilename),
      petPackage.imageData,
      { flag: 'wx' }
    );
    const profile = validateManifest(stagedManifestPath);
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

function installPetManifest(manifestPath, installRoot, validateManifest) {
  return installPetPackage(readPetManifest(manifestPath), installRoot, validateManifest);
}

module.exports = {
  MAX_ARCHIVE_BYTES,
  MAX_ARCHIVE_ENTRIES,
  MAX_UNCOMPRESSED_BYTES,
  MAX_ATLAS_BYTES,
  installPetArchive,
  installPetManifest,
  readPetArchive,
  readPetManifest
};
