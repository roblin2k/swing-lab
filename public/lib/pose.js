// MediaPipe Pose Landmarker wrapper. Everything is served from this machine:
// the JS bundle and WASM from /vendor/tasks-vision, the model from /models.
import { LANDMARKS, REQUIRED_LANDMARKS, THRESHOLDS } from './metrics.js';

export const VENDOR_BASE = '/vendor/tasks-vision';
export const MODEL_URL = '/models/pose_landmarker_lite.task';

export class SetupError extends Error {}

async function exists(url) {
  try { const r = await fetch(url, { method: 'HEAD', cache: 'no-store' }); return r.ok; } catch { return false; }
}

export async function loadPoseLandmarker() {
  const missing = [];
  if (!(await exists(`${VENDOR_BASE}/vision_bundle.mjs`))) missing.push('MediaPipe library (vendor/tasks-vision/vision_bundle.mjs)');
  if (!(await exists(`${VENDOR_BASE}/wasm/vision_wasm_internal.wasm`))) missing.push('MediaPipe WASM files (vendor/tasks-vision/wasm/)');
  if (!(await exists(MODEL_URL))) missing.push('Pose Landmarker Lite model (models/pose_landmarker_lite.task)');
  if (missing.length) throw new SetupError(`Missing: ${missing.join('; ')}. Stop the server, run "npm run setup", then start it again.`);
  let vision;
  try {
    vision = await import(`${VENDOR_BASE}/vision_bundle.mjs`);
  } catch (err) {
    throw new SetupError(`The MediaPipe library failed to load (${err.message}). Run "npm run setup -- --force".`);
  }
  try {
    const fileset = await vision.FilesetResolver.forVisionTasks(`${VENDOR_BASE}/wasm`);
    return await vision.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' },
      runningMode: 'IMAGE',
      numPoses: 2,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
      outputSegmentationMasks: false,
    });
  } catch (err) {
    throw new SetupError(`The pose model could not start (${err.message || err}). Re-run "npm run setup -- --force" and use a current Chrome, Edge, Firefox or Safari.`);
  }
}

/** IMAGE-mode detection on a decoded frame canvas. Returns plain arrays of normalized landmarks. */
export function detectPoses(landmarker, canvas) {
  const result = landmarker.detect(canvas);
  return (result.landmarks || []).map((pose) => pose.map((l) => ({ x: l.x, y: l.y, z: l.z, visibility: l.visibility ?? 0 })));
}

const BONES = [
  ['leftShoulder', 'rightShoulder'], ['leftShoulder', 'leftElbow'], ['leftElbow', 'leftWrist'],
  ['rightShoulder', 'rightElbow'], ['rightElbow', 'rightWrist'], ['leftShoulder', 'leftHip'], ['rightShoulder', 'rightHip'],
  ['leftHip', 'rightHip'], ['leftHip', 'leftKnee'], ['leftKnee', 'leftAnkle'], ['rightHip', 'rightKnee'], ['rightKnee', 'rightAnkle'],
];

/**
 * Draw a decoded frame with detected joints. Normalized landmarks are converted
 * using the CANVAS width/height (same aspect ratio as the video's real width/height).
 */
export function drawFrameWithPose(target, frame, { showTilt = false, primaryIndex = 0, label = '' } = {}) {
  const src = frame.canvas;
  target.width = src.width; target.height = src.height;
  const ctx = target.getContext('2d');
  ctx.drawImage(src, 0, 0);
  const W = src.width; const H = src.height;
  const lw = Math.max(2, W / 320);
  (frame.poses || []).forEach((pose, pi) => {
    const P = (name) => ({ x: pose[LANDMARKS[name]].x * W, y: pose[LANDMARKS[name]].y * H, v: pose[LANDMARKS[name]].visibility });
    const main = pi === primaryIndex;
    ctx.lineWidth = lw;
    ctx.strokeStyle = main ? 'rgba(255,255,255,0.85)' : 'rgba(255,120,120,0.85)';
    for (const [a, b] of BONES) { const A = P(a); const B = P(b); ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke(); }
    for (const name of [...REQUIRED_LANDMARKS, 'leftWrist', 'rightWrist']) {
      const p = P(name);
      ctx.beginPath(); ctx.arc(p.x, p.y, lw * 2.2, 0, Math.PI * 2);
      ctx.fillStyle = p.v >= THRESHOLDS.minVisibility ? '#2fbf5b' : '#f2a516';
      ctx.fill(); ctx.strokeStyle = '#102a1a'; ctx.lineWidth = lw * 0.6; ctx.stroke();
    }
    if (showTilt && main) {
      const sm = { x: (P('leftShoulder').x + P('rightShoulder').x) / 2, y: (P('leftShoulder').y + P('rightShoulder').y) / 2 };
      const hm = { x: (P('leftHip').x + P('rightHip').x) / 2, y: (P('leftHip').y + P('rightHip').y) / 2 };
      ctx.setLineDash([lw * 3, lw * 2]); ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = lw;
      ctx.beginPath(); ctx.moveTo(hm.x, hm.y); ctx.lineTo(hm.x, sm.y); ctx.stroke(); ctx.setLineDash([]);
      ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = lw * 1.5;
      ctx.beginPath(); ctx.moveTo(hm.x, hm.y); ctx.lineTo(sm.x, sm.y); ctx.stroke();
    }
  });
  if (label) {
    ctx.font = `${Math.max(12, W / 40)}px system-ui, sans-serif`;
    const pad = W / 100; const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(16,42,26,0.75)'; ctx.fillRect(pad, pad, tw + pad * 2, Math.max(12, W / 40) * 1.5);
    ctx.fillStyle = '#fff'; ctx.fillText(label, pad * 2, pad + Math.max(12, W / 40) * 1.1);
  }
}
