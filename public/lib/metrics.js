// Swing Lab measurement core. Pure functions only (no DOM), so the same code
// runs in the browser and in Node unit tests.
//
// Conventions: image coordinates with x to the right and y DOWNWARD.
// Pose landmarks from MediaPipe are normalized to [0,1] by image width/height;
// toPixels() converts them using the video's real width and height.

export const LANDMARKS = Object.freeze({
  nose: 0, leftShoulder: 11, rightShoulder: 12, leftElbow: 13, rightElbow: 14,
  leftWrist: 15, rightWrist: 16, leftHip: 23, rightHip: 24,
  leftKnee: 25, rightKnee: 26, leftAnkle: 27, rightAnkle: 28,
});

export const REQUIRED_LANDMARKS = Object.freeze(['nose', 'leftShoulder', 'rightShoulder', 'leftHip', 'rightHip', 'leftAnkle', 'rightAnkle']);

export const MARK_KEYS = Object.freeze(['takeaway', 'top', 'impact']);
export const MARK_LABELS = Object.freeze({ takeaway: 'Takeaway', top: 'Top', impact: 'Impact' });

// Thresholds used ONLY for quality checks and for deciding when to withhold a tip.
// They are app heuristics, not coaching standards. Each is covered by unit tests.
export const THRESHOLDS = Object.freeze({
  minVisibility: 0.60,          // required landmark visibility at the mark and >=1 neighbour frame (user spec)
  nearbyOffsetSec: 0.033,       // neighbour frames about one 30 fps frame either side (user spec)
  maxTiltSpreadDeg: 10,         // withhold torso-tilt tip if nearby estimates span more than this (user spec)
  minSubjectHeightFrac: 0.33,   // nose-to-lowest-ankle must cover at least a third of frame height
  minSubjectHeightPx: 120,      // ...and at least 120 video pixels
  personMinVisibility: 0.5,     // a detected pose counts as a person if its required landmarks' median visibility >= this
  personMinHeightFrac: 0.15,    // ...and it is at least this tall relative to the frame
  topHandsMaxBelowShoulders: 0.35, // at top, hands must be no lower than shoulders + 0.35 x torso length
  minHandRise: 0.25,            // hands must rise by >= 0.25 x torso length from takeaway to top
  impactHandsMinBelowShoulders: 0.5, // near impact, hands must be back down >= shoulders + 0.5 x torso length
  dtlMaxShoulderRatio: 0.40,    // down-the-line: horizontal shoulder separation / torso length at address
  faceOnMinShoulderRatio: 0.55, // face-on: horizontal shoulder separation / torso length at address
  faceOnMinStanceRatio: 0.5,    // face-on: ankle separation / torso length (feet well separated)
  minEventGapSec: 0.05,         // marks closer than ~1.5 frames at 30 fps are rejected
  maxBackswingSec: 3,           // longer backswings suggest the wrong frames or slow motion
  plausibleDownswingSec: [0.15, 0.7], // video-time band; outside it, flag a possible speed change
  blankLumaStd: 4,              // frame luminance std below this (0-255 scale) = blank frame
  stillDiff: 1.5,               // mean abs pixel diff below this between frames = no motion
  cameraShiftDiff: 12,          // background mean abs diff above this = camera moved / lighting changed
  minBackgroundFraction: 0.2,   // need this much background to judge camera steadiness
  maxShoulderJitterTorso: 0.25, // shoulder midpoint jump between neighbour frames, x torso length
  tiltNotableDeg: 5,            // torso-tilt change smaller than this is treated as "held"
  hipShiftNotablePct: 15,       // face-on hip shift larger than this % of stance is called "notable" (app heuristic)
  maxClipSec: 60,
  longClipSec: 20,
});

const DEG = 180 / Math.PI;

