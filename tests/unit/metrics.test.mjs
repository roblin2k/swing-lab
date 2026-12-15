import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTempo, validateMarks, tempoSensitivity, torsoTiltDeg, hipShiftPercent, shiftDirection,
  toPixels, assessPose, assessFrame, median, spread, clipContentCheck, analyzeSwing, speedFlags, THRESHOLDS, compareTempo,
} from '../../public/lib/metrics.js';
import { golfer, frame, thumb, pose } from './helpers.mjs';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

test('tempo: marks 0, 0.90, 1.20 s give 3:1', () => {
  const t = computeTempo({ takeaway: 0, top: 0.9, impact: 1.2 });
  assert.equal(t.ok, true);
  near(t.backswing, 0.9); near(t.downswing, 0.3); near(t.ratio, 3);
});

test('tempo: zero intervals are rejected, never divide by zero', () => {
  const z = computeTempo({ takeaway: 0.5, top: 1.0, impact: 1.0 });
  assert.equal(z.ok, false); assert.match(z.errors.join(' '), /zero/);
  assert.equal(z.ratio, undefined);
  const z2 = computeTempo({ takeaway: 1, top: 1, impact: 2 });
  assert.equal(z2.ok, false);
});

test('tempo: reversed intervals are rejected', () => {
  const r = computeTempo({ takeaway: 1.0, top: 0.5, impact: 1.2 });
  assert.equal(r.ok, false); assert.match(r.errors.join(' '), /Top is before takeaway/);
  const r2 = computeTempo({ takeaway: 0, top: 1.0, impact: 0.8 });
  assert.equal(r2.ok, false); assert.match(r2.errors.join(' '), /Impact is before top/);
});

test('tempo: missing, negative and NaN marks are invalid', () => {
  assert.equal(computeTempo({ takeaway: 0, top: 0.9 }).ok, false);
  assert.equal(computeTempo({ takeaway: -0.1, top: 0.9, impact: 1.2 }).ok, false);
  assert.equal(computeTempo({ takeaway: NaN, top: 0.9, impact: 1.2 }).ok, false);
  assert.equal(computeTempo(null).ok, false);
});

test('validateMarks: beyond clip end, too-close marks and overlong backswing', () => {
  assert.equal(validateMarks({ takeaway: 0, top: 0.9, impact: 1.2 }, 2).ok, true);
  assert.match(validateMarks({ takeaway: 0, top: 0.9, impact: 2.5 }, 2).errors.join(' '), /after the end/);
  assert.match(validateMarks({ takeaway: 0, top: 0.9, impact: 0.92 }, 2).errors.join(' '), /only 20 ms apart/);
  assert.match(validateMarks({ takeaway: 0, top: 3.5, impact: 3.8 }, 5).errors.join(' '), /longer than a normal-speed backswing/);
});

test('changing one mark changes the tempo as expected (sensitivity)', () => {
  const marks = { takeaway: 0, top: 0.9, impact: 1.2 };
  const s = tempoSensitivity(marks, 1 / 30);
  near(s.base, 3);
  const topLater = s.rows.find((r) => r.mark === 'top' && r.deltaSec > 0);
  near(topLater.ratio, (0.9 + 1 / 30) / (0.3 - 1 / 30), 1e-9); // 3.5:1
  near(topLater.ratio, 3.5, 1e-9);
  const impactEarlier = s.rows.find((r) => r.mark === 'impact' && r.deltaSec < 0);
  near(impactEarlier.ratio, 0.9 / (0.3 - 1 / 30), 1e-9); // 3.375:1
  assert.ok(s.min < 3 && s.max > 3);
});

test('reference tempo comparison', () => {
  const c = compareTempo(3.3, 3.0);
  near(c.diff, 0.3, 1e-12); near(c.pct, 10, 1e-9);
  assert.equal(compareTempo(3, 0), null);
  assert.equal(compareTempo(NaN, 3), null);
});

