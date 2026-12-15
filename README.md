# Swing Lab

Open a video of one golf swing, mark three moments, and get measurements of that clip
(tempo, torso tilt down the line, or hip shift face-on) plus at most one practice cue,
given only when the evidence passes quality checks. Pose tracking is MediaPipe Pose
Landmarker Lite, running on-device in the browser. Clips are opened as local object URLs.
Nothing is uploaded: the server has no upload endpoint, and a Content-Security-Policy
limits the page to talking to its own local server.

## Requirements
- Node.js 18.17 or later (tested with Node 22), npm, and `tar` (built into macOS, Linux and Windows 10+).
- A current Chrome, Edge, Firefox or Safari.
- For the browser tests only: Playwright with Chromium (`npm i -D playwright && npx playwright install chromium`), and ffmpeg.

## Install, run, test
```bash
cd swing-lab
npm run setup      # downloads @mediapipe/tasks-vision@1.3.0 (npm registry, integrity-checked)
                   # and pose_landmarker_lite.task v1 (Google storage, sha256-checked) into public/
npm start          # http://localhost:5173/
npm test           # unit tests (math, quality checks, feedback rules): no browser needed
npm run test:e2e   # makes test-only clips with ffmpeg, then drives a real browser with the real model
```
Use `npm run setup -- --force` to re-download. Use `PORT=8080 npm start` to change the port.

## Run on a home server (Docker, ZimaOS / CasaOS)

The `Dockerfile` downloads the pinned MediaPipe files and the pose model while the
image is built and checks their hashes. The running container serves only the app,
needs no internet access and runs as a non-root user. Video is still processed in
the browser of the device you open the page on, not on the server.

1. Copy this folder to the server, e.g. `/DATA/AppData/swing-lab`.
2. In a terminal on the server (SSH as root):
   `cd /DATA/AppData/swing-lab && docker build -t swing-lab:1.0 .`
3. ZimaOS dashboard: App Store, "+" (custom install), Import, paste the contents of
   `docker-compose.yml`, Submit. Or in the terminal: `docker compose up -d`.
4. Open `http://<server-ip>:5173/` in Chrome, Edge or Firefox on any device in your network.

Change the left side of `"5173:5173"` if that port is taken. After updating the
files, run the build again and restart the app.

## Folder tree
```
swing-lab/
├─ package.json
├─ README.md
├─ Dockerfile, .dockerignore, docker-compose.yml   container for ZimaOS / CasaOS
├─ scripts/
│  ├─ deps.json            pinned versions, URLs and checksums
│  ├─ setup.mjs            fetches and verifies the MediaPipe library, WASM and model
│  ├─ serve.mjs            static server with a strict CSP (localhost unless HOST is set)
│  └─ make-fixtures.mjs    builds the test-only clips in tests/fixtures (git-ignored)
├─ public/
│  ├─ index.html, styles.css, app.js
│  ├─ lib/metrics.js       all math and quality checks (pure functions)
│  ├─ lib/feedback.js      chooses one tip, or a refilm request
│  ├─ lib/frames.js        seek, wait, decode frames, thumbnails, frame timing
│  ├─ lib/pose.js          Pose Landmarker loading (IMAGE mode, numPoses 2) and overlay drawing
│  ├─ lib/sources.js       the sources behind each cue
│  ├─ vendor/tasks-vision/ (created by setup)
│  └─ models/              (created by setup)
└─ tests/
   ├─ unit/                node:test, synthetic landmarks (test code only)
   └─ e2e/                 Playwright, real model, generated clips
```

## How it measures
- **Marks** are video timestamps you set. A "Suggest top" button scans frames for the highest hand
  position and shows an **AI estimate**. It is labelled separately and is not used until you accept it.
- **Analyze** checks the marks, then for each mark seeks a hidden video element, waits for `seeked` and
  the next presented frame, and decodes the frame at the mark and about 33 ms either side.
  Each frame runs through `PoseLandmarker.detect()` in IMAGE mode with `numPoses: 2`. Normalized
  landmarks are converted to pixels with the video's width and height. Joints are drawn on the actual frames.
- **Tempo** = (top − takeaway) ÷ (impact − top), in video time. Zero and reversed intervals are rejected.
  The page shows the arithmetic and how much one frame of mark error changes the ratio.
- **Torso tilt (down the line)** = atan2(|shoulderMidX − hipMidX|, hipMidY − shoulderMidY) in degrees,
  with image y growing downward. The value is a median over the mark and its neighbours. The tip is
  withheld if those estimates span more than 10°.
- **Hip shift (face-on)** = (hipMidX at top − hipMidX at takeaway) ÷ ankle separation at takeaway × 100.
  The direction is only interpreted after you say which side the target is on. This is visible
  movement in the picture, not foot pressure.

## Quality thresholds (app heuristics, used only to reject or withhold)
| Check | Threshold |
|---|---|
| Nose, shoulders, hips and ankles | visibility ≥ 0.60 and in frame, at the mark and at ≥ 1 neighbour frame |
| One golfer | a second pose counts as a person if its median key visibility is ≥ 0.5 and it is ≥ 15% of frame height |
| Subject size | nose to lowest ankle ≥ 33% of frame height and ≥ 120 px |
| Hands at top | rise ≥ 0.25 × torso length from takeaway, and no lower than shoulders + 0.35 × torso |
| Hands near impact | ≥ shoulders + 0.5 × torso |
| View fit | shoulder width ÷ torso length ≤ 0.40 (down the line) or ≥ 0.55 (face-on). Values in between are unclear, so refilm |
| Feet apart (face-on) | ankle separation ÷ torso length ≥ 0.5 |
| Blank / still / camera moved | luma std < 4; frame difference < 1.5; background difference (golfer masked out) > 12 |
| Speed | downswing outside 0.15–0.7 s of video time, or irregular frame timing, is flagged. You must also confirm normal speed |
| "Notable" change | tilt ≥ 5°; hip shift ≥ 15% of stance (app heuristics, not coaching standards) |

Every threshold is exercised in `tests/unit/metrics.test.mjs`. If you change one, update that test,
and the README table, in the same change.

## Limits
One 2D camera cannot measure clubface, path, ball flight, speed, true 3D rotation, force, pressure or
injury risk, and Swing Lab does not try. Camera height and aim change angles. Pose tracking can misplace
hips and wrists. Compare three slow half swings from the same spot before trusting a change.