// ---------- small numeric helpers ----------
export function median(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}
export function spread(values) {
  const v = values.filter(Number.isFinite);
  if (!v.length) return NaN;
  return Math.max(...v) - Math.min(...v);
}
export function midpoint(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
export function fix(n, d = 2) { const r = Number(n).toFixed(d); return /^-0\.?0*$/.test(r) ? r.slice(1) : r; }
export function round(n, d = 2) { return Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : n; }

// ---------- tempo ----------
/** Backswing = top - takeaway, downswing = impact - top, tempo = backswing / downswing. */
export function computeTempo(marks) {
  const errors = [];
  const m = marks || {};
  for (const k of MARK_KEYS) {
    if (!Number.isFinite(m[k])) errors.push(`${MARK_LABELS[k]} is not marked.`);
    else if (m[k] < 0) errors.push(`${MARK_LABELS[k]} is before the start of the clip.`);
  }
  if (errors.length) return { ok: false, errors };
  const backswing = m.top - m.takeaway;
  const downswing = m.impact - m.top;
  if (backswing === 0) errors.push('Top and takeaway are at the same time, so the backswing time is zero.');
  else if (backswing < 0) errors.push('Top is before takeaway. Marks must be in order: takeaway, top, impact.');
  if (downswing === 0) errors.push('Impact and top are at the same time, so the downswing time is zero (tempo would divide by zero).');
  else if (downswing < 0) errors.push('Impact is before top. Marks must be in order: takeaway, top, impact.');
  if (errors.length) return { ok: false, errors, backswing, downswing };
  return { ok: true, errors: [], backswing, downswing, ratio: backswing / downswing };
}

/** Full mark validation: order, non-zero intervals, inside the clip, minimum gap. */
export function validateMarks(marks, duration, minGap = THRESHOLDS.minEventGapSec) {
  const t = computeTempo(marks);
  const errors = [...t.errors];
  if (t.ok) {
    for (const k of MARK_KEYS) {
      if (Number.isFinite(duration) && marks[k] > duration + 1e-6) errors.push(`${MARK_LABELS[k]} is after the end of the clip.`);
    }
    if (t.backswing < minGap) errors.push(`Takeaway and top are only ${Math.round(t.backswing * 1000)} ms apart. Check the marks.`);
    if (t.downswing < minGap) errors.push(`Top and impact are only ${Math.round(t.downswing * 1000)} ms apart. Check the marks.`);
    if (t.backswing > THRESHOLDS.maxBackswingSec) errors.push(`The backswing lasts ${t.backswing.toFixed(2)} s of video time, which is longer than a normal-speed backswing. Check the takeaway mark, or whether the clip is slow motion.`);
  }
  return { ok: errors.length === 0, errors, tempo: t };
}

/** How much the tempo changes if any single mark moves by +/- step seconds. */
export function tempoSensitivity(marks, step) {
  const base = computeTempo(marks);
  if (!base.ok) return null;
  const rows = [];
  for (const k of MARK_KEYS) {
    for (const d of [-step, step]) {
      const moved = { ...marks, [k]: marks[k] + d };
      const t = computeTempo(moved);
      rows.push({ mark: k, deltaSec: d, ok: t.ok, ratio: t.ok ? t.ratio : NaN });
    }
  }
  const ratios = rows.filter((r) => r.ok).map((r) => r.ratio);
  return { base: base.ratio, rows, min: Math.min(...ratios), max: Math.max(...ratios) };
}

export function compareTempo(ratio, referenceRatio) {
  if (!Number.isFinite(ratio) || !Number.isFinite(referenceRatio) || referenceRatio <= 0) return null;
  const diff = ratio - referenceRatio;
  return { diff, pct: (diff / referenceRatio) * 100 };
}

/** Speed plausibility flag. Tempo is a ratio of VIDEO times; it is only meaningful at constant playback speed. */
export function speedFlags(tempo, { normalSpeedConfirmed, frameTiming } = {}) {
  const flags = [];
  if (!normalSpeedConfirmed) flags.push('You have not confirmed the clip was recorded at constant, normal speed. Slow-motion clips with speed ramps change the ratio.');
  if (tempo && tempo.ok) {
    const [lo, hi] = THRESHOLDS.plausibleDownswingSec;
    if (tempo.downswing < lo || tempo.downswing > hi) {
      flags.push(`The downswing lasts ${tempo.downswing.toFixed(3)} s of video time, outside this app's ${lo}–${hi} s plausibility band for normal-speed video. The clip may be slow motion, have a speed change, or a mark may be off.`);
    }
  }
  if (frameTiming && frameTiming.irregular) flags.push(`Frame timing looks irregular (${frameTiming.detail}). The clip may use a variable frame rate or a speed ramp.`);
  return flags;
}

// ---------- geometry ----------
/** Torso tilt from vertical in degrees: atan2(|shoulderMidX - hipMidX|, hipMidY - shoulderMidY). y grows downward. */
export function torsoTiltDeg(shoulderMid, hipMid) {
  const dy = hipMid.y - shoulderMid.y;
  if (!(dy > 0)) return NaN; // shoulders level with or below hips: not a usable standing torso
  return Math.atan2(Math.abs(shoulderMid.x - hipMid.x), dy) * DEG;
}

/** Horizontal hip-midpoint movement as a percentage of starting stance (ankle separation in pixels). */
export function hipShiftPercent(startHipMidX, endHipMidX, ankleSeparationPx) {
  if (![startHipMidX, endHipMidX, ankleSeparationPx].every(Number.isFinite) || ankleSeparationPx <= 0) {
    return { ok: false, error: 'Stance width is zero or unknown, so the hip shift cannot be expressed as a percentage.' };
  }
  const signedPx = endHipMidX - startHipMidX;
  return { ok: true, signedPx, pct: (signedPx / ankleSeparationPx) * 100, absPct: (Math.abs(signedPx) / ankleSeparationPx) * 100 };
}

/** Describe the image direction, and (only if the target side is known) toward/away from target. */
export function shiftDirection(signedPx, targetSide) {
  const imageDir = signedPx < 0 ? 'left' : signedPx > 0 ? 'right' : 'none';
  if (imageDir === 'none') return { imageDir, relative: 'none' };
  if (targetSide !== 'left' && targetSide !== 'right') return { imageDir, relative: 'unknown' };
  return { imageDir, relative: imageDir === targetSide ? 'toward-target' : 'away-from-target' };
}

export function toPixels(landmark, width, height) {
  return {
    x: landmark.x * width,
    y: landmark.y * height,
    visibility: Number.isFinite(landmark.visibility) ? landmark.visibility : 0,
    inFrame: landmark.x >= 0 && landmark.x <= 1 && landmark.y >= 0 && landmark.y <= 1,
  };
}

/** Per-pose assessment in pixel space for one decoded frame. */
export function assessPose(landmarks, width, height) {
  const px = {};
  for (const [name, idx] of Object.entries(LANDMARKS)) px[name] = toPixels(landmarks[idx], width, height);
  const lowVisibility = [];
  const outOfFrame = [];
  for (const name of REQUIRED_LANDMARKS) {
    if (!px[name].inFrame) outOfFrame.push(name);
    else if (px[name].visibility < THRESHOLDS.minVisibility) lowVisibility.push(name);
  }
  const shoulderMid = midpoint(px.leftShoulder, px.rightShoulder);
  const hipMid = midpoint(px.leftHip, px.rightHip);
  const torsoLen = hipMid.y - shoulderMid.y;
  const lowestAnkle = Math.max(px.leftAnkle.y, px.rightAnkle.y);
  const heightPx = lowestAnkle - px.nose.y;
  const wrists = [px.leftWrist, px.rightWrist].filter((w) => w.visibility >= 0.5 && w.inFrame);
  const all = landmarks.map((l) => toPixels(l, width, height)).filter((p) => p.visibility >= 0.3);
  const xs = all.map((p) => p.x); const ys = all.map((p) => p.y);
  return {
    px,
    requiredOk: lowVisibility.length === 0 && outOfFrame.length === 0,
    lowVisibility, outOfFrame,
    shoulderMid, hipMid, torsoLen,
    tilt: torsoTiltDeg(shoulderMid, hipMid),
    heightPx, heightFrac: heightPx / height,
    handsY: wrists.length ? wrists.reduce((s, w) => s + w.y, 0) / wrists.length : NaN,
    shoulderSepX: Math.abs(px.leftShoulder.x - px.rightShoulder.x),
    ankleSepX: Math.abs(px.leftAnkle.x - px.rightAnkle.x),
    requiredMedianVisibility: median(REQUIRED_LANDMARKS.map((n) => px[n].visibility)),
    bboxNorm: xs.length ? { x0: Math.min(...xs) / width, x1: Math.max(...xs) / width, y0: Math.min(...ys) / height, y1: Math.max(...ys) / height } : null,
  };
}

export function isPerson(a) {
  return a.requiredMedianVisibility >= THRESHOLDS.personMinVisibility && a.heightFrac >= THRESHOLDS.personMinHeightFrac;
}

/** Assess every pose in a frame; pick the primary golfer (tallest person). */
export function assessFrame(frame) {
  const poses = (frame.poses || []).map((lm) => assessPose(lm, frame.width, frame.height));
  const people = poses.filter(isPerson);
  const pool = people.length ? people : poses;
  const primary = pool.reduce((best, p) => (!best || p.heightFrac > best.heightFrac ? p : best), null);
  return { time: frame.time, poseCount: poses.length, personCount: people.length, primary, primaryIndex: primary ? poses.indexOf(primary) : -1 };
}

// ---------- image statistics (operate on grayscale thumbnails) ----------
export function lumaStd(gray) {
  let s = 0; let s2 = 0;
  for (let i = 0; i < gray.length; i++) { s += gray[i]; s2 += gray[i] * gray[i]; }
  const m = s / gray.length;
  return Math.sqrt(Math.max(0, s2 / gray.length - m * m));
}

/** Mean absolute difference between two thumbnails, optionally ignoring pixels inside normalized boxes. */
export function maskedMeanAbsDiff(a, b, w, h, excludeBoxes = []) {
  let sum = 0; let n = 0;
  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5) / w;
      if (excludeBoxes.some((bx) => nx >= bx.x0 && nx <= bx.x1 && ny >= bx.y0 && ny <= bx.y1)) continue;
      const i = y * w + x;
      sum += Math.abs(a[i] - b[i]); n++;
    }
  }
  return { diff: n ? sum / n : NaN, fraction: n / (w * h) };
}

