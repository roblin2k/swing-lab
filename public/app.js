// Swing Lab UI controller. All processing happens in this browser tab.
import {
  MARK_KEYS, MARK_LABELS, THRESHOLDS, computeTempo, validateMarks, tempoSensitivity, compareTempo,
  clipContentCheck, analyzeSwing, assessFrame,
} from './lib/metrics.js';
import { buildFeedback } from './lib/feedback.js';
import { SOURCES } from './lib/sources.js';
import { loadPoseLandmarker, detectPoses, drawFrameWithPose } from './lib/pose.js';
import { waitForEvent, resolveDuration, seekAndCapture, grayThumb, probeFrameTiming } from './lib/frames.js';

const $ = (id) => document.getElementById(id);
const player = $('player');
const analysisVideo = document.createElement('video');
analysisVideo.muted = true; analysisVideo.playsInline = true; analysisVideo.preload = 'auto';
analysisVideo.setAttribute('aria-hidden', 'true');
analysisVideo.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none;';
document.body.appendChild(analysisVideo);

const NEARBY = THRESHOLDS.nearbyOffsetSec;
const REF_KEY = 'swinglab.referenceTempo';
const state = {
  url: null, fileName: '', duration: NaN, frameStep: 1 / 30, clipTiming: null,
  marks: {}, estimate: null, token: 0, analysis: null, history: [], busy: false,
};

// ---------- helpers ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtT = (t) => (Number.isFinite(t) ? `${t.toFixed(3)} s` : '—');
const view = () => document.querySelector('input[name="view"]:checked').value;
const targetSide = () => $('targetSide').value;
const plainMarks = () => Object.fromEntries(MARK_KEYS.map((k) => [k, state.marks[k] ? state.marks[k].time : undefined]));
const confirmations = () => ({ steadyCamera: $('confirmSteady').checked, normalSpeed: $('confirmSpeed').checked });
function show(el, on = true) { (typeof el === 'string' ? $(el) : el).hidden = !on; }
function setMsg(id, html) { const el = $(id); el.innerHTML = html || ''; el.hidden = !html; }
function list(items) { return `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`; }
function sourceLinks(ids) { return ids.map((id) => `<a href="${SOURCES[id].url}" target="_blank" rel="noopener noreferrer">${esc(SOURCES[id].title)}</a>`).join('; '); }
function srcLabel(src) { return src === 'user' ? '<span class="badge user">You marked</span>' : '<span class="badge ai">AI estimate, accepted by you</span>'; }

// ---------- pose model ----------
let landmarkerPromise = null;
function getLandmarker() {
  if (!landmarkerPromise) {
    setModelStatus('Pose model: loading…', '');
    landmarkerPromise = loadPoseLandmarker().then((lm) => {
      setModelStatus('Pose model: ready (Pose Landmarker Lite, on-device)', 'ok');
      return lm;
    }, (err) => {
      landmarkerPromise = null;
      setModelStatus(`Pose model unavailable: ${err.message}`, 'bad');
      throw err;
    });
  }
  return landmarkerPromise;
}
function setModelStatus(text, cls) { const el = $('modelStatus'); el.textContent = text; el.className = `status ${cls}`; }

// ---------- clip loading ----------
function resetForNewClip() {
  state.token++;
  if (state.url) URL.revokeObjectURL(state.url);
  state.url = null; state.fileName = ''; state.duration = NaN; state.frameStep = 1 / 30; state.clipTiming = null;
  state.marks = {}; state.estimate = null; state.analysis = null; state.history = []; state.busy = false;
  for (const v of [player, analysisVideo]) { v.pause(); v.removeAttribute('src'); v.load(); }
  for (const id of ['frameGrid', 'checks', 'measures', 'tipBody', 'history', 'ticks', 'liveTempo', 'progress', 'clipInfo']) $(id).innerHTML = '';
  for (const id of ['clipError', 'clipWarn', 'markErrors', 'analyzeError', 'stale']) show(id, false);
  for (const id of ['mark', 'frames', 'results', 'tip']) show(id, false);
  $('confirmSteady').checked = false; $('confirmSpeed').checked = false;
  $('timeline').value = 0; $('timeReadout').textContent = '0.000 s'; $('playBtn').textContent = 'Play';
  $('estimateOut').textContent = 'Scans frames between your takeaway and impact marks for the highest hand position. It is only a suggestion until you accept it.';
  $('analyzeBtn').disabled = false;
  renderMarks();
}

