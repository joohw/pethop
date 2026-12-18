const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { URL } = require('node:url');

const DEFAULT_DOWNLOAD_ROOT = 'https://assets.pet-hop.online/desktop';
const DEFAULT_LATEST_URL = `${DEFAULT_DOWNLOAD_ROOT}/latest.txt`;

function normalizeVersion(value) {
  return String(value || '').trim().replace(/^v/i, '');
}

function normalizeTag(value) {
  const version = normalizeVersion(value);
  return version ? `v${version}` : '';
}

function compareVersions(left, right) {
  const a = normalizeVersion(left).split('.').map((part) => Number.parseInt(part, 10) || 0);
  const b = normalizeVersion(right).split('.').map((part) => Number.parseInt(part, 10) || 0);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if ((a[index] || 0) > (b[index] || 0)) return 1;
    if ((a[index] || 0) < (b[index] || 0)) return -1;
  }
  return 0;
}

function isNewerVersion(latest, current) {
  return Boolean(normalizeVersion(latest) && normalizeVersion(current)) && compareVersions(latest, current) > 0;
}

function downloadRoot() {
  return String(process.env.PETHOP_DESKTOP_DOWNLOAD_ROOT || DEFAULT_DOWNLOAD_ROOT).trim().replace(/\/+$/, '');
}

function latestUrl() {
  return String(process.env.PETHOP_DESKTOP_LATEST_URL || `${downloadRoot()}/latest.txt`).trim();
}

function installerFileName(platform = process.platform, versionTag = '') {
  const version = normalizeVersion(versionTag);
  if (!version) throw new Error('Desktop version is required.');
  if (platform === 'win32') return `pethop-${version}-setup.exe`;
  if (platform === 'darwin') return `pethop-${version}-universal.dmg`;
  throw new Error(`Desktop updates are not supported on ${platform}.`);
}

function installerDownloadUrl(versionTag, platform = process.platform) {
  const tag = normalizeTag(versionTag);
  if (!tag) throw new Error('Desktop version tag is required.');
  return `${downloadRoot()}/${tag}/${installerFileName(platform, tag)}`;
}

function installerChecksumUrl(versionTag, platform = process.platform) {
  return `${installerDownloadUrl(versionTag, platform)}.sha256`;
}

function requestUrl(url, timeoutMs, onResponse) {
  const source = new URL(url);
  const transport = source.protocol === 'http:' ? http : https;
  const request = transport.get(source, { headers: { 'User-Agent': 'pethop-desktop-updater', 'Cache-Control': 'no-cache' } }, onResponse);
  request.setTimeout(timeoutMs, () => request.destroy(new Error(`Timed out fetching ${url}`)));
  return request;
}

function fetchText(url, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const request = requestUrl(url, timeoutMs, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume();
        fetchText(new URL(response.headers.location, url).toString(), timeoutMs).then(resolve, reject);
        return;
      }
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`HTTP ${response.statusCode || 0} fetching ${url}`));
        return;
      }
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      response.on('error', reject);
    });
    request.on('error', reject);
  });
}

function parseChecksumDigest(text) {
  const token = String(text || '').trim().split(/\s+/)[0] || '';
  return /^[0-9a-f]{64}$/i.test(token) ? token.toLowerCase() : '';
}

function sha256OfFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function downloadFile(url, outPath, onProgress = () => {}, timeoutMs = 30 * 60_000) {
  return new Promise((resolve, reject) => {
    const request = requestUrl(url, timeoutMs, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume();
        downloadFile(new URL(response.headers.location, url).toString(), outPath, onProgress, timeoutMs).then(resolve, reject);
        return;
      }
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`HTTP ${response.statusCode || 0} downloading ${url}`));
        return;
      }
      const total = Number.parseInt(String(response.headers['content-length'] || ''), 10) || 0;
      let received = 0;
      const file = fs.createWriteStream(outPath);
      onProgress({ phase: 'downloading', receivedBytes: 0, totalBytes: total, percent: 0 });
      response.on('data', (chunk) => {
        received += chunk.length;
        onProgress({
          phase: 'downloading',
          receivedBytes: received,
          totalBytes: total,
          percent: total ? Math.round((received / total) * 100) : 0
        });
      });
      response.on('error', reject);
      file.on('error', (error) => fsp.rm(outPath, { force: true }).finally(() => reject(error)));
      file.on('finish', () => file.close(() => resolve(outPath)));
      response.pipe(file);
    });
    request.on('error', reject);
  });
}

async function fetchLatestDesktopVersion() {
  const tag = normalizeTag(await fetchText(latestUrl()));
  if (!tag) throw new Error('Desktop latest version response was empty.');
  return tag;
}

