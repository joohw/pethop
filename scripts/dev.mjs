import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { watch } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { electronDevEnvironment, isElectronCodeFilename } from './dev-watch.mjs';

const require = createRequire(import.meta.url);
const cwd = fileURLToPath(new URL('..', import.meta.url));
const petnetControlUrl = String(
  process.env.PETHOP_DEV_PETNET_CONTROL_URL || 'https://api.pet-hop.online'
).replace(/\/+$/, '');
const viteCli = path.join(cwd, 'node_modules', 'vite', 'bin', 'vite.js');
let vite;
let electron;
let electronRestartTimer;
let restartingElectron = false;
const sourceWatchers = [];
let shuttingDown = false;

function stopChild(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true
    });
    return;
  }
  try {
    child.kill('SIGTERM');
  } catch {
    // Already stopped.
  }
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearTimeout(electronRestartTimer);
  for (const watcher of sourceWatchers) watcher.close();
  stopChild(electron);
  stopChild(vite);
  setTimeout(() => process.exit(code), 250);
}

function launchElectron() {
  if (shuttingDown) return;
  const child = spawn(require('electron'), [cwd], {
    cwd,
    stdio: 'inherit',
    env: {
      ...electronDevEnvironment(process.env),
      PETHOP_PETNET_CONTROL_SERVER_URL: petnetControlUrl
    }
  });
  electron = child;
  child.on('exit', (code) => {
    if (electron === child) electron = undefined;
    if (shuttingDown) return;
    if (restartingElectron) {
      restartingElectron = false;
      setTimeout(launchElectron, 100);
      return;
    }
    shutdown(code || 0);
  });
}

function scheduleElectronRestart(changedPath) {
  if (shuttingDown) return;
  clearTimeout(electronRestartTimer);
  electronRestartTimer = setTimeout(() => {
    if (shuttingDown) return;
    console.log(`[dev] Restarting Electron after ${changedPath} changed`);
    if (electron?.pid) {
      restartingElectron = true;
      stopChild(electron);
      return;
    }
    launchElectron();
  }, 250);
}

function watchElectronSources() {
  const targets = [
    {
      directory: path.join(cwd, 'src'),
      recursive: false,
      accepts: isElectronCodeFilename
    },
    {
      directory: path.join(cwd, 'src', 'engine'),
      recursive: false,
      accepts: isElectronCodeFilename
    }
  ];
  for (const target of targets) {
    const watcher = watch(
      target.directory,
      { recursive: target.recursive },
      (_eventType, filename) => {
        const normalized = String(filename || '').replaceAll('\\', '/');
        if (normalized && target.accepts(normalized)) {
          scheduleElectronRestart(normalized);
        }
      }
    );
    watcher.on('error', (error) => {
      console.error(`[dev] File watcher failed: ${error.message}`);
      shutdown(1);
    });
    sourceWatchers.push(watcher);
  }
}

function runUiBuild() {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [viteCli, 'build', '--config', 'ui/vite.config.mjs', '--mode', 'development'],
      {
        cwd,
        stdio: 'inherit',
        env: electronDevEnvironment(process.env)
      }
    );
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`HUD panel build failed with exit code ${code}`));
    });
    child.on('error', reject);
  });
}

function watchUiOutput() {
  const uiDist = path.join(cwd, 'ui-dist');
  const watcher = watch(uiDist, { recursive: false }, (_eventType, filename) => {
    const normalized = String(filename || '').replaceAll('\\', '/');
    if (normalized === 'hud-panels.js') {
      scheduleElectronRestart(`ui-dist/${normalized}`);
    }
  });
  watcher.on('error', (error) => {
    console.error(`[dev] UI output watcher failed: ${error.message}`);
    shutdown(1);
  });
  sourceWatchers.push(watcher);
}

function startUiWatcher() {
  vite = spawn(
    process.execPath,
    [viteCli, 'build', '--config', 'ui/vite.config.mjs', '--mode', 'development', '--watch'],
    {
      cwd,
      stdio: 'inherit',
      env: electronDevEnvironment(process.env)
    }
  );
  vite.on('exit', (code) => {
    if (!shuttingDown) shutdown(code || 1);
  });
}

async function waitForUrl(url, timeoutMs = 60000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Control server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

try {
  await runUiBuild();
  await waitForUrl(`${petnetControlUrl}/healthz`);
  console.log(`[dev] Petnet control server ready at ${petnetControlUrl}`);
  watchElectronSources();
  launchElectron();
  startUiWatcher();
  setTimeout(() => {
    if (!shuttingDown) watchUiOutput();
  }, 4000);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  shutdown(1);
}