export function expandBox(b, fracX = 0.25, fracY = 0.15) {
  if (!b) return null;
  const dx = (b.x1 - b.x0) * fracX; const dy = (b.y1 - b.y0) * fracY;
  return { x0: Math.max(0, b.x0 - dx), x1: Math.min(1, b.x1 + dx), y0: Math.max(0, b.y0 - dy * 2), y1: Math.min(1, b.y1 + dy) };
}

// ---------- quick clip checks (before pose) ----------
/** samples: [{gray}] thumbnails from across the clip. */
export function clipContentCheck(samples) {
  if (!samples.length) return { ok: false, problems: ['No frames could be decoded from this clip.'] };
  const stds = samples.map((s) => lumaStd(s.gray));
  if (stds.every((s) => s < THRESHOLDS.blankLumaStd)) {
    return { ok: false, kind: 'blank', problems: ['The clip appears blank (every sampled frame is a flat colour). Check the file or refilm with good light.'] };
  }
  let maxDiff = 0;
  for (let i = 1; i < samples.length; i++) maxDiff = Math.max(maxDiff, maskedMeanAbsDiff(samples[0].gray, samples[i].gray, samples[0].w, samples[0].h).diff);
  if (maxDiff < THRESHOLDS.stillDiff) {
    return { ok: false, kind: 'still', problems: ['Nothing moves in this clip (sampled frames are identical). Load a clip of one full swing.'] };
  }
  return { ok: true, problems: [], maxDiff, stds };
}