async function checkDesktopUpdate(currentVersion, platform = process.platform) {
  if (!normalizeVersion(currentVersion)) return { ok: false, error: 'Current desktop version is unavailable.' };
  try {
    installerFileName(platform, '0.0.0');
  } catch (error) {
    return { ok: false, error: error.message };
  }
  const latestTag = await fetchLatestDesktopVersion();
  const upToDate = !isNewerVersion(latestTag, currentVersion);
  return {
    ok: true,
    currentVersion: normalizeVersion(currentVersion),
    latestTag,
    latestVersion: normalizeVersion(latestTag),
    upToDate,
    installerName: upToDate ? '' : installerFileName(platform, latestTag),
    downloadUrl: upToDate ? '' : installerDownloadUrl(latestTag, platform),
  };
}

async function downloadVerifiedInstaller(versionTag, platform = process.platform, onProgress = () => {}) {
  const name = installerFileName(platform, versionTag);
  const output = path.join(os.tmpdir(), `pethop-${normalizeVersion(versionTag)}-${Date.now()}-${name}`);
  let latestProgress = { receivedBytes: 0, totalBytes: 0, percent: 0 };
  const reportProgress = (progress) => {
    latestProgress = { ...latestProgress, ...progress };
    onProgress(latestProgress);
  };
  await downloadFile(installerDownloadUrl(versionTag, platform), output, reportProgress);
  reportProgress({ phase: 'verifying', percent: 100 });
  const expected = parseChecksumDigest(await fetchText(installerChecksumUrl(versionTag, platform)));
  if (!expected) {
    await fsp.rm(output, { force: true });
    throw new Error('Published installer checksum is missing or invalid; refusing to install.');
  }
  const actual = (await sha256OfFile(output)).toLowerCase();
  if (actual !== expected) {
    await fsp.rm(output, { force: true });
    throw new Error('Installer checksum mismatch; refusing to install.');
  }
  reportProgress({ phase: 'ready', percent: 100 });
  return output;
}

function resolveMacAppPath(execPath = process.execPath) {
  const contents = path.dirname(path.dirname(path.dirname(execPath)));
  return contents.endsWith('.app') ? contents : '';
}

function windowsInstallerArguments() {
  return ['/S', '--updated', '--force-run'];
}

function macUpdateScript() {
  return `#!/bin/sh
set -u
DMG="$1"; TARGET="$2"; PARENT="$3"
while kill -0 "$PARENT" 2>/dev/null; do sleep 0.2; done
MOUNT="$(mktemp -d /tmp/pethop-update.XXXXXX)"
cleanup() { hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || true; rmdir "$MOUNT" >/dev/null 2>&1 || true; }
trap cleanup EXIT
if ! hdiutil attach "$DMG" -nobrowse -quiet -mountpoint "$MOUNT"; then open "$DMG"; exit 1; fi
SOURCE="$(find "$MOUNT" -maxdepth 1 -type d -name '*.app' | head -n 1)"
if [ -z "$SOURCE" ] || [ -z "$TARGET" ]; then open "$DMG"; exit 1; fi
STAGING="$(dirname "$TARGET")/.$(basename "$TARGET").updating.$$"
rm -rf "$STAGING"
if ! ditto "$SOURCE" "$STAGING"; then open "$DMG"; exit 1; fi
rm -rf "$TARGET" && mv "$STAGING" "$TARGET" && open "$TARGET" || open "$DMG"
`;
}

async function launchInstaller(installerPath, platform = process.platform, execPath = process.execPath) {
  if (platform === 'win32') {
    spawn(installerPath, windowsInstallerArguments(), { detached: true, stdio: 'ignore' }).unref();
    return { mode: 'nsis' };
  }
  if (platform === 'darwin') {
    const scriptPath = path.join(os.tmpdir(), `pethop-update-${Date.now()}.sh`);
    await fsp.writeFile(scriptPath, macUpdateScript(), { mode: 0o700 });
    spawn('/bin/sh', [scriptPath, installerPath, resolveMacAppPath(execPath), String(process.pid)], { detached: true, stdio: 'ignore' }).unref();
    return { mode: 'dmg' };
  }
  throw new Error(`Desktop updates are not supported on ${platform}.`);
}

async function downloadAndLaunchDesktopUpdate(versionTag, options = {}) {
  const platform = options.platform || process.platform;
  const onProgress = options.onProgress || (() => {});
  let latestProgress = { receivedBytes: 0, totalBytes: 0, percent: 0 };
  const reportProgress = (progress) => {
    latestProgress = { ...latestProgress, ...progress };
    onProgress(latestProgress);
  };
  const installerPath = await downloadVerifiedInstaller(versionTag, platform, reportProgress);
  reportProgress({ phase: 'launching', percent: 100 });
  return { installerPath, ...(await launchInstaller(installerPath, platform, options.execPath || process.execPath)) };
}

module.exports = {
  normalizeVersion,
  normalizeTag,
  compareVersions,
  isNewerVersion,
  installerFileName,
  installerDownloadUrl,
  installerChecksumUrl,
  parseChecksumDigest,
  windowsInstallerArguments,
  fetchLatestDesktopVersion,
  checkDesktopUpdate,
  downloadVerifiedInstaller,
  downloadAndLaunchDesktopUpdate,
};