test('torso tilt: vertical torso is 0°, equal offsets are 45°', () => {
  near(torsoTiltDeg({ x: 100, y: 100 }, { x: 100, y: 300 }), 0);
  near(torsoTiltDeg({ x: 300, y: 100 }, { x: 100, y: 300 }), 45, 1e-12);
  near(torsoTiltDeg({ x: 100, y: 100 }, { x: 300, y: 300 }), 45, 1e-12); // abs() makes direction irrelevant
  assert.ok(Number.isNaN(torsoTiltDeg({ x: 0, y: 300 }, { x: 0, y: 300 })));  // degenerate
  assert.ok(Number.isNaN(torsoTiltDeg({ x: 0, y: 400 }, { x: 0, y: 300 })));  // shoulders below hips
});

test('normalized → pixel conversion uses the real width and height', () => {
  const p = toPixels({ x: 0.5, y: 0.25, visibility: 0.9 }, 1920, 1080);
  assert.equal(p.x, 960); assert.equal(p.y, 270); assert.equal(p.inFrame, true);
  // In a non-square frame, using the wrong dimension would distort the angle: check 45° survives conversion.
  const lm = pose({ leftShoulder: { x: 1100, y: 200 }, rightShoulder: { x: 1100, y: 200 }, leftHip: { x: 900, y: 400 }, rightHip: { x: 900, y: 400 },
    nose: { x: 1100, y: 100 }, leftAnkle: { x: 900, y: 900 }, rightAnkle: { x: 950, y: 900 } }, { width: 1920, height: 1080 });
  near(assessPose(lm, 1920, 1080).tilt, 45, 1e-9);
  assert.equal(toPixels({ x: 1.2, y: 0.5, visibility: 0.9 }, 100, 100).inFrame, false);
});

test('hip shift: 20 px over 200 px stance = 10%', () => {
  const s = hipShiftPercent(500, 520, 200);
  assert.equal(s.ok, true); near(s.pct, 10); near(s.absPct, 10); assert.equal(s.signedPx, 20);
  const back = hipShiftPercent(500, 480, 200); near(back.pct, -10); near(back.absPct, 10);
  assert.equal(hipShiftPercent(500, 520, 0).ok, false);
  assert.equal(hipShiftPercent(500, NaN, 200).ok, false);
});

test('shift direction needs the target side before interpreting', () => {
  assert.deepEqual(shiftDirection(-20, 'unknown'), { imageDir: 'left', relative: 'unknown' });
  assert.deepEqual(shiftDirection(-20, 'left'), { imageDir: 'left', relative: 'toward-target' });
  assert.deepEqual(shiftDirection(-20, 'right'), { imageDir: 'left', relative: 'away-from-target' });
  assert.deepEqual(shiftDirection(20, 'right'), { imageDir: 'right', relative: 'toward-target' });
});

test('median and spread ignore non-finite values', () => {
  assert.equal(median([3, 1, 2]), 2); assert.equal(median([4, 1, 2, 3]), 2.5); assert.ok(Number.isNaN(median([])));
  assert.equal(spread([10, 25, NaN, 12]), 15);
});

test('visibility threshold: 0.60 passes, 0.59 fails (low confidence)', () => {
  assert.equal(assessPose(golfer({ vis: 0.60 }), 1000, 1000).requiredOk, true);
  const low = assessPose(golfer({ vis: 0.59 }), 1000, 1000);
  assert.equal(low.requiredOk, false);
  assert.equal(low.lowVisibility.length, 7);
});

test('assessFrame picks the tallest person and counts people', () => {
  const big = golfer(); const small = golfer({ scale: 0.3 });
  const a = assessFrame(frame([small, big]));
  assert.equal(a.primaryIndex, 1);
  assert.equal(a.personCount, 2);
});

