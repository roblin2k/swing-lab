import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFeedback, ALWAYS_CAVEATS } from '../../public/lib/feedback.js';
import { computeTempo } from '../../public/lib/metrics.js';

const tempo = computeTempo({ takeaway: 0, top: 0.9, impact: 1.2 });
const confirmed = { steadyCamera: true, normalSpeed: true };
const BANNED = /club ?face|club path|ball flight|mph|swing speed|injur|guarantee|will fix|3D rotation|force/i;

function dtlReport(change, withheld = false) {
  return { status: 'ok', view: 'dtl', problems: [], warnings: [], tempo,
    dtl: { takeawayMedian: 35, impactMedian: 35 + change, change, takeawaySpread: 2, impactSpread: withheld ? 14 : 3, withheld, withheldReason: withheld ? 'spread' : null } };
}

test('no tip when the clip failed quality checks', () => {
  const fb = buildFeedback({ status: 'needs-refilm', problems: ['Low tracking confidence'], tempo }, { confirmations: confirmed });
  assert.equal(fb.kind, 'refilm');
  assert.equal(fb.cue, undefined);
  assert.deepEqual(fb.problems, ['Low tracking confidence']);
});

test('no tip until camera and speed are confirmed', () => {
  assert.equal(buildFeedback(dtlReport(-8), { confirmations: { steadyCamera: true, normalSpeed: false } }).kind, 'confirm');
});

test('upright near impact: tip with two frames, explanations, one sourced cue, next check', () => {
  const fb = buildFeedback(dtlReport(-8), { confirmations: confirmed });
  assert.equal(fb.kind, 'tip');
  assert.deepEqual(fb.frames, ['takeaway', 'impact']);
  assert.match(fb.explanations[0], /overlay/);
  assert.match(fb.explanations[1], /camera/i);
  assert.ok(fb.cue.sources.includes('tpiEarlyExtension'));
  assert.match(fb.nextCheck, /three slow half swings/);
  assert.deepEqual(fb.caveats, [...ALWAYS_CAVEATS]);
});

test('withheld tilt (spread > 10°) gives a refilm request, not a tip', () => {
  const fb = buildFeedback(dtlReport(-8, true), { confirmations: confirmed });
  assert.equal(fb.kind, 'refilm');
  assert.equal(fb.cue, undefined);
});

test('posture held falls back to tempo comparison', () => {
  const fb = buildFeedback(dtlReport(-2), { confirmations: confirmed, referenceTempo: 3.0 });
  assert.equal(fb.kind, 'tempo');
  assert.match(fb.title, /close to your well-struck reference/);
  assert.match(fb.preface, /no clear posture change/);
  const fb2 = buildFeedback(dtlReport(-2), { confirmations: confirmed, referenceTempo: 2.0 });
  assert.match(fb2.title, /differs/);
  assert.ok(fb2.cue.sources.includes('pgaTempo'));
});

test('face-on: direction not interpreted until target side chosen', () => {
  const report = { status: 'ok', view: 'faceon', problems: [], warnings: [], tempo,
    faceOn: { ok: true, signedPx: -40, pct: -20, absPct: 20, stancePx: 200, direction: { imageDir: 'left', relative: 'unknown' } } };
  assert.equal(buildFeedback(report, { confirmations: confirmed }).kind, 'need-target');
  report.faceOn.direction.relative = 'away-from-target';
  const fb = buildFeedback(report, { confirmations: confirmed });
  assert.equal(fb.kind, 'tip');
  assert.match(fb.measurement, /not foot pressure/);
  assert.deepEqual(fb.frames, ['takeaway', 'top']);
});

test('feedback text never claims things one 2D camera cannot show', () => {
  const reports = [dtlReport(-8), dtlReport(8), dtlReport(0)];
  for (const r of reports) {
    const fb = buildFeedback(r, { confirmations: confirmed });
    const text = [fb.title, fb.measurement, ...(fb.explanations || []), fb.cue ? fb.cue.text : '', fb.nextCheck].join(' ');
    assert.doesNotMatch(text, BANNED);
  }
});