async function loadClip(file) {
  resetForNewClip();
  const token = state.token;
  const fail = (msg) => { if (token === state.token) { setMsg('clipError', msg); show('mark', false); $('clipInfo').textContent = file.name; } };
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const isVideoType = /^video\/(mp4|webm|x-m4v)$/.test(file.type) || (!file.type && ['mp4', 'webm', 'm4v'].includes(ext)) || ['mp4', 'webm', 'm4v'].includes(ext);
  if (!isVideoType) return fail(`“${esc(file.name)}” is not an MP4 or WebM video. Choose a short MP4 or WebM clip of one swing.`);
  const mime = /^video\//.test(file.type) ? file.type : (ext === 'webm' ? 'video/webm' : 'video/mp4');
  if (player.canPlayType(mime) === '') return fail(`This browser cannot play ${esc(mime)} files. Try a current Chrome, Edge, Firefox or Safari, or export the clip as H.264 MP4.`);
  if (file.size === 0) return fail('The file is empty.');

  state.fileName = file.name;
  state.url = URL.createObjectURL(file); // local object URL: the file is read from disk, never uploaded
  $('clipInfo').textContent = `Opening ${file.name}…`;
  try {
    const a = waitForEvent(player, 'loadedmetadata', { timeout: 10000, message: 'The video took too long to open.' });
    const b = waitForEvent(analysisVideo, 'loadeddata', { timeout: 10000, message: 'The video frames could not be decoded.' });
    player.src = state.url; analysisVideo.src = state.url;
    await Promise.all([a, b]);
  } catch (err) {
    return fail(`${esc(err.message)} The file may be damaged or use a codec this browser does not support (try H.264 MP4 or VP9 WebM).`);
  }
  if (token !== state.token) return;
  if (!analysisVideo.videoWidth || !analysisVideo.videoHeight) return fail('This file has no video picture (audio only?).');
  const duration = await resolveDuration(analysisVideo);
  if (token !== state.token) return;
  if (!(duration > 0) || !Number.isFinite(duration)) return fail('Could not read the length of this clip.');
  if (duration > THRESHOLDS.maxClipSec) return fail(`This clip is ${duration.toFixed(1)} s long. Trim it to one swing (a few seconds) and try again.`);
  state.duration = duration;

  $('clipInfo').textContent = 'Checking the clip…';
  const samples = [];
  for (const f of [0.05, 0.3, 0.5, 0.7, 0.95]) {
    const fr = await seekAndCapture(analysisVideo, f * duration).catch(() => null);
    if (token !== state.token) return;
    if (fr) samples.push(grayThumb(fr.canvas));
  }
  const cc = clipContentCheck(samples);
  if (!cc.ok) return fail(cc.problems.map(esc).join(' '));

  const timing = await probeFrameTiming(analysisVideo, 0, Math.min(duration, 1.2), 2500).catch(() => null);
  if (token !== state.token) return;
  state.clipTiming = timing;
  if (timing && timing.frameInterval > 0.004 && timing.frameInterval < 0.2) state.frameStep = timing.frameInterval;

  const fpsText = timing ? `≈${Math.round(timing.fps)} fps` : 'frame rate unknown (using 1/30 s steps)';
  $('clipInfo').textContent = `${file.name} · ${duration.toFixed(2)} s · ${analysisVideo.videoWidth}×${analysisVideo.videoHeight} px · ${fpsText}`;
  const warns = [];
  if (duration > THRESHOLDS.longClipSec) warns.push(`This clip is ${duration.toFixed(1)} s long. A short clip of one swing is easier to mark.`);
  if (timing && timing.fps > 75) warns.push(`This clip runs at about ${Math.round(timing.fps)} fps. If it was filmed in slow motion, times will be stretched.`);
  if (warns.length) setMsg('clipWarn', list(warns));
  $('timeline').max = duration;
  $('timeline').step = Math.min(0.001, state.frameStep);
  show('mark', true);
  player.currentTime = 0;
  updateReadout();
  renderMarks();
  getLandmarker().catch(() => {});
}