// ---------- full swing analysis ----------
function markReport(frames) {
  const assessed = frames.map(assessFrame);
  const reasons = [];
  const center = assessed[1];
  const neighbours = [assessed[0], assessed[2]];
  const multi = assessed.some((a) => a.personCount >= 2);
  if (multi) reasons.push('More than one person is detected. Film with only the golfer in view.');
  if (!center || !center.primary) {
    reasons.push('No golfer was detected in this frame.');
    return { assessed, usable: false, reasons, multi };
  }
  const p = center.primary;
  if (p.heightFrac < THRESHOLDS.minSubjectHeightFrac || p.heightPx < THRESHOLDS.minSubjectHeightPx) {
    reasons.push(`The golfer is too small in the frame (${Math.round(Math.max(0, p.heightFrac) * 100)}% of the frame height). Move the camera closer so you fill at least a third of the height.`);
  }
  if (p.outOfFrame.length) reasons.push(`Out of frame: ${p.outOfFrame.map(pretty).join(', ')}. Keep head, hands and feet in view.`);
  if (p.lowVisibility.length) reasons.push(`Low tracking confidence (< ${THRESHOLDS.minVisibility.toFixed(2)}) for ${p.lowVisibility.map(pretty).join(', ')}.`);
  const neighbourOk = neighbours.some((a) => a && a.primary && a.primary.requiredOk);
  if (p.requiredOk && !neighbourOk) reasons.push(`Neither nearby frame (±${Math.round(THRESHOLDS.nearbyOffsetSec * 1000)} ms) tracked the nose, shoulders, hips and ankles with visibility ≥ ${THRESHOLDS.minVisibility.toFixed(2)}.`);
  const jitter = neighbours.filter((a) => a && a.primary && a.primary.requiredOk && p.torsoLen > 0)
    .map((a) => Math.hypot(a.primary.shoulderMid.x - p.shoulderMid.x, a.primary.shoulderMid.y - p.shoulderMid.y) / p.torsoLen);
  const jumpy = jitter.some((j) => j > THRESHOLDS.maxShoulderJitterTorso);
  if (!(p.torsoLen > 0)) reasons.push('The shoulders are not above the hips in this frame, so the body tracking is unreliable.');
  return { assessed, usable: reasons.length === 0, reasons, multi, jumpy, primary: p };
}

