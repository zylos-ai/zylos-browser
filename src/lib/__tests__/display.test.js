import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const bin = path.join(root, 'bin');
const fixture = fileURLToPath(new URL('./fixtures/display-command.js', import.meta.url));
const commandSource = fs.readFileSync(fixture);
const env = {
  ...process.env,
  TZ: 'Asia/Singapore',
  HOME: path.join(root, 'home'),
  ZYLOS_DIR: path.join(root, 'zylos space'),
  PM2_HOME: path.join(root, 'pm2'),
  TMPDIR: path.join(root, 'tmp'),
  PATH: bin,
};
Object.assign(process.env, env);
for (const dir of [bin, env.HOME, env.PM2_HOME, env.TMPDIR]) fs.mkdirSync(dir);
fs.symlinkSync(process.execPath, path.join(bin, 'node'));
fs.symlinkSync('/usr/bin/which', path.join(bin, 'which'));
fs.writeFileSync(path.join(bin, 'package.json'), '{"type":"module"}');
for (const command of ['pm2', 'vncpasswd', 'Xtigervnc', 'google-chrome-stable']) {
  fs.writeFileSync(path.join(bin, command), commandSource, { mode: 0o700 });
}

const { DATA_DIR, CONFIG_PATH, loadConfig } = await import('../config.js');
const { ensureDisplay, ensureChrome, startVNC, startDisplay } = await import('../display.js');
const passwordFile = path.join(DATA_DIR, '.vncpasswd');
const statePath = path.join(env.PM2_HOME, 'processes.json');
const callsPath = path.join(env.PM2_HOME, 'calls.jsonl');
const names = ['zylos-vnc', 'zylos-chrome', 'zylos-xvfb'];

beforeEach(() => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.rmSync(passwordFile, { force: true });
  fs.writeFileSync(statePath, '[]');
  fs.writeFileSync(callsPath, '');
  fs.writeFileSync(CONFIG_PATH, '{}');
  loadConfig();
});

function runScript(script, args = [], options = {}) {
  const target = fileURLToPath(new URL(script, import.meta.url));
  return spawnSync(process.execPath, [target, ...args], {
    cwd: root, env, encoding: 'utf8', timeout: 5000, ...options,
  });
}

