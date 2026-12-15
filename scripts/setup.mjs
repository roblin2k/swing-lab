#!/usr/bin/env node
// Swing Lab setup: fetches the pinned MediaPipe Tasks Vision package (from the
// official npm registry) and Google's Pose Landmarker Lite model (from Google's
// official model bucket), verifies both, and copies them into public/ so the
// app serves everything locally. Nothing in this script uploads anything.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const deps = JSON.parse(readFileSync(join(root, 'scripts', 'deps.json'), 'utf8'));
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const force = process.argv.includes('--force');

function sha(buf, algo) { return createHash(algo).update(buf).digest(algo === 'sha512' ? 'base64' : 'hex'); }
function log(msg) { process.stdout.write(`[setup] ${msg}\n`); }

async function download(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    // Some networks need a proxy that Node's built-in fetch ignores; curl honours HTTPS_PROXY.
    log(`fetch failed (${err.message}); retrying with curl`);
    return execFileSync('curl', ['-fsSL', url], { maxBuffer: 64 * 1024 * 1024 });
  }
}

async function setupTasksVision() {
  const { package: pkg, version, files, dest } = deps.tasksVision;
  const destDir = join(root, dest);
  const marker = join(destDir, '.version');
  if (!force && existsSync(marker) && readFileSync(marker, 'utf8').trim() === version) {
    log(`${pkg}@${version} already installed`);
    return;
  }
  const work = mkdtempSync(join(tmpdir(), 'swinglab-'));
  try {
    log(`downloading ${pkg}@${version} from the npm registry`);
    const out = execFileSync(npmCmd, ['pack', `${pkg}@${version}`, '--json', '--pack-destination', work], { encoding: 'utf8', shell: process.platform === 'win32' });
    const info = JSON.parse(out)[0];
    const tgzPath = join(work, info.filename);
    const expected = execFileSync(npmCmd, ['view', `${pkg}@${version}`, 'dist.integrity'], { encoding: 'utf8', shell: process.platform === 'win32' }).trim();
    const actual = `sha512-${sha(readFileSync(tgzPath), 'sha512')}`;
    if (expected !== actual) throw new Error(`integrity mismatch for ${pkg}: expected ${expected}, got ${actual}`);
    log('package integrity verified against the registry');
    execFileSync('tar', ['-xzf', tgzPath, '-C', work]);
    rmSync(destDir, { recursive: true, force: true });
    for (const [from, to] of Object.entries(files)) {
      const target = join(destDir, to);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(work, 'package', from), target);
    }
    writeFileSync(marker, version + '\n');
    log(`installed to ${dest}: ${readdirSync(join(destDir, 'wasm')).join(', ')}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function setupModel() {
  const { url, sha256, dest, name } = deps.model;
  const target = join(root, dest);
  if (!force && existsSync(target) && sha(readFileSync(target), 'sha256') === sha256) {
    log(`${name} already present and verified`);
    return;
  }
  log(`downloading ${name}`);
  const buf = await download(url);
  const got = sha(buf, 'sha256');
  if (got !== sha256) throw new Error(`model checksum mismatch: expected ${sha256}, got ${got}`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, buf);
  log(`model verified (sha256 ${got.slice(0, 12)}…) and saved to ${dest}`);
}

try {
  await setupTasksVision();
  await setupModel();
  log('done. Start the app with: npm start');
} catch (err) {
  console.error(`[setup] FAILED: ${err.message}`);
  process.exit(1);
}