test('clip check: blank clip and still clip are rejected, moving clip accepted', () => {
  const blank = clipContentCheck([thumb(0, { flat: true }), thumb(0, { flat: true }), thumb(0, { flat: true })]);
  assert.equal(blank.ok, false); assert.equal(blank.kind, 'blank');
  const still = clipContentCheck([thumb(5), thumb(5), thumb(5)]);
  assert.equal(still.ok, false); assert.equal(still.kind, 'still');
  assert.equal(clipContentCheck([thumb(0), thumb(40), thumb(80)]).ok, true);
  assert.equal(clipContentCheck([]).ok, false);
});

test('speed flags: unconfirmed speed and implausible downswing are flagged', () => {
  const ok = computeTempo({ takeaway: 0, top: 0.9, impact: 1.2 });
  assert.equal(speedFlags(ok, { normalSpeedConfirmed: true }).length, 0);
  assert.equal(speedFlags(ok, { normalSpeedConfirmed: false }).length, 1);
  const slow = computeTempo({ takeaway: 0, top: 2.4, impact: 3.2 });
  assert.match(speedFlags(slow, { normalSpeedConfirmed: true }).join(' '), /slow motion/);
  assert.equal(speedFlags(ok, { normalSpeedConfirmed: true, frameTiming: { irregular: true, detail: 'x' } }).length, 1);
});

// ---------- analyzeSwing end-to-end on synthetic poses ----------
const MARKS = { takeaway: 0.2, top: 1.1, impact: 1.4 };
const box = { x0: 0.42, x1: 0.6, y0: 0.3, y1: 0.85 }; // pixels that change; lies inside every synthetic pose box
function swingInput({ view = 'dtl', vis = 0.95, impactLean = 100, takeawayLean = 100, topHands = 'high', impactHands = 'low', extra = null, thumbs, tiltJitter = 0, hipTopX = 500, targetSide = 'unknown' } = {}) {
  const mk = (opts, t, jitter = 0) => [-1, 0, 1].map((i) => frame([golfer({ ...opts, lean: opts.lean + (i === 1 ? 0 : i * jitter) }), ...(extra ? [extra] : [])], t + i * 0.033));
  return {
    marks: MARKS, duration: 3, view, targetSide,
    confirmations: { steadyCamera: true, normalSpeed: true },
    frames: {
      takeaway: mk({ view, vis, lean: takeawayLean, hands: 'low' }, MARKS.takeaway),
      top: mk({ view, vis, lean: 60, hands: topHands, hipX: hipTopX }, MARKS.top),
      impact: mk({ view, vis, lean: impactLean, hands: impactHands }, MARKS.impact, tiltJitter),
    },
    thumbs: thumbs || { takeaway: thumb(0, { personBox: box, personSeed: 0 }), top: thumb(0, { personBox: box, personSeed: 3 }), impact: thumb(0, { personBox: box, personSeed: 5 }) },
  };
}

test('analyzeSwing: good down-the-line swing passes and measures tilt change', () => {
  const r = analyzeSwing(swingInput({ takeawayLean: 150, impactLean: 100 }));
  assert.equal(r.status, 'ok', r.problems.join('\n'));
  near(r.dtl.takeawayMedian, Math.atan2(150, 250) * 180 / Math.PI, 1e-9);
  near(r.dtl.impactMedian, Math.atan2(100, 250) * 180 / Math.PI, 1e-9);
  assert.ok(r.dtl.change < -5);
  assert.equal(r.dtl.withheld, false);
  near(r.tempo.ratio, 3, 1e-9);
});

test('analyzeSwing: low confidence is rejected', () => {
  const r = analyzeSwing(swingInput({ vis: 0.55 }));
  assert.equal(r.status, 'needs-refilm');
  assert.match(r.problems.join(' '), /Low tracking confidence/);
});

test('analyzeSwing: two people in view is rejected', () => {
  const r = analyzeSwing(swingInput({ extra: golfer({ hipX: 200, lean: 0 }) }));
  assert.equal(r.status, 'needs-refilm');
  assert.match(r.problems.join(' '), /More than one person/);
});