// ---------- player controls ----------
function updateReadout() {
  const t = player.currentTime || 0;
  $('timeReadout').textContent = `${t.toFixed(3)} s · frame ≈ ${Math.round(t / state.frameStep)}`;
  if (document.activeElement !== $('timeline')) $('timeline').value = t;
}
let raf = 0;
function loop() { updateReadout(); if (!player.paused) raf = requestAnimationFrame(loop); }
player.addEventListener('play', () => { $('playBtn').textContent = 'Pause'; cancelAnimationFrame(raf); loop(); });
player.addEventListener('pause', () => { $('playBtn').textContent = 'Play'; updateReadout(); });
player.addEventListener('seeked', updateReadout);
player.addEventListener('ended', () => { $('playBtn').textContent = 'Play'; });
$('playBtn').addEventListener('click', () => {
  if (player.paused) { player.playbackRate = Number($('speed').value); player.play().catch(() => {}); } else player.pause();
});
$('speed').addEventListener('change', () => { player.playbackRate = Number($('speed').value); });
$('timeline').addEventListener('input', () => { player.pause(); player.currentTime = Number($('timeline').value); updateReadout(); });
document.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => {
  player.pause();
  const s = b.dataset.step;
  const d = s.endsWith('f') ? Number(s.slice(0, -1)) * state.frameStep : Number(s);
  player.currentTime = Math.max(0, Math.min(state.duration, player.currentTime + d));
}));
document.addEventListener('keydown', (e) => {
  if ($('mark').hidden || ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault(); player.pause();
    player.currentTime = Math.max(0, Math.min(state.duration, player.currentTime + (e.key === 'ArrowRight' ? 1 : -1) * state.frameStep));
  }
});

// ---------- marks ----------
document.querySelectorAll('.mark-row').forEach((row) => {
  const k = row.dataset.mark;
  row.querySelector('.set').addEventListener('click', () => { player.pause(); state.marks[k] = { time: player.currentTime, source: 'user' }; marksChanged(); });
  row.querySelector('.go').addEventListener('click', () => { if (state.marks[k]) { player.pause(); player.currentTime = state.marks[k].time; } });
  row.querySelector('.clear').addEventListener('click', () => { delete state.marks[k]; marksChanged(); });
});

function marksChanged() { renderMarks(); markStale(); }

function renderMarks() {
  document.querySelectorAll('.mark-row').forEach((row) => {
    const m = state.marks[row.dataset.mark];
    row.querySelector('.mark-time').textContent = m ? fmtT(m.time) : 'not set';
    row.querySelector('.mark-src').innerHTML = m ? srcLabel(m.source) : '';
    row.querySelector('.go').disabled = !m; row.querySelector('.clear').disabled = !m;
  });
  const ticks = $('ticks'); ticks.innerHTML = '';
  if (state.duration > 0) {
    for (const k of MARK_KEYS) {
      const m = state.marks[k]; if (!m) continue;
      const el = document.createElement('span'); el.className = `tick ${m.source === 'user' ? '' : 'ai'}`;
      el.style.left = `${(m.time / state.duration) * 100}%`; el.textContent = MARK_LABELS[k]; ticks.appendChild(el);
    }
    if (state.estimate) {
      const el = document.createElement('span'); el.className = 'tick ai';
      el.style.left = `${(state.estimate.time / state.duration) * 100}%`; el.textContent = 'AI top?'; ticks.appendChild(el);
    }
  }
  renderLiveTempo();
}

