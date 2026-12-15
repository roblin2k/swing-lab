// Turns a measured report into ONE thing to try, or a request to refilm.
// Every tip is tied to a measurement from the clip and to the two frames that show it.
// Pure function: no DOM, unit-tested.
import { THRESHOLDS, compareTempo, round } from './metrics.js';

export const ALWAYS_CAVEATS = Object.freeze([
  'This is one 2D camera. Angles change with camera height, distance and aim, and the pose model can misplace joints (especially hips under loose clothing or when the arms cross the body).',
  'Some change between address and impact is normal motion. Compare three slow half swings filmed from the same spot before drawing conclusions.',
  'Swing Lab does not measure clubface angle, club path, ball flight, speed, exact 3D rotation, force or foot pressure, and it cannot assess injury risk or promise a fix.',
]);

function fmtDeg(n) { return `${round(n, 1).toFixed(1)}°`; }
function fmtRatio(n) { return `${round(n, 2).toFixed(2)}:1`; }

export function buildFeedback(report, { targetSide, confirmations = {}, referenceTempo } = {}) {
  const caveats = [...ALWAYS_CAVEATS];
  if (!report) return null;

  if (report.status !== 'ok') {
    return {
      kind: 'refilm', title: 'Not enough reliable evidence yet', caveats,
      measurement: 'No tip is given because the clip did not pass the quality checks.',
      problems: report.problems,
      nextCheck: 'Refilm one full swing: camera fixed on a tripod at hand height, good light, normal speed, only you in view, and your head, hands and feet inside the frame for the whole swing. Then mark the three moments again.',
    };
  }
  if (!confirmations.steadyCamera || !confirmations.normalSpeed) {
    return {
      kind: 'confirm', title: 'Confirm how the clip was filmed', caveats,
      measurement: 'Measurements are shown below, but a tip is held back until you confirm the camera was fixed and the clip plays at constant, normal speed.',
      problems: [], nextCheck: 'Tick both filming confirmations above, then press Analyze again.',
    };
  }

  const tempoItem = () => tempoFeedback(report, referenceTempo, caveats);

  if (report.view === 'dtl') {
    const d = report.dtl;
    if (!d) return tempoItem();
    if (d.withheld) {
      return {
        kind: 'refilm', title: 'Torso-tilt tip withheld', caveats, problems: [d.withheldReason],
        measurement: `Takeaway tilt ${fmtDeg(d.takeawayMedian)} (spread ${fmtDeg(d.takeawaySpread)}), impact tilt ${fmtDeg(d.impactMedian)} (spread ${fmtDeg(d.impactSpread)}).`,
        frames: ['takeaway', 'impact'],
        nextCheck: 'Refilm down the line with the camera at hand height, on a line parallel to the target line through your hands, in brighter light and with clothing that shows your hips. Keep the whole body in frame.',
      };
    }
    const measurement = `Torso tilt from vertical: ${fmtDeg(d.takeawayMedian)} at takeaway → ${fmtDeg(d.impactMedian)} near impact (change ${d.change >= 0 ? '+' : ''}${fmtDeg(d.change)}). Medians of the marked frame and its neighbours.`;
    if (d.change <= -THRESHOLDS.tiltNotableDeg) {
      return {
        kind: 'tip', title: 'You appear more upright near impact than at takeaway', measurement, caveats,
        frames: ['takeaway', 'impact'],
        explanations: [
          'Check the measurement first: look at the overlay on the two frames. Are the hip and shoulder dots really on your hips and shoulders?',
          'Camera: if the camera was not at hand height and on a line parallel to the target line, the tilt angles shift. Check the camera position before reading anything into the change.',
          'Swing: coaches describe "standing up" through impact as losing address posture, often together with the hips moving toward the ball (TPI calls this early extension). One clip cannot tell these apart from camera or tracking effects.',
        ],
        cue: {
          text: 'Set up with a chair or vertical alignment stick just touching your backside. Make slow half swings and try to keep light contact through the strike, so your posture stays closer to address.',
          sources: ['tpiEarlyExtension', 'titleistEarlyExtension'],
        },
        nextCheck: 'Without moving the camera, film three slow half swings with this cue and compare the takeaway and impact tilt for each. If the change keeps showing in all three with good overlays, it is more likely a real pattern.',
      };
    }
    if (d.change >= THRESHOLDS.tiltNotableDeg) {
      return {
        kind: 'check', title: 'Your torso tilt increases near impact', measurement, caveats,
        frames: ['takeaway', 'impact'],
        explanations: [
          'This is less common than standing up. First check the overlay: a hip dot placed too low or too far forward inflates the angle.',
          'Camera height and aim change this angle; a camera below hand height or angled toward the ball can exaggerate forward bend.',
        ],
        cue: null,
        nextCheck: 'Before practising anything, refilm three slow half swings from the same tripod position at hand height and see whether the increase repeats with clean overlays.',
      };
    }
    const t = tempoItem();
    t.preface = `${measurement} That is within ±${THRESHOLDS.tiltNotableDeg}°, so this clip shows no clear posture change to work on.`;
    return t;
  }

  if (report.view === 'faceon') {
    const f = report.faceOn;
    if (!f || !f.ok) return tempoItem();
    const imageWord = f.direction.imageDir === 'none' ? 'not at all' : `toward the ${f.direction.imageDir} of the image`;
    const measurement = `Hip midpoint moved ${round(Math.abs(f.signedPx), 0)} px ${imageWord} from takeaway to top = ${round(f.absPct, 1).toFixed(1)}% of your starting stance width (${round(f.stancePx, 0)} px between the ankles). This is visible movement of the hips in the picture, not foot pressure or weight shift.`;
    if (f.direction.relative === 'unknown') {
      return {
        kind: 'need-target', title: 'Which way is the target?', measurement, caveats, frames: ['takeaway', 'top'],
        problems: [], nextCheck: 'Choose the target side above (left or right of the screen) and press Analyze again so the direction can be interpreted.',
      };
    }
    if (f.absPct >= THRESHOLDS.hipShiftNotablePct && f.direction.relative === 'away-from-target') {
      return {
        kind: 'tip', title: 'Your hips moved notably away from the target in the backswing', measurement, caveats,
        frames: ['takeaway', 'top'],
        explanations: [
          `Swing Lab calls more than ${THRESHOLDS.hipShiftNotablePct}% of stance width "notable". That number is this app's heuristic, not a coaching standard; some movement away from the target is normal.`,
          'TPI describes a "sway" as excessive lateral lower-body movement away from the target in the backswing, and links it with limited trail-hip rotation.',
          'Camera: if the camera was not square to you, or moved, sideways movement can be exaggerated. Check the overlay on both frames.',
        ],
        cue: {
          text: 'Try MyTPI’s Tree Trunk drill idea: make slow half backswings feeling your trail leg stay stable like a post while the hips turn, rather than sliding sideways.',
          sources: ['tpiSway', 'tpiTreeTrunk', 'tpiEliminateSway'],
        },
        nextCheck: 'From the same face-on spot, film three slow half swings and compare the hip shift percentage. Look for a smaller, consistent number with clean overlays.',
      };
    }
    if (f.absPct >= THRESHOLDS.hipShiftNotablePct && f.direction.relative === 'toward-target') {
      return {
        kind: 'check', title: 'Your hips moved toward the target during the backswing', measurement, caveats,
        frames: ['takeaway', 'top'],
        explanations: [
          'First confirm the target side you chose is correct and that the overlay sits on your hips in both frames.',
          'If both are right, this is unusual in a backswing; a coach watching in person is the best next step. One 2D clip is not enough to say why.',
        ],
        cue: null,
        nextCheck: 'Refilm three slow half swings face-on from the same spot and check whether the direction and size repeat.',
      };
    }
    const t = tempoItem();
    t.preface = `${measurement} That is under ${THRESHOLDS.hipShiftNotablePct}% of stance width, so this clip shows no notable sideways hip movement.`;
    return t;
  }
  return tempoItem();
}

