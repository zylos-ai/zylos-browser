/**
 * Display Manager — Xtigervnc/noVNC management
 *
 * Manages virtual display infrastructure as shared resources.
 * Uses Xtigervnc (virtual X server + VNC server in one process) with
 * native UTF-8 clipboard via Extended Clipboard Pseudo-Encoding.
 * PM2 names: zylos-xvfb (display+VNC), zylos-vnc (websockify+vncconfig), zylos-chrome.
 */

import { execFile as execFileCb, execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { getConfig, DATA_DIR, ZYLOS_DIR } from './config.js';

const execFile = promisify(execFileCb);

/** Chrome binary candidates in preference order */
const CHROME_CANDIDATES = [
  'google-chrome-stable',
  'google-chrome',
  'chromium-browser',
  'chromium',
];

const vncPasswordFile = path.join(DATA_DIR, '.vncpasswd');

function integerInRange(value, name, min, max) {
  const number = typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return number;
}

function getDisplayNumber(config, options) {
  return integerInRange(options.displayNumber ?? config.display?.number ?? 99, 'displayNumber', 0, 65535);
}

function getVncPort(config, options) {
  return integerInRange(options.vncPort ?? config.vnc?.port ?? 5900, 'vncPort', 1, 65535);
}

function getNoVncPort(config, options) {
  return integerInRange(options.novncPort ?? config.vnc?.novnc_port ?? 6080, 'novncPort', 1, 65535);
}

async function listPM2Processes() {
  const { stdout } = await execFile('pm2', ['jlist'], { timeout: 10000 });
  return JSON.parse(stdout);
}

async function isPM2Running(name) {
  try {
    const list = await listPM2Processes();
    return list.some(p => p.name === name && p.pm2_env?.status === 'online');
  } catch {
    return false;
  }
}

export function checkVncPasswordFile() {
  try {
    const fd = fs.openSync(vncPasswordFile, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || ![8, 16].includes(stat.size)) {
        throw new Error('Invalid TigerVNC password file');
      }
      fs.fchmodSync(fd, 0o600);
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    throw new Error('VNC requires a readable .vncpasswd. Run zylos-browser display set-password.', { cause: err });
  }
}

export function setVncPassword(password = crypto.randomBytes(6).toString('base64')) {
  if (!/^[!-~]{6,8}$/.test(password)) {
    throw new Error('The VNC password must be 6 to 8 printable ASCII characters without spaces.');
  }

  const result = spawnSync('vncpasswd', ['-f'], {
    input: password + '\n',
    timeout: 10000,
  });
  if (result.status !== 0 || ![8, 16].includes(result.stdout?.length)) {
    throw new Error('vncpasswd failed to generate a TigerVNC password file.');
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(DATA_DIR, '.vncpasswd-'));
  try {
    const tempFile = path.join(tempDir, '.vncpasswd');
    fs.writeFileSync(tempFile, result.stdout, { mode: 0o600 });
    fs.chmodSync(tempFile, 0o600);
    fs.renameSync(tempFile, vncPasswordFile);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
  return password;
}

/**
 * Find the noVNC web directory for websockify --web flag.
 * Returns null if not found (websockify will run as pure proxy).
 */
function findNoVNCPath() {
  const candidates = [
    '/usr/share/novnc',
    '/usr/share/noVNC',
    '/usr/local/share/noVNC',
    '/snap/novnc/current',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/**
 * Ensure Xtigervnc display is running
 * Xtigervnc = virtual X server + VNC server in one process.
 * Provides native UTF-8 clipboard via Extended Clipboard Pseudo-Encoding.
 *
 * @param {object} options - Override display settings
 * @returns {{ display: string, started: boolean }}
 */
export async function ensureDisplay(options = {}) {
  const config = getConfig();
  const displayNum = getDisplayNumber(config, options);
  const resolution = options.resolution || config.display?.resolution || '1280x1024x24';
  const vncPort = getVncPort(config, options);
  const display = `:${displayNum}`;

  checkVncPasswordFile();

  const isRunning = await isPM2Running('zylos-xvfb');
  if (isRunning) {
    return { display, started: false };
  }

  // Parse resolution (e.g., "1280x1024x24" → geometry "1280x1024" + depth 24)
  const resParts = resolution.split('x');
  const geometry = `${resParts[0]}x${resParts[1]}`;
  const depth = resParts[2] || '24';

  // Start Xtigervnc via PM2
  try {
    const xtigervncPath = execFileSync('which', ['Xtigervnc'], { encoding: 'utf-8', stdio: 'pipe' }).trim();
    await execFile('pm2', [
      'start', xtigervncPath,
      '--name', 'zylos-xvfb',
      '--interpreter', 'none',
      '--', display, '-geometry', geometry, '-depth', depth,
      '-rfbport', String(vncPort), '-AlwaysShared',
      '-localhost', 'yes', '-SecurityTypes', 'VncAuth', '-PasswordFile', vncPasswordFile,
    ], { timeout: 15000 });
    // Wait for Xtigervnc to be ready
    await new Promise(resolve => setTimeout(resolve, 1000));
    return { display, started: true };
  } catch (err) {
    throw new Error(`Failed to start Xtigervnc: ${err.message}`);
  }
}

/**
 * Find the Chrome/Chromium binary on this system.
 * @returns {string|null} Path to Chrome binary, or null if not found
 */
export function findChromeBinary() {
  for (const bin of CHROME_CANDIDATES) {
    try {
      const result = execFileSync('which', [bin], { encoding: 'utf-8', stdio: 'pipe' }).trim();
      if (result) return result;
    } catch {
      // not found, try next
    }
  }
  return null;
}

/**
 * Ensure Chrome is running with CDP enabled via PM2.
 *
 * @param {object} options - Override settings
 * @returns {{ cdpPort: number, started: boolean }}
 */
export async function ensureChrome(options = {}) {
  const config = getConfig();
  const cdpPort = integerInRange(options.cdpPort ?? config.cdp_port ?? 9222, 'cdpPort', 1, 65535);
  const displayNum = getDisplayNumber(config, options);

  const profileDir = path.join(DATA_DIR, 'chrome-profile');
  fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(profileDir, 0o700);

  const isRunning = await isPM2Running('zylos-chrome');
  if (isRunning) {
    return { cdpPort, started: false };
  }

  const chromeBin = findChromeBinary();
  if (!chromeBin) {
    throw new Error('Chrome/Chromium not found. Install with: sudo apt-get install -y chromium-browser');
  }

  const chromeArgs = [
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--test-type',
    '--no-default-browser-check',
    '--no-sandbox',
    '--disable-background-networking',
    '--disable-sync',
    '--disable-translate',
    '--disable-extensions',
    '--disable-default-apps',
    '--disable-features=TranslateUI',
    '--window-size=1280,1024',
    '--window-position=0,0',
    'about:blank',
  ];

  try {
    await execFile('pm2', [
      'start', chromeBin,
      '--name', 'zylos-chrome',
      '--interpreter', 'none',
      '--', ...chromeArgs,
    ], { env: { ...process.env, DISPLAY: `:${displayNum}` }, timeout: 15000 });

    // Wait for Chrome to be ready
    await new Promise(resolve => setTimeout(resolve, 3000));
    return { cdpPort, started: true };
  } catch (err) {
    throw new Error(`Failed to start Chrome: ${err.message}`);
  }
}

/** Start the display stack using the configured noVNC setting. */
export async function startDisplay() {
  const config = getConfig();
  const vncEnabled = config.vnc?.enabled !== false;
  if (vncEnabled) getNoVncPort(config, {});
  integerInRange(config.cdp_port ?? 9222, 'cdpPort', 1, 65535);

  const xvfb = await ensureDisplay();
  const chrome = await ensureChrome();
  const vnc = vncEnabled ? await startVNC() : null;
  return { xvfb, chrome, vnc };
}

/** Delete every display process, including stopped PM2 entries. */
export async function stopDisplay() {
  const processes = await listPM2Processes();
  const errors = [];
  for (const name of ['zylos-vnc', 'zylos-chrome', 'zylos-xvfb']) {
    if (!processes.some(process => process.name === name)) continue;
    try {
      await execFile('pm2', ['delete', name], { timeout: 10000 });
    } catch (err) {
      errors.push(`${name}: ${err.message}`);
    }
  }
  if (errors.length) {
    throw new Error(`Failed to stop display services: ${errors.join('; ')}`);
  }
}

/**
 * Get status of display infrastructure
 *
 * @returns {{ xvfb: boolean, chrome: boolean, vnc: boolean, novnc: boolean, display: string }}
 */
export async function getDisplayStatus() {
  const config = getConfig();
  const display = `:${config.display?.number ?? 99}`;

  const [xvfb, chrome, vnc] = await Promise.all([
    isPM2Running('zylos-xvfb'),
    isPM2Running('zylos-chrome'),
    isPM2Running('zylos-vnc')
  ]);

  // noVNC runs as part of zylos-vnc (websockify), check port
  let novnc = false;
  if (vnc) {
    const novncPort = Number(config.vnc?.novnc_port ?? 6080);
    try {
      const { stdout: ssOutput } = await execFile('ss', ['-tlnp'], { timeout: 5000 });
      novnc = ssOutput.includes(`:${novncPort}`);
    } catch {
      // Port not listening
    }
  }

  return { xvfb, chrome, vnc, novnc, display };
}

/**
 * Get the noVNC URL for visual access
 *
 * @param {object} config - Configuration object
 * @returns {string} noVNC URL
 */
export function getVNCUrl(config) {
  config = config || getConfig();
  let domain = 'localhost';
  try {
    const zylosConfig = JSON.parse(fs.readFileSync(
      path.join(ZYLOS_DIR, '.zylos/config.json'), 'utf8'
    ));
    if (zylosConfig.domain) domain = zylosConfig.domain;
  } catch {
    // config.json not found — use localhost
  }
  return `https://${domain}/vnc/vnc.html?path=vnc/websockify&autoconnect=true&resize=scale`;
}

/**
 * Start noVNC web access (websockify + vncconfig) via PM2
 *
 * Xtigervnc (started by ensureDisplay) provides the VNC server with native UTF-8 clipboard.
 * vncconfig enables clipboard exchange between VNC client and X applications.
 * websockify proxies VNC over WebSocket for noVNC browser access.
 *
 * @param {object} options - Override VNC settings
 * @returns {{ vncPort: number, novncPort: number, url: string }}
 */
export async function startVNC(options = {}) {
  const config = getConfig();
  const displayNum = getDisplayNumber(config, options);
  const vncPort = getVncPort(config, options);
  const novncPort = getNoVncPort(config, options);
  checkVncPasswordFile();

  const isRunning = await isPM2Running('zylos-vnc');
  if (isRunning) {
    return { vncPort, novncPort, url: getVNCUrl(config) };
  }

  // Ensure Xtigervnc display+VNC is running first
  await ensureDisplay(options);

  // Detect noVNC web directory for websockify --web flag
  const novncPath = findNoVNCPath();
  const webArgs = novncPath ? ['--web', novncPath] : [];

  // Keep clipboard and proxy processes together under the PM2 entry.
  const vncScript = `vncconfig -nowin & clipboard=$!; trap 'kill "$clipboard" 2>/dev/null || true' EXIT; websockify "$@"`;

  try {
    await execFile('pm2', [
      'start', 'bash',
      '--name', 'zylos-vnc',
      '--interpreter', 'none',
      '--', '-c', vncScript, 'websockify',
      ...webArgs, `127.0.0.1:${novncPort}`, `127.0.0.1:${vncPort}`,
    ], { env: { ...process.env, DISPLAY: `:${displayNum}` }, timeout: 15000 });

    await new Promise(resolve => setTimeout(resolve, 2000));
    return { vncPort, novncPort, url: getVNCUrl(config) };
  } catch (err) {
    throw new Error(`Failed to start VNC: ${err.message}`);
  }
}

/**
 * Request human intervention — notify user and wait
 *
 * Sends a message via C4 comm-bridge notifying the user that
 * manual action is needed (login, captcha, etc.), with a VNC link.
 *
 * @param {string} reason - Why intervention is needed
 * @param {string} notifyChannel - Channel to notify (default: browser)
 * @returns {Promise<void>} Resolves after sending notification (fire-and-forget)
 */
export async function requestHumanIntervention(reason, notifyChannel = 'browser') {
  const config = getConfig();
  const vncUrl = getVNCUrl(config);

  const C4_RECEIVE = path.join(ZYLOS_DIR, '.claude/skills/comm-bridge/scripts/c4-receive.js');
  const message = `[BROWSER] Manual action needed: ${reason}\nVNC: ${vncUrl}`;

  try {
    await execFile('node', [
      C4_RECEIVE,
      '--channel', notifyChannel,
      '--no-reply',
      '--content', message
    ], { timeout: 10000 });
  } catch (err) {
    console.error(`[display] Failed to send intervention request: ${err.message}`);
    // Don't throw — the intervention request is best-effort
  }
}