function renderLiveTempo() {
  const marks = plainMarks();
  const set = MARK_KEYS.filter((k) => Number.isFinite(marks[k]));
  if (!set.length) { $('liveTempo').innerHTML = '<span class="hint">Mark takeaway, top and impact to see the tempo calculation.</span>'; setMsg('markErrors', ''); return; }
  const v = validateMarks(marks, state.duration);
  setMsg('markErrors', set.length === 3 && !v.ok ? list(v.errors) : '');
  const t = v.tempo;
  if (!t.ok) { $('liveTempo').innerHTML = `<span class="hint">${set.length < 3 ? 'Waiting for all three marks.' : 'Fix the marks to compute tempo.'}</span>`; return; }
  const sens = tempoSensitivity(marks, state.frameStep);
  $('liveTempo').innerHTML = `
    <div class="formula">Backswing = top − takeaway = ${marks.top.toFixed(3)} − ${marks.takeaway.toFixed(3)} = ${t.backswing.toFixed(3)} s</div>
    <div class="formula">Downswing = impact − top = ${marks.impact.toFixed(3)} − ${marks.top.toFixed(3)} = ${t.downswing.toFixed(3)} s</div>
    <div class="formula"><strong>Tempo = ${t.backswing.toFixed(3)} ÷ ${t.downswing.toFixed(3)} = ${t.ratio.toFixed(2)}:1</strong> (video time)</div>
    ${sens ? `<div class="hint">Moving any one mark by one frame (±${Math.round(state.frameStep * 1000)} ms) gives ${sens.min.toFixed(2)}–${sens.max.toFixed(2)}:1.</div>` : ''}`;
}

function markStale() {
  const a = state.analysis;
  const stale = !!a && (MARK_KEYS.some((k) => a.marks[k] !== plainMarks()[k]) || a.view !== view() || a.targetSide !== targetSide() ||
    a.confirm.steadyCamera !== confirmations().steadyCamera || a.confirm.normalSpeed !== confirmations().normalSpeed);
  show('stale', stale);
  if (a) $('tipBody').classList.toggle('is-stale', stale);
  if (a && stale) $('tipBody').querySelector('.stale-note')?.removeAttribute('hidden');
  if (a && !stale) $('tipBody').querySelector('.stale-note')?.setAttribute('hidden', '');
}

// ---------- AI estimate of the top ----------
$('estimateTop').addEventListener('click', async () => {
  if (state.busy) return;
  const m = plainMarks();
  if (!Number.isFinite(m.takeaway)) { $('estimateOut').textContent = 'Mark the takeaway first (and ideally impact), then ask for an estimate.'; return; }
  const token = state.token;
  const start = m.takeaway;
  const end = Number.isFinite(m.impact) && m.impact > start ? m.impact : Math.min(state.duration, start + 2.5);
  let lm;
  try { lm = await getLandmarker(); } catch (err) { $('estimateOut').textContent = err.message; return; }
  state.busy = true; $('estimateTop').disabled = true;
  const step = Math.max(state.frameStep, (end - start) / 90);
  let best = null; let scanned = 0;
  try {
    for (let t = start + step; t < end; t += step) {
      const f = await seekAndCapture(analysisVideo, t);
      if (token !== state.token) return;
      f.poses = detectPoses(lm, f.canvas);
      const a = assessFrame(f);
      scanned++;
      $('estimateOut').textContent = `Scanning… ${scanned} frames`;
      if (a.primary && Number.isFinite(a.primary.handsY) && (!best || a.primary.handsY < best.handsY)) best = { time: f.time, handsY: a.primary.handsY };
    }
  } catch (err) {
    $('estimateOut').textContent = `Estimate failed: ${err.message}`; return;
  } finally { if (token === state.token) { state.busy = false; $('estimateTop').disabled = false; } }
  if (!best) { state.estimate = null; $('estimateOut').textContent = `No estimate: the hands were not tracked clearly in ${scanned} scanned frames. Mark the top yourself.`; renderMarks(); return; }
  state.estimate = { time: best.time, source: 'ai' };
  $('estimateOut').innerHTML = `<span class="badge ai">AI estimate</span> top ≈ <strong>${fmtT(best.time)}</strong> (highest hands in ${scanned} frames). Not used until you accept it. <button type="button" id="goEst" class="secondary">Go to</button> <button type="button" id="acceptEst" class="secondary">Accept as top</button>`;
  $('goEst').addEventListener('click', () => { player.pause(); player.currentTime = best.time; });
  $('acceptEst').addEventListener('click', () => { state.marks.top = { time: best.time, source: 'ai-accepted' }; state.estimate = null; $('estimateOut').textContent = 'Accepted. You can still move it with “Mark here”.'; marksChanged(); });
  renderMarks();
});

