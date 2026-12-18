const fs = require('node:fs');
const path = require('node:path');

const PET_MANIFEST_SUFFIX = '.pet.json';
const PET_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function discoverBuiltInPets(
  rootDirectory,
  { defaultPetId = 'orange-owl', onWarning = () => {} } = {}
) {
  const pets = [];
  const ids = new Set();
  const directories = fs.readdirSync(rootDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((left, right) => left.name.localeCompare(right.name, 'en'));

  for (const directory of directories) {
    const petDirectory = path.join(rootDirectory, directory.name);
    const manifests = fs.readdirSync(petDirectory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(PET_MANIFEST_SUFFIX))
      .map((entry) => entry.name)
      .sort((left, right) => left.localeCompare(right, 'en'));
    if (manifests.length === 0) continue;
    if (manifests.length > 1) {
      onWarning(`内置宠物目录只能包含一个 ${PET_MANIFEST_SUFFIX}：${petDirectory}`);
      continue;
    }

    const manifestPath = path.join(petDirectory, manifests[0]);
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const id = String(manifest?.id || '');
      const name = String(manifest?.name || '').trim();
      if (![3, 4, 5].includes(Number(manifest?.formatVersion))) {
        throw new Error('formatVersion 必须为 3、4 或 5');
      }
      if (!PET_ID_PATTERN.test(id)) {
        throw new Error('id 必须使用小写 kebab-case');
      }
      if (!name) throw new Error('缺少 name');
      if (ids.has(id)) throw new Error(`宠物 ID 重复：${id}`);
      ids.add(id);
      pets.push(Object.freeze({ id, name, manifestPath }));
    } catch (error) {
      onWarning(`跳过无效内置宠物 ${manifestPath}：${error.message}`);
    }
  }

  if (!ids.has(defaultPetId)) {
    throw new Error(`缺少默认内置宠物：${defaultPetId}`);
  }
  pets.sort((left, right) => {
    if (left.id === defaultPetId) return -1;
    if (right.id === defaultPetId) return 1;
    return left.id.localeCompare(right.id, 'en');
  });
  return Object.freeze(pets);
}

module.exports = { discoverBuiltInPets };
