// Video frame utilities: wait for seeks to finish, decode the actual frame, make thumbnails.
const MAX_DECODE_DIM = 1280;

export function waitForEvent(target, ok, { fail = 'error', timeout = 8000, message = 'Timed out' } = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error(message)); }, timeout);
    const onOk = (e) => { cleanup(); resolve(e); };
    const onFail = () => { cleanup(); reject(new Error(target.error ? mediaErrorText(target.error) : 'Video error')); };
    function cleanup() { clearTimeout(timer); target.removeEventListener(ok, onOk); target.removeEventListener(fail, onFail); }
    target.addEventListener(ok, onOk);
    target.addEventListener(fail, onFail);
  });
}

export function mediaErrorText(err) {
  switch (err && err.code) {
    case 1: return 'Loading was aborted.';
    case 2: return 'A network error interrupted loading.';
    case 3: return 'The browser could not decode this video (the file may be damaged or use an unsupported codec).';
    case 4: return 'This video format or codec is not supported by your browser. Export it as an H.264 MP4 or a VP9 WebM and try again.';
    default: return 'The video could not be loaded.';
  }
}

/** Some WebM files (e.g. from MediaRecorder) report Infinity duration until the end is seeked. */
export async function resolveDuration(video) {
  if (Number.isFinite(video.duration) && video.duration > 0) return video.duration;
  const p = waitForEvent(video, 'durationchange', { timeout: 5000, message: 'Could not read the clip length.' });
  video.currentTime = 1e7;
  await p.catch(() => {});
  const d = video.duration;
  video.currentTime = 0;
  await waitForEvent(video, 'seeked', { timeout: 5000 }).catch(() => {});
  return d;
}

function nextFramePresented(video, timeout) {
  if (!('requestVideoFrameCallback' in HTMLVideoElement.prototype)) return new Promise((r) => setTimeout(() => r(null), 60));
  return new Promise((resolve) => {
    let done = false;
    const id = video.requestVideoFrameCallback((_now, meta) => { if (!done) { done = true; resolve(meta); } });
    setTimeout(() => { if (!done) { done = true; video.cancelVideoFrameCallback(id); resolve(null); } }, timeout);
  });
}

/** Seek and WAIT until the seek has finished, then decode the frame into a canvas. */
export async function seekAndCapture(video, t) {
  const target = Math.max(0, Math.min(t, video.duration - 0.001));
  const presented = nextFramePresented(video, 400);
  if (Math.abs(video.currentTime - target) > 1e-6) {
    const seeked = waitForEvent(video, 'seeked', { timeout: 8000, message: `Seeking to ${target.toFixed(3)} s timed out.` });
    video.currentTime = target;
    await seeked;
  }
  const meta = await presented;
  if (video.readyState < 2) await waitForEvent(video, 'loadeddata', { timeout: 5000, message: 'Frame data not available.' });
  const vw = video.videoWidth; const vh = video.videoHeight;
  const scale = Math.min(1, MAX_DECODE_DIM / Math.max(vw, vh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vw * scale); canvas.height = Math.round(vh * scale);
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(video, 0, 0, canvas.width, canvas.height);
  return { requestedTime: t, time: target, mediaTime: meta ? meta.mediaTime : video.currentTime, width: vw, height: vh, canvas };
}

export function grayThumb(canvas, w = 96) {
  const h = Math.max(1, Math.round((canvas.height / canvas.width) * w));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) gray[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return { gray, w, h };
}

/**
 * Plays [start, end] muted at 1x and records the media timestamps of presented frames.
 * Returns the estimated frame interval and whether intervals look irregular.
 */
export async function probeFrameTiming(video, start, end, maxMs = 4000) {
  if (!('requestVideoFrameCallback' in HTMLVideoElement.prototype)) return null;
  await seekAndCapture(video, start);
  const times = [];
  const t0 = performance.now();
  await new Promise((resolve) => {
    const step = (_n, meta) => {
      times.push(meta.mediaTime);
      if (meta.mediaTime >= end || performance.now() - t0 > maxMs || video.ended) { resolve(); return; }
      video.requestVideoFrameCallback(step);
    };
    video.requestVideoFrameCallback(step);
    video.muted = true; video.playbackRate = 1;
    video.play().catch(() => resolve());
    setTimeout(resolve, maxMs + 200);
  });
  video.pause();
  const diffs = [];
  for (let i = 1; i < times.length; i++) { const d = times[i] - times[i - 1]; if (d > 0) diffs.push(d); }
  if (diffs.length < 5) return null;
  const sorted = [...diffs].sort((a, b) => a - b);
  const base = sorted[Math.floor(sorted.length / 4)]; // lower quartile ≈ true frame interval (playback may drop frames)
  const off = diffs.filter((d) => { const k = Math.max(1, Math.round(d / base)); return Math.abs(d - k * base) > 0.3 * base; });
  const irregular = off.length / diffs.length > 0.25;
  return { frameInterval: base, fps: 1 / base, samples: diffs.length, irregular, detail: `${off.length} of ${diffs.length} frame intervals are not multiples of ${(base * 1000).toFixed(1)} ms` };
}