function tempoFeedback(report, referenceTempo, caveats) {
  const t = report.tempo;
  if (!t || !t.ok) return { kind: 'refilm', title: 'Tempo unavailable', caveats, problems: t ? t.errors : [], measurement: '', nextCheck: 'Fix the marks and analyse again.' };
  const measurement = `Tempo ${fmtRatio(t.ratio)} (backswing ${t.backswing.toFixed(3)} s ÷ downswing ${t.downswing.toFixed(3)} s, video time).`;
  const cmp = compareTempo(t.ratio, referenceTempo);
  if (!cmp) {
    return {
      kind: 'tempo', title: 'Compare tempo with a shot you struck well', measurement, caveats, frames: ['takeaway', 'top'],
      explanations: ['Tempo is personal. Around 3:1 is often quoted for good players, but players vary, so your own well-struck shot is the better reference.'],
      cue: { text: 'Film a shot you strike well from the same spot, measure its tempo here, and save it as your reference. Then compare each new swing to it.', sources: ['pgaTempo'] },
      nextCheck: 'Analyse a well-struck shot and press “Save as my well-struck reference”.',
    };
  }
  const close = Math.abs(cmp.pct) < 15;
  return {
    kind: 'tempo', title: close ? 'Your tempo is close to your well-struck reference' : `Your tempo differs from your well-struck reference by ${Math.abs(round(cmp.pct, 0))}%`,
    measurement: `${measurement} Your reference: ${fmtRatio(referenceTempo)}.`, caveats, frames: ['takeaway', 'top'],
    explanations: close ? ['Nothing in this clip stands out against your own reference.'] : [
      cmp.diff > 0 ? 'The backswing took relatively longer (or the downswing relatively shorter) than in your reference.' : 'The backswing was relatively quicker (or the downswing relatively longer) than in your reference.',
      'A mark that is one frame off changes the ratio; see the sensitivity line under the tempo.',
    ],
    cue: close ? null : { text: 'Before the next swing, rehearse the rhythm of your good shot with a few slow practice swings, keeping the same backswing-to-downswing timing rather than swinging harder.', sources: ['pgaTempo'] },
    nextCheck: 'Film three more swings from the same spot and see whether the tempo stays within about 15% of your reference.',
  };
}