// ---------- analysis ----------
$('analyzeBtn').addEventListener('click', analyze);

async function analyze() {
  if (state.busy) return;
  const token = state.token;
  const marks = plainMarks();
  const v = validateMarks(marks, state.duration);
  setMsg('analyzeError', '');
  if (!v.ok) { setMsg('markErrors', list(v.errors)); return; }
  let lm;
  try { lm = await getLandmarker(); } catch (err) { setMsg('analyzeError', esc(err.message)); return; }
  state.busy = true; $('analyzeBtn').disabled = true;
  const frames = {};
  try {
    let n = 0;
    for (const k of MARK_KEYS) {
      frames[k] = [];
      for (const off of [-NEARBY, 0, NEARBY]) {
        $('progress').textContent = `Decoding and tracking frame ${++n} of 9…`;
        const f = await seekAndCapture(analysisVideo, marks[k] + off);
        if (token !== state.token) return;
        f.poses = detectPoses(lm, f.canvas);
        frames[k].push(f);
      }
    }
    $('progress').textContent = 'Checking frame timing…';
    const timing = await probeFrameTiming(analysisVideo, Math.max(0, marks.takeaway - 0.1), Math.min(state.duration, marks.impact + 0.1), 4000).catch(() => null);
    if (token !== state.token) return;
    const thumbs = Object.fromEntries(MARK_KEYS.map((k) => [k, grayThumb(frames[k][1].canvas)]));
    const confirm = confirmations();
    const report = analyzeSwing({ marks, frames, view: view(), targetSide: targetSide(), confirmations: confirm, frameTiming: timing, thumbs, duration: state.duration });
    const reference = Number($('refTempo').value) || undefined;
    const feedback = buildFeedback(report, { targetSide: targetSide(), confirmations: confirm, referenceTempo: reference });
    state.analysis = { marks, frames, report, feedback, timing, view: view(), targetSide: targetSide(), confirm };
    state.history.push(summarize(state.history.length + 1, marks, report));
    $('progress').textContent = `Analysed ${state.fileName} with real pose detections on 9 decoded frames.`;
    renderFrames(); renderResults(); renderTip(); markStale();
    show('frames', true); show('results', true); show('tip', true);
  } catch (err) {
    if (token === state.token) setMsg('analyzeError', `Analysis failed: ${esc(err.message)}`);
  } finally {
    if (token === state.token) { state.busy = false; $('analyzeBtn').disabled = false; }
  }
}

function summarize(n, marks, r) {
  return {
    n, marks: { ...marks }, status: r.status, tempo: r.tempo.ok ? r.tempo.ratio : NaN,
    tiltChange: r.dtl ? r.dtl.change : NaN, hipPct: r.faceOn && r.faceOn.ok ? r.faceOn.pct : NaN, view: r.view,
  };
}