function pretty(name) { return name.replace(/([A-Z])/g, ' $1').toLowerCase(); }

/**
 * input = { marks, frames: {takeaway:[f-,f0,f+], top:[...], impact:[...]}, view: 'dtl'|'faceon', targetSide,
 *           confirmations: {steadyCamera, normalSpeed}, frameTiming, thumbs: {takeaway, top, impact} }
 * Each frame: { time, width, height, poses: [normalized landmark arrays] }.
 * Each thumb: { gray, w, h } of the centre frame at that mark.
 */
export function analyzeSwing(input) {
  const { marks, frames, view, targetSide, confirmations = {}, frameTiming, thumbs, duration } = input;
  const problems = [];
  const warnings = [];
  const checks = [];
  const add = (id, label, pass, detail) => checks.push({ id, label, pass, detail });

  const mv = validateMarks(marks, duration);
  add('order', 'Marks in order with non-zero intervals', mv.ok, mv.ok ? 'takeaway < top < impact' : mv.errors.join(' '));
  if (!mv.ok) problems.push(...mv.errors);

  const per = {};
  for (const k of MARK_KEYS) per[k] = markReport(frames[k]);
  for (const k of MARK_KEYS) {
    add(`pose-${k}`, `${MARK_LABELS[k]}: one golfer, key joints visible ≥ ${THRESHOLDS.minVisibility.toFixed(2)}`, per[k].usable, per[k].usable ? 'nose, shoulders, hips and ankles tracked at the mark and a nearby frame' : per[k].reasons.join(' '));
    if (!per[k].usable) problems.push(`${MARK_LABELS[k]}: ${per[k].reasons.join(' ')}`);
    if (per[k].jumpy) warnings.push(`${MARK_LABELS[k]}: the shoulder position jumps between neighbouring frames, so tracking may be unreliable here.`);
  }

  // Image-level checks on the three centre frames.
  if (thumbs && thumbs.takeaway && thumbs.top && thumbs.impact) {
    const blank = MARK_KEYS.filter((k) => lumaStd(thumbs[k].gray) < THRESHOLDS.blankLumaStd);
    add('blank', 'Frames contain an image', blank.length === 0, blank.length ? `Blank frame at ${blank.join(', ')}` : 'ok');
    if (blank.length) problems.push(`The frame at ${blank.map((k) => MARK_LABELS[k].toLowerCase()).join(' and ')} is blank.`);
    const { w, h } = thumbs.takeaway;
    const motion = maskedMeanAbsDiff(thumbs.takeaway.gray, thumbs.top.gray, w, h).diff;
    const still = motion < THRESHOLDS.stillDiff;
    add('motion', 'Golfer moves between takeaway and top', !still, `image change ${motion.toFixed(2)} (needs ≥ ${THRESHOLDS.stillDiff})`);
    if (still) problems.push('The takeaway and top frames are practically identical. This looks like a still clip, or the marks are on the same pose.');
    const boxes = MARK_KEYS.flatMap((k) => (per[k].primary ? [expandBox(per[k].primary.bboxNorm)] : [])).filter(Boolean);
    if (boxes.length === 3) {
      const d1 = maskedMeanAbsDiff(thumbs.takeaway.gray, thumbs.impact.gray, w, h, boxes);
      const d2 = maskedMeanAbsDiff(thumbs.takeaway.gray, thumbs.top.gray, w, h, boxes);
      if (d1.fraction < THRESHOLDS.minBackgroundFraction) {
        add('camera', 'Camera steady (background unchanged)', null, 'Too little background is visible to check.');
        warnings.push('Too little background is visible to check that the camera stayed still.');
      } else {
        const worst = Math.max(d1.diff, d2.diff);
        const steady = worst <= THRESHOLDS.cameraShiftDiff;
        add('camera', 'Camera steady (background unchanged)', steady, `background change ${worst.toFixed(1)} (limit ${THRESHOLDS.cameraShiftDiff})`);
        if (!steady) problems.push('The background changes between the marked frames, so the camera probably moved (or the light changed). Refilm with the camera fixed on a tripod or stable surface.');
      }
    }
  }
  if (!confirmations.steadyCamera) warnings.push('Please confirm the camera was fixed (tripod or stable surface) for the whole swing.');

  // Swing-shape checks: hands up at the top, back down near impact.
  const allUsable = MARK_KEYS.every((k) => per[k].usable);
  if (allUsable) {
    const a = per.takeaway.primary; const t = per.top.primary; const i = per.impact.primary;
    if (!Number.isFinite(t.handsY) || !Number.isFinite(a.handsY) || !Number.isFinite(i.handsY)) {
      add('hands', 'Hands rise at top and return near impact', false, 'Wrists not tracked clearly at every mark.');
      problems.push('The hands are not tracked clearly at every mark, so the swing positions cannot be confirmed. Refilm with the hands in clear view.');
    } else {
      const topLimit = t.shoulderMid.y + THRESHOLDS.topHandsMaxBelowShoulders * t.torsoLen;
      const rise = (a.handsY - t.handsY) / a.torsoLen;
      const topOk = t.handsY <= topLimit && rise >= THRESHOLDS.minHandRise;
      const impactLimit = i.shoulderMid.y + THRESHOLDS.impactHandsMinBelowShoulders * i.torsoLen;
      const impactOk = i.handsY >= impactLimit;
      add('hands-top', 'Hands up toward the shoulders or above at top', topOk, `hands rose ${fix(rise)} × torso length (needs ≥ ${THRESHOLDS.minHandRise}); ${t.handsY <= topLimit ? 'within' : 'below'} the shoulder zone`);
      add('hands-impact', 'Hands back down near impact', impactOk, `hands ${fix((i.handsY - i.shoulderMid.y) / i.torsoLen)} × torso length below shoulders (needs ≥ ${THRESHOLDS.impactHandsMinBelowShoulders})`);
      if (!topOk) problems.push('At the top mark the hands are not up near the shoulders. Re-mark the top (where the club changes direction) or check the clip shows a full swing.');
      if (!impactOk) problems.push('At the impact mark the hands are still high. Re-mark impact at the frame closest to the ball being struck.');
    }
    // View fit at address.
    const ratios = per.takeaway.assessed.filter((f) => f.primary && f.primary.requiredOk && f.primary.torsoLen > 0).map((f) => f.primary.shoulderSepX / f.primary.torsoLen);
    const r = median(ratios);
    if (view === 'dtl') {
      const fits = r <= THRESHOLDS.dtlMaxShoulderRatio;
      add('view', 'Camera angle fits down-the-line', fits, `shoulder width / torso length = ${r.toFixed(2)} (down-the-line expects ≤ ${THRESHOLDS.dtlMaxShoulderRatio})`);
      if (!fits) problems.push(r >= THRESHOLDS.faceOnMinShoulderRatio
        ? 'The shoulders look wide apart at address, which fits a face-on view, not down-the-line. Switch the view to face-on or refilm from behind the hands along the target line.'
        : 'The camera angle is unclear (between down-the-line and face-on). Refilm square to the target line, from behind the hands.');
    } else {
      const fits = r >= THRESHOLDS.faceOnMinShoulderRatio;
      add('view', 'Camera angle fits face-on', fits, `shoulder width / torso length = ${r.toFixed(2)} (face-on expects ≥ ${THRESHOLDS.faceOnMinShoulderRatio})`);
      if (!fits) problems.push(r <= THRESHOLDS.dtlMaxShoulderRatio
        ? 'The shoulders overlap at address, which fits a down-the-line view, not face-on. Switch the view or refilm facing your chest.'
        : 'The camera angle is unclear (between face-on and down-the-line). Refilm directly facing your chest, square to the target line.');
      const stance = median(per.takeaway.assessed.filter((f) => f.primary && f.primary.requiredOk).map((f) => f.primary.ankleSepX / f.primary.torsoLen));
      const wide = stance >= THRESHOLDS.faceOnMinStanceRatio;
      add('stance', 'Feet well separated in the image', wide, `ankle separation / torso length = ${stance.toFixed(2)} (needs ≥ ${THRESHOLDS.faceOnMinStanceRatio})`);
      if (!wide) problems.push('The feet are too close together in the image to use stance width as a scale. Refilm face-on with both feet clearly apart.');
    }
  }

  // Tempo.
  const tempo = computeTempo(marks);
  const flags = speedFlags(tempo, { normalSpeedConfirmed: !!confirmations.normalSpeed, frameTiming });
  warnings.push(...flags);

  // View-specific measurement.
  let dtl = null; let faceOn = null;
  const usableFrames = (k) => per[k].assessed.filter((f) => f.primary && f.primary.requiredOk);
  if (view === 'dtl' && per.takeaway.usable && per.impact.usable) {
    const at = usableFrames('takeaway').map((f) => f.primary.tilt);
    const it = usableFrames('impact').map((f) => f.primary.tilt);
    const takeawayMedian = median(at); const impactMedian = median(it);
    const takeawaySpread = spread(at); const impactSpread = spread(it);
    const withheld = !(takeawaySpread <= THRESHOLDS.maxTiltSpreadDeg && impactSpread <= THRESHOLDS.maxTiltSpreadDeg);
    dtl = {
      takeawayTilts: at, impactTilts: it, takeawayMedian, impactMedian, takeawaySpread, impactSpread,
      change: impactMedian - takeawayMedian, withheld,
      withheldReason: withheld ? `Nearby torso-tilt estimates span ${Math.max(takeawaySpread, impactSpread).toFixed(1)}°, more than ${THRESHOLDS.maxTiltSpreadDeg}°. Tracking is too unsteady for a tip.` : null,
    };
    if (withheld) warnings.push(dtl.withheldReason);
  }
  if (view === 'faceon' && per.takeaway.usable && per.top.usable) {
    const startX = median(usableFrames('takeaway').map((f) => f.primary.hipMid.x));
    const topX = median(usableFrames('top').map((f) => f.primary.hipMid.x));
    const stancePx = median(usableFrames('takeaway').map((f) => f.primary.ankleSepX));
    const shift = hipShiftPercent(startX, topX, stancePx);
    faceOn = { startHipX: startX, topHipX: topX, stancePx, ...shift, direction: shift.ok ? shiftDirection(shift.signedPx, targetSide) : null };
    if (!targetSide || targetSide === 'unknown') warnings.push('Tell Swing Lab which side of the screen the target is on before the direction is interpreted.');
  }

  const status = problems.length ? 'needs-refilm' : 'ok';
  return { status, problems, warnings, checks, tempo, perMark: per, dtl, faceOn, view };
}
