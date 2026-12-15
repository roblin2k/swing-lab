// Synthetic landmark builders for unit tests ONLY. Never imported by the app.
import { LANDMARKS } from '../../public/lib/metrics.js';

/** Build a 33-landmark normalized pose from pixel positions of named joints. */
export function pose(points, { width = 1000, height = 1000, visibility = 0.95 } = {}) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.1 }));
  for (const [name, p] of Object.entries(points)) {
    lm[LANDMARKS[name]] = { x: p.x / width, y: p.y / height, z: 0, visibility: p.v ?? visibility };
  }
  return lm;
}

/**
 * A standing golfer in a 1000x1000 frame. view: 'dtl' (shoulders stacked) or 'faceon' (shoulders wide).
 * hands: 'low' (address/impact) or 'high' (top). lean: horizontal shoulder offset in px (torso tilt).
 */
export function golfer({ view = 'dtl', hands = 'low', lean = 100, hipX = 500, vis = 0.95, scale = 1 } = {}) {
  const s = (v) => v * scale;
  const shoulderY = 300; const hipY = 550;
  const sw = view === 'dtl' ? 40 : 190; // horizontal shoulder separation
  const stance = view === 'dtl' ? 40 : 260;
  const sx = hipX + lean;
  const handsY = hands === 'high' ? 250 : 650;
  return pose({
    nose: { x: sx + 20, y: s(200) },
    leftShoulder: { x: sx - sw / 2, y: s(shoulderY) }, rightShoulder: { x: sx + sw / 2, y: s(shoulderY) },
    leftElbow: { x: sx, y: s(450) }, rightElbow: { x: sx, y: s(450) },
    leftWrist: { x: sx, y: s(handsY) }, rightWrist: { x: sx + 5, y: s(handsY) },
    leftHip: { x: hipX - sw / 3, y: s(hipY) }, rightHip: { x: hipX + sw / 3, y: s(hipY) },
    leftKnee: { x: hipX - stance / 2, y: s(720) }, rightKnee: { x: hipX + stance / 2, y: s(720) },
    leftAnkle: { x: hipX - stance / 2, y: s(900) }, rightAnkle: { x: hipX + stance / 2, y: s(900) },
  }, { visibility: vis });
}

export function frame(poses, time = 0, width = 1000, height = 1000) { return { time, width, height, poses }; }

/** Grey thumbnail with a pattern; `seed` shifts the pattern so frames differ. */
export function thumb(seed = 0, { flat = false, w = 32, h = 32, personBox = null, personSeed = 0 } = {}) {
  const gray = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inPerson = personBox && (x + 0.5) / w >= personBox.x0 && (x + 0.5) / w <= personBox.x1 && (y + 0.5) / h >= personBox.y0 && (y + 0.5) / h <= personBox.y1;
    gray[y * w + x] = flat ? 30 : inPerson ? ((x * 13 + y * 7 + personSeed * 40) % 255) : ((x * 7 + y * 3 + seed) % 200) + 20;
  }
  return { gray, w, h };
}