// ---------- rendering ----------
function renderFrames() {
  const { frames, report } = state.analysis;
  const grid = $('frameGrid'); grid.innerHTML = '';
  for (const k of MARK_KEYS) {
    const pm = report.perMark[k];
    const col = document.createElement('div'); col.className = 'frame-col';
    const src = state.marks[k] ? state.marks[k].source : 'user';
    col.innerHTML = `<h3>${MARK_LABELS[k]} · ${fmtT(state.analysis.marks[k])}</h3><div class="hint">${srcLabel(src)} · decoded frame timestamp ${fmtT(frames[k][1].mediaTime)}</div>`;
    const main = document.createElement('canvas'); main.setAttribute('aria-label', `${MARK_LABELS[k]} frame with detected joints`);
    drawFrameWithPose(main, frames[k][1], { showTilt: report.view === 'dtl', primaryIndex: pm.assessed[1].primaryIndex, label: `${MARK_LABELS[k]} ${frames[k][1].time.toFixed(3)} s` });
    col.appendChild(main);
    const nb = document.createElement('div'); nb.className = 'neighbours';
    [0, 2].forEach((i) => {
      const fig = document.createElement('figure'); const c = document.createElement('canvas');
      drawFrameWithPose(c, frames[k][i], { primaryIndex: pm.assessed[i].primaryIndex });
      fig.appendChild(c);
      const a = pm.assessed[i];
      fig.insertAdjacentHTML('beforeend', `<figcaption>${i === 0 ? '−' : '+'}${Math.round(NEARBY * 1000)} ms (${frames[k][i].time.toFixed(3)} s): ${a.primary ? (a.primary.requiredOk ? 'key joints ≥ 0.60' : 'low confidence') : 'no pose'}${a.personCount > 1 ? ', 2 people' : ''}</figcaption>`);
      nb.appendChild(fig);
    });
    col.appendChild(nb);
    const p = pm.primary || (pm.assessed[1] && pm.assessed[1].primary);
    const vis = p ? `Lowest key-joint visibility: ${Math.min(...['nose', 'leftShoulder', 'rightShoulder', 'leftHip', 'rightHip', 'leftAnkle', 'rightAnkle'].map((n) => p.px[n].visibility)).toFixed(2)}` : '';
    col.insertAdjacentHTML('beforeend', `<p>${pm.usable ? '<span class="ok-text">Usable</span>' : `<span class="bad-text">Not usable:</span> ${esc(pm.reasons.join(' '))}`}<br><span class="hint">${vis}</span></p>`);
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'secondary'; btn.textContent = `Re-mark ${MARK_LABELS[k].toLowerCase()}`;
    btn.addEventListener('click', () => { player.pause(); player.currentTime = state.analysis.marks[k]; $('mark').scrollIntoView({ behavior: 'smooth' }); });
    col.appendChild(btn);
    grid.appendChild(col);
  }
}

function passCell(pass) { return pass === true ? '<span class="ok-text">Pass</span>' : pass === false ? '<span class="bad-text">Fail</span>' : '<span class="warn-text">Can’t tell</span>'; }