test('analyzeSwing: tiny subject is rejected', () => {
  const inp = swingInput();
  for (const k of ['takeaway', 'top', 'impact']) inp.frames[k] = inp.frames[k].map((f) => ({ ...f, width: 4000, height: 4000 }));
  // same normalized pose in a 4000 px frame is still big; instead shrink the pose itself
  const tiny = swingInput();
  for (const k of ['takeaway', 'top', 'impact']) tiny.frames[k] = tiny.frames[k].map((f) => frame([golfer({ scale: 0.3, hands: k === 'top' ? 'high' : 'low' })], f.time));
  const r = analyzeSwing(tiny);
  assert.equal(r.status, 'needs-refilm');
  assert.match(r.problems.join(' '), /too small/);
});

test('analyzeSwing: hands not raised at top is rejected', () => {
  const r = analyzeSwing(swingInput({ topHands: 'low' }));
  assert.equal(r.status, 'needs-refilm');
  assert.match(r.problems.join(' '), /hands are not up near the shoulders/);
});

test('analyzeSwing: hands still high at impact is rejected', () => {
  const r = analyzeSwing(swingInput({ impactHands: 'high' }));
  assert.match(r.problems.join(' '), /hands are still high/);
});

test('analyzeSwing: still clip (identical frames) is rejected', () => {
  const same = thumb(7);
  const r = analyzeSwing(swingInput({ thumbs: { takeaway: same, top: same, impact: same } }));
  assert.match(r.problems.join(' '), /still clip/);
});

test('analyzeSwing: moving camera (background changes) is rejected', () => {
  const r = analyzeSwing(swingInput({ thumbs: { takeaway: thumb(0, { personBox: box }), top: thumb(60, { personBox: box, personSeed: 2 }), impact: thumb(120, { personBox: box, personSeed: 4 }) } }));
  assert.match(r.problems.join(' '), /camera probably moved/);
});

test('analyzeSwing: face-on clip analysed as down-the-line is rejected (and vice versa)', () => {
  const r = analyzeSwing({ ...swingInput({ view: 'faceon' }), view: 'dtl' });
  assert.match(r.problems.join(' '), /fits a face-on view/);
  const r2 = analyzeSwing({ ...swingInput({ view: 'dtl' }), view: 'faceon' });
  assert.match(r2.problems.join(' '), /fits a down-the-line view/);
});

test('analyzeSwing: tilt tip withheld when nearby estimates span > 10°', () => {
  const r = analyzeSwing(swingInput({ tiltJitter: 60 }));
  assert.ok(r.dtl.impactSpread > THRESHOLDS.maxTiltSpreadDeg);
  assert.equal(r.dtl.withheld, true);
});

test('analyzeSwing: face-on hip shift measured as % of stance width', () => {
  // stance 260 px; hip midpoint moves from 500 to 461 px => -39 px => 15%
  const r = analyzeSwing(swingInput({ view: 'faceon', hipTopX: 461, targetSide: 'right' }));
  assert.equal(r.status, 'ok', r.problems.join('\n'));
  near(r.faceOn.pct, -39 / 260 * 100, 1e-9);
  assert.equal(r.faceOn.direction.imageDir, 'left');
  assert.equal(r.faceOn.direction.relative, 'away-from-target');
});

test('analyzeSwing: invalid marks are reported', () => {
  const inp = swingInput(); inp.marks = { takeaway: 1.1, top: 0.2, impact: 1.4 };
  const r = analyzeSwing(inp);
  assert.equal(r.status, 'needs-refilm');
  assert.match(r.problems.join(' '), /Top is before takeaway/);
});

test('analyzeSwing: no pose detected is rejected', () => {
  const inp = swingInput();
  for (const k of ['takeaway', 'top', 'impact']) inp.frames[k] = inp.frames[k].map((f) => ({ ...f, poses: [] }));
  const r = analyzeSwing(inp);
  assert.match(r.problems.join(' '), /No golfer was detected/);
});
