#!/usr/bin/env node
// Generates TEST-ONLY clips in tests/fixtures/ (never served by the app).
// Needs ffmpeg. The person photo is MediaPipe's own public test image.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'tests', 'fixtures');
mkdirSync(out, { recursive: true });
const POSE_URL = 'https://storage.googleapis.com/mediapipe-assets/pose.jpg';
const POSE_SHA = 'c8a830ed683c0276d713dd5aeda28f415f10cd6291972084a40d0d8b934ed62b';

const ff = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
const h264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];

async function poseImage() {
  const p = join(out, 'pose.jpg');
  if (existsSync(p) && createHash('sha256').update(readFileSync(p)).digest('hex') === POSE_SHA) return p;
  let buf;
  try { const r = await fetch(POSE_URL); if (!r.ok) throw new Error(r.status); buf = Buffer.from(await r.arrayBuffer()); } catch { buf = execFileSync('curl', ['-fsSL', POSE_URL]); }
  if (createHash('sha256').update(buf).digest('hex') !== POSE_SHA) throw new Error('pose.jpg checksum mismatch');
  writeFileSync(p, buf);
  return p;
}

const make = (name, fn) => { const p = join(out, name); if (!existsSync(p)) { fn(p); console.log(`[fixtures] made ${name}`); } };
make('moving.mp4', (p) => ff(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '2', ...h264, p]));
make('moving.webm', (p) => ff(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '2', '-c:v', 'libvpx-vp9', '-b:v', '500k', p]));
make('blank.mp4', (p) => ff(['-f', 'lavfi', '-i', 'color=c=black:size=640x360:rate=30', '-t', '2', ...h264, p]));
make('still.mp4', (p) => {
  const png = join(out, 'still.png');
  ff(['-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=1', '-frames:v', '1', png]);
  ff(['-loop', '1', '-i', png, '-t', '2', '-r', '30', ...h264, p]);
});
make('notvideo.mp4', (p) => writeFileSync(p, 'this is not a video file\n'));
const img = await poseImage();
// Real person, no swing: a very slow 8 px pan so frames differ slightly.
make('person-pan.mp4', (p) => ff(['-loop', '1', '-i', img, '-vf', "crop=960:640:x='4*t':y=10,format=yuv420p", '-t', '2', '-r', '30', ...h264, p]));
// Two real people side by side.
make('two-people.mp4', (p) => ff(['-loop', '1', '-i', img, '-filter_complex', "[0]split[a][b];[a][b]hstack,scale=1280:-2,crop=1240:420:x='10*t':y=4,format=yuv420p", '-t', '2', '-r', '30', ...h264, p]));
console.log(`[fixtures] ready in ${out}`);