function renderResults() {
  const { report, marks, timing } = state.analysis;
  $('checks').innerHTML = `<h3>Quality checks</h3><table><thead><tr><th>Check</th><th>Result</th><th>Detail</th></tr></thead><tbody>${
    report.checks.map((c) => `<tr><td>${esc(c.label)}</td><td>${passCell(c.pass)}</td><td>${esc(c.detail)}</td></tr>`).join('')}</tbody></table>
    ${report.warnings.length ? `<div class="warn"><strong>Flags</strong>${list(report.warnings)}</div>` : ''}`;
  let html = '<h3>Tempo (video time)</h3>';
  const t = report.tempo;
  if (t.ok) {
    const ref = Number($('refTempo').value);
    const cmp = compareTempo(t.ratio, ref);
    html += `<table><tbody>
      <tr><th>Backswing</th><td class="formula">top − takeaway = ${marks.top.toFixed(3)} − ${marks.takeaway.toFixed(3)} = ${t.backswing.toFixed(3)} s</td></tr>
      <tr><th>Downswing</th><td class="formula">impact − top = ${marks.impact.toFixed(3)} − ${marks.top.toFixed(3)} = ${t.downswing.toFixed(3)} s</td></tr>
      <tr><th>Tempo</th><td class="formula">${t.backswing.toFixed(3)} ÷ ${t.downswing.toFixed(3)} = <strong>${t.ratio.toFixed(2)}:1</strong></td></tr>
      <tr><th>Frame timing</th><td>${timing ? `≈${Math.round(timing.fps)} fps; ${timing.irregular ? '<span class="warn-text">irregular</span>' : 'regular'} (${esc(timing.detail)})` : 'could not be measured'}</td></tr>
      <tr><th>Your reference</th><td>${cmp ? `${ref.toFixed(2)}:1 → this swing is ${cmp.diff >= 0 ? '+' : ''}${cmp.diff.toFixed(2)} (${cmp.pct >= 0 ? '+' : ''}${cmp.pct.toFixed(0)}%)` : 'none saved yet'}</td></tr>
    </tbody></table>`;
  } else html += `<div class="error">${list(t.errors)}</div>`;

  if (report.view === 'dtl') {
    html += '<h3>Torso tilt from vertical (down the line)</h3><p class="formula">tilt = atan2(|shoulderMidX − hipMidX|, hipMidY − shoulderMidY), image y grows downward</p>';
    if (report.dtl) {
      const d = report.dtl;
      const row = (k, tilts, med, spr) => `<tr><th>${MARK_LABELS[k]}</th><td>${tilts.map((x) => `${x.toFixed(1)}°`).join(', ') || '—'}</td><td>${med.toFixed(1)}°</td><td>${spr.toFixed(1)}°${spr > THRESHOLDS.maxTiltSpreadDeg ? ' <span class="bad-text">(> 10°)</span>' : ''}</td></tr>`;
      html += `<table><thead><tr><th>Mark</th><th>Usable frames (−33 ms, mark, +33 ms)</th><th>Median</th><th>Spread</th></tr></thead><tbody>
        ${row('takeaway', d.takeawayTilts, d.takeawayMedian, d.takeawaySpread)}${row('impact', d.impactTilts, d.impactMedian, d.impactSpread)}
        <tr><th>Change</th><td colspan="3"><strong>${d.change >= 0 ? '+' : ''}${d.change.toFixed(1)}°</strong> (impact − takeaway; negative = more upright near impact)${d.withheld ? ' · <span class="bad-text">tip withheld</span>' : ''}</td></tr></tbody></table>`;
    } else html += '<p class="hint">Not available: the takeaway and impact frames did not pass the tracking checks.</p>';
  } else {
    html += '<h3>Hip shift, takeaway → top (face-on)</h3><p class="formula">shift % = (hipMidX at top − hipMidX at takeaway) ÷ ankle separation at takeaway (px) × 100</p>';
    const f = report.faceOn;
    if (f && f.ok) {
      const rel = { 'toward-target': 'toward the target', 'away-from-target': 'away from the target', unknown: 'target side not chosen', none: '—' }[f.direction.relative];
      html += `<table><tbody>
        <tr><th>Hip midpoint x</th><td>${f.startHipX.toFixed(0)} px → ${f.topHipX.toFixed(0)} px (medians)</td></tr>
        <tr><th>Stance width</th><td>${f.stancePx.toFixed(0)} px between ankles at takeaway</td></tr>
        <tr><th>Shift</th><td><strong>${Math.abs(f.signedPx).toFixed(0)} px = ${f.absPct.toFixed(1)}% of stance width</strong>, toward the ${f.direction.imageDir} of the image (${esc(rel)})</td></tr>
        <tr><th>Meaning</th><td>Visible sideways movement of the hips in the picture. It is not foot pressure or weight transfer, which a camera cannot measure.</td></tr></tbody></table>`;
    } else html += `<p class="hint">${f && f.error ? esc(f.error) : 'Not available: the takeaway and top frames did not pass the tracking checks.'}</p>`;
  }
  $('measures').innerHTML = html;
  renderHistory();
}

function renderHistory() {
  if (!state.history.length) { $('history').innerHTML = ''; return; }
  $('history').innerHTML = `<h3>Runs on this clip (how your marks change the numbers)</h3><table><thead><tr><th>#</th><th>Takeaway</th><th>Top</th><th>Impact</th><th>Tempo</th><th>${view() === 'dtl' ? 'Tilt change' : 'Hip shift'}</th><th>Status</th></tr></thead><tbody>${
    state.history.map((h) => `<tr><td>${h.n}</td><td>${fmtT(h.marks.takeaway)}</td><td>${fmtT(h.marks.top)}</td><td>${fmtT(h.marks.impact)}</td><td>${Number.isFinite(h.tempo) ? `${h.tempo.toFixed(2)}:1` : '—'}</td><td>${h.view === 'dtl' ? (Number.isFinite(h.tiltChange) ? `${h.tiltChange.toFixed(1)}°` : '—') : (Number.isFinite(h.hipPct) ? `${h.hipPct.toFixed(1)}%` : '—')}</td><td>${h.status === 'ok' ? 'passed checks' : 'needs refilm/re-mark'}</td></tr>`).join('')}</tbody></table>`;
}

