// Sources behind Swing Lab's filming guidance and coaching cues.
// "kind" separates coaching ideas (opinion/experience of coaches) from technical
// facts about the tool. Measurements themselves come only from your clip.
export const SOURCES = Object.freeze({
  mediapipeWeb: {
    title: 'Google AI Edge — Pose Landmarker guide for Web',
    url: 'https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/web_js',
    kind: 'technical',
    supports: 'IMAGE vs VIDEO running modes, numPoses, normalized landmarks with visibility, Pose Landmarker Lite model.',
  },
  mediapipeOverview: {
    title: 'Google AI Edge — Pose Landmarker overview (33 landmarks, models)',
    url: 'https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker',
    kind: 'technical',
    supports: 'Landmark numbering (nose 0, shoulders 11/12, wrists 15/16, hips 23/24, ankles 27/28) and model downloads.',
  },
  npmTasksVision: {
    title: '@mediapipe/tasks-vision on npm (pinned 1.3.0)',
    url: 'https://www.npmjs.com/package/@mediapipe/tasks-vision',
    kind: 'technical',
    supports: 'Exact API used (FilesetResolver.forVisionTasks, PoseLandmarker.createFromOptions, detect, option defaults).',
  },
  golfFilming: {
    title: 'GOLF.com — Cheat sheet: how to film your golf swing',
    url: 'https://golf.com/news/cheat-sheet-heres-how-to-film-your-golf-swing-perfectly-every-time/',
    kind: 'coaching',
    supports: 'Camera at hand height and level; down-the-line view along the target line; face-on square to the golfer.',
  },
  golfwrxAlignment: {
    title: 'GolfWRX — Use the proper camera alignment when filming your swing',
    url: 'https://golfwrx.com/160889/use-the-proper-proper-camera-alignment-when-filming-your-swing/',
    kind: 'coaching',
    supports: 'Down-the-line camera on a line parallel to the target line through the hands; camera position changes what you see.',
  },
  pgaTempo: {
    title: 'PGA.com — Find a rhythm and tempo that fits your game',
    url: 'https://pga.com/story/find-a-rhythm-and-tempo-that-fits-your-game',
    kind: 'coaching',
    supports: 'Tempo is backswing time relative to downswing time; roughly 3:1 is common among good players (Tour Tempo) but players vary; tempo is not swing speed.',
  },
  tpiEarlyExtension: {
    title: 'MyTPI — Early Extension swing characteristic',
    url: 'https://www.mytpi.com/articles/swing/early-extension-swing-characteristic',
    kind: 'coaching',
    supports: 'Early extension: pelvis moving toward the ball; linked with losing address posture; drills include keeping the tailbone against a vertical alignment stick.',
  },
  titleistEarlyExtension: {
    title: 'Titleist — Early Extension swing fault',
    url: 'https://titleist.com/instruction/early-extension-swing-fault',
    kind: 'coaching',
    supports: 'Standing up in the downswing: torso elevates and hips move toward the ball, losing address posture.',
  },
  tpiSway: {
    title: 'MyTPI — Sway swing characteristic',
    url: 'https://www.mytpi.com/improve-my-game/swing-characteristics/sway',
    kind: 'coaching',
    supports: 'Sway: excessive lateral lower-body movement away from the target in the backswing.',
  },
  tpiEliminateSway: {
    title: 'MyTPI — Eliminate the Sway',
    url: 'https://www.mytpi.com/articles/swing/eliminate-the-sway',
    kind: 'coaching',
    supports: 'Sway is often linked with limited trail-hip internal rotation; suggests hip mobility work.',
  },
  tpiTreeTrunk: {
    title: 'MyTPI / GOLF Magazine — Tree Trunk drill',
    url: 'https://www.mytpi.com/golfmag/treetrunk',
    kind: 'coaching',
    supports: 'A trail-leg stability drill presented as a way to stop swaying in the backswing.',
  },
  psu2d: {
    title: 'Penn State — Possibilities and limitations of 2D swing analysis',
    url: 'https://golf.psu.edu/biomechanics-of-golf/visual-assessment-3d-data/possibilities-and-limitations-of-2d',
    kind: 'coaching',
    supports: 'Why a single 2D camera cannot measure true 3D rotation and why camera placement changes angles (further reading).',
  },
});
