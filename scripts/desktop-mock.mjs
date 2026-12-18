import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const cwd = fileURLToPath(new URL('..', import.meta.url));
const mockIdArgument = process.argv.find((value) => value.startsWith('--id='));
const connectArgument = process.argv.find((value) => value.startsWith('--connect='));
const mockId = String(mockIdArgument?.slice('--id='.length) || 'default');
const connectUrl = String(
  connectArgument?.slice('--connect='.length) || 'ws://127.0.0.1:17654'
);
const electronPath = require('electron');
let stopping = false;

const child = spawn(electronPath, [
  cwd,
  '--desktop-mock',
  `--mock-id=${mockId}`,
  `--mock-connect=${connectUrl}`
], {
  cwd,
  stdio: 'inherit',
  windowsHide: true,
  env: process.env
});

function stop() {
  if (stopping) return;
  stopping = true;
  if (process.platform === 'win32' && child.pid) {
    spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true
    });
  } else {
    child.kill('SIGTERM');
  }
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => process.exit(code || 0));
child.on('error', (error) => {
  console.error(`DESKTOP_MOCK_START_FAILED ${error.message}`);
  process.exit(1);
});