function renderTip() {
  const { feedback: fb, frames, report } = state.analysis;
  const body = $('tipBody');
  let html = '<p class="warn stale-note" hidden>Your settings or marks changed. Analyze again before using this.</p>';
  html += `<h3>${esc(fb.title)}</h3>`;
  if (fb.preface) html += `<p>${esc(fb.preface)}</p>`;
  if (fb.measurement) html += `<p><strong>Measurement:</strong> ${esc(fb.measurement)}</p>`;
  if (fb.problems && fb.problems.length) html += `<div class="error"><strong>What to fix in the clip</strong>${list(fb.problems)}</div>`;
  if (fb.frames) html += '<div class="tip-frames" id="tipFrames"></div>';
  if (fb.explanations && fb.explanations.length) html += `<h3>What might explain it</h3>${list(fb.explanations)}`;
  if (fb.cue) html += `<div class="cue"><strong>Try this:</strong> ${esc(fb.cue.text)}<br><span class="hint">Coaching source: ${sourceLinks(fb.cue.sources)}</span></div>`;
  if (fb.nextCheck) html += `<p><strong>Check on your next swing:</strong> ${esc(fb.nextCheck)}</p>`;
  html += `<details><summary>Limits of this measurement</summary>${list(fb.caveats)}</details>`;
  body.innerHTML = html;
  if (fb.frames) {
    const wrap = $('tipFrames');
    for (const k of fb.frames) {
      const fig = document.createElement('figure'); const c = document.createElement('canvas');
      const pm = report.perMark[k];
      drawFrameWithPose(c, frames[k][1], { showTilt: report.view === 'dtl', primaryIndex: pm.assessed[1].primaryIndex, label: MARK_LABELS[k] });
      fig.appendChild(c);
      const p = pm.assessed[1].primary;
      const cap = report.view === 'dtl' && p ? `tilt ${p.tilt.toFixed(1)}° in this frame` : p ? `hip midpoint x = ${p.hipMid.x.toFixed(0)} px` : '';
      fig.insertAdjacentHTML('beforeend', `<figcaption>${MARK_LABELS[k]} at ${frames[k][1].time.toFixed(3)} s · ${esc(cap)}</figcaption>`);
      wrap.appendChild(fig);
    }
  }
}

function renderSources() {
  const groups = { coaching: 'Coaching ideas', technical: 'Technical (pose tracking)' };
  $('sourceList').innerHTML = Object.entries(groups).map(([kind, label]) => `<h3>${label}</h3><ul class="src-list">${
    Object.values(SOURCES).filter((s) => s.kind === kind).map((s) => `<li><a href="${s.url}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a><span class="src-kind ${kind}">${kind}</span><br><span class="hint">${esc(s.supports)}</span></li>`).join('')}</ul>`).join('');
}

// ---------- settings ----------
document.querySelectorAll('input[name="view"]').forEach((r) => r.addEventListener('change', () => {
  show('guide-dtl', view() === 'dtl'); show('guide-faceon', view() === 'faceon'); markStale();
}));
$('targetSide').addEventListener('change', markStale);
$('confirmSteady').addEventListener('change', markStale);
$('confirmSpeed').addEventListener('change', markStale);
$('fileInput').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (f) loadClip(f); });

try { const saved = localStorage.getItem(REF_KEY); if (saved && Number(saved) > 0) $('refTempo').value = Number(saved).toFixed(2); } catch { /* storage unavailable */ }
$('refTempo').addEventListener('change', () => {
  const v = Number($('refTempo').value);
  try { if (v > 0) localStorage.setItem(REF_KEY, String(v)); else localStorage.removeItem(REF_KEY); } catch { /* ignore */ }
});
$('saveRef').addEventListener('click', () => {
  const a = state.analysis;
  if (!a || !a.report.tempo.ok) return;
  $('refTempo').value = a.report.tempo.ratio.toFixed(2);
  $('refTempo').dispatchEvent(new Event('change'));
});

renderSources();
renderMarks();
getLandmarker().catch(() => {});
window.addEventListener('pagehide', () => { if (state.url) URL.revokeObjectURL(state.url); });