function calls() {
  return fs.readFileSync(callsPath, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
}

function writePasswordFile() {
  fs.writeFileSync(passwordFile, Buffer.alloc(8, 1), { mode: 0o600 });
}

test('uninstall finds its code without the browser bin directory and deletes all display entries', () => {
  fs.writeFileSync(statePath, JSON.stringify(names.map(name => ({ name }))));
  const result = runScript('../../../hooks/pre-uninstall.js');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(calls(), names.map(name => ['delete', name]));
  assert.equal(fs.readFileSync(statePath, 'utf8'), '[]');
});

test('uninstall reports a failed delete and still attempts the remaining services', () => {
  fs.writeFileSync(statePath, JSON.stringify(names.map(name => ({ name }))));
  const result = runScript('../../../hooks/pre-uninstall.js', [], {
    env: { ...env, FAIL_PM2_DELETE: 'zylos-vnc' },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Failed to stop display services: zylos-vnc/);
  assert.deepEqual(calls(), names.map(name => ['delete', name]));
});

test('upgrade generates a missing VNC password and restarts the display services', () => {
  fs.writeFileSync(statePath, JSON.stringify(names.map(name => ({ name }))));
  const result = runScript('../../../hooks/post-upgrade.js', [], { timeout: 15000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /VNC password generated.*zylos-browser display set-password/);
  assert.equal(fs.statSync(passwordFile).mode & 0o777, 0o600);

  const commands = calls();
  assert.deepEqual(commands.slice(0, 3), names.map(name => ['delete', name]));
  assert.deepEqual(commands.slice(3).map(args => [args[0], args[args.indexOf('--name') + 1]]), [
    ['start', 'zylos-xvfb'],
    ['start', 'zylos-chrome'],
    ['start', 'zylos-vnc'],
  ]);
});

test('upgrade keeps the display stopped and prints recovery steps if password generation fails', () => {
  fs.writeFileSync(statePath, JSON.stringify(names.map(name => ({ name }))));
  const result = runScript('../../../hooks/post-upgrade.js', [], {
    env: { ...env, FAIL_VNCPASSWD: '1' },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Could not generate the VNC password/);
  assert.match(result.stderr, /install tigervnc-tools[\s\S]*zylos-browser display set-password[\s\S]*zylos-browser display start/);
  assert.equal(fs.existsSync(passwordFile), false);
  assert.deepEqual(calls(), names.map(name => ['delete', name]));
});

test('display refuses startup without a usable password file', async () => {
  for (const empty of [false, true]) {
    if (empty) fs.writeFileSync(passwordFile, '');
    await assert.rejects(ensureDisplay(), /requires a readable \.vncpasswd/);
  }
  assert.equal(calls().length, 0);
});

test('TigerVNC uses loopback and VncAuth with the password path as one argument', async () => {
  writePasswordFile();
  await ensureDisplay();
  const [args] = calls();
  assert.equal(args[args.indexOf('-localhost') + 1], 'yes');
  assert.equal(args[args.indexOf('-SecurityTypes') + 1], 'VncAuth');
  assert.equal(args[args.indexOf('-PasswordFile') + 1], passwordFile);
});

test('the noVNC proxy listens on loopback and forwards to loopback', async () => {
  writePasswordFile();
  fs.writeFileSync(statePath, JSON.stringify([{ name: 'zylos-xvfb', pm2_env: { status: 'online' } }]));
  await startVNC({ vncPort: 5901, novncPort: 6081 });
  const [args] = calls();
  assert.deepEqual(args.slice(-2), ['127.0.0.1:6081', '127.0.0.1:5901']);
});

test('invalid display and port settings are rejected before a process starts', async () => {
  await assert.rejects(ensureDisplay({ displayNumber: '99x' }), /displayNumber must be an integer/);
  await assert.rejects(ensureChrome({ cdpPort: 65536 }), /cdpPort must be an integer/);
  await assert.rejects(ensureDisplay({ vncPort: 0 }), /vncPort must be an integer/);
  await assert.rejects(startVNC({ novncPort: 1.5 }), /novncPort must be an integer/);
  assert.equal(calls().length, 0);
});

test('display startup leaves noVNC disabled and protects the existing Chrome profile', async () => {
  writePasswordFile();
  const profile = path.join(DATA_DIR, 'chrome-profile');
  fs.mkdirSync(profile, { recursive: true });
  fs.chmodSync(profile, 0o755);
  fs.writeFileSync(CONFIG_PATH, JSON.stringify({ vnc: { enabled: false } }));
  loadConfig();
  fs.writeFileSync(statePath, JSON.stringify(
    ['zylos-xvfb', 'zylos-chrome'].map(name => ({ name, pm2_env: { status: 'online' } })),
  ));
  const result = await startDisplay();
  assert.equal(result.vnc, null);
  assert.equal(calls().length, 0);
  assert.equal(fs.statSync(profile).mode & 0o777, 0o700);
});

test('password CLI generates or reads credentials and stores the file privately', () => {
  const args = ['display', 'set-password'];
  const generated = runScript('../../cli.js', args);
  assert.equal(generated.status, 0, generated.stderr);
  assert.match(generated.stdout, /^[!-~]{8}\n$/);
  assert.equal(fs.statSync(passwordFile).mode & 0o777, 0o600);

  const supplied = runScript('../../cli.js', [...args, '--stdin'], { input: 'testonly\n' });
  assert.equal(supplied.status, 0, supplied.stderr);
  assert.equal(supplied.stdout, '');
  assert.equal(fs.statSync(passwordFile).mode & 0o777, 0o600);
});

test('a failed password generator leaves the existing file in place', () => {
  writePasswordFile();
  const original = fs.readFileSync(passwordFile);
  const result = runScript('../../cli.js', ['display', 'set-password'], {
    env: { ...env, FAIL_VNCPASSWD: '1' },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /vncpasswd failed/);
  assert.equal(result.stdout, '');
  assert.deepEqual(fs.readFileSync(passwordFile), original);
});
