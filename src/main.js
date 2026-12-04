import * as THREE from 'three';
import { StudioStage } from './scene/StudioStage.js';
import { RanePerformer } from './scene/RanePerformer.js';
import { RobotAvatarManager } from './avatar/RobotAvatar.js';
import { AudioEngine } from './audio/AudioEngine.js';
import { MediaPipeTracker } from './tracking/MediaPipeTracker.js';
import { PlatterOpticalTracker } from './tracking/PlatterOpticalTracker.js';
import { StageOverlay } from './tracking/StageOverlay.js';
import { DualCameraBridge } from './tracking/DualCameraBridge.js';
import { MidiController } from './tracking/MidiController.js';
import { DemoPerformance } from './demo/DemoPerformance.js';
import { CameraDirector, CAMERA_SHOTS } from './camera/CameraDirector.js';
import { Exporter } from './export/Exporter.js';

// --- DOM ELEMENTS ---
const stagePane = document.getElementById('stage-pane');
const stageCanvas = document.getElementById('stage-canvas');
const stageOverlayCanvas = document.getElementById('stage-overlay-canvas');
const sourceVideo = document.getElementById('source-video');
const previewCanvas = document.getElementById('preview-overlay-canvas');
const previewCtx = previewCanvas.getContext('2d');
const previewEmpty = document.getElementById('preview-empty');
const overheadVideo = document.getElementById('overhead-video');
const overheadCanvas = document.getElementById('overhead-overlay-canvas');
const overheadCtx = overheadCanvas.getContext('2d');
const overheadPreviewBox = document.getElementById('overhead-preview-box');
if (!import.meta.env.DEV) {
  document.getElementById('dev-zip-section')?.remove();
}

// --- THREE.JS RENDERER & SCENE ---
const renderer = new THREE.WebGLRenderer({
  canvas: stageCanvas,
  antialias: true,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: true
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(39, 16 / 9, 0.05, 40);

const stage = new StudioStage(scene);
const ranePerformer = new RanePerformer();
scene.add(ranePerformer.group);

const avatarManager = new RobotAvatarManager(scene);
const cameraDirector = new CameraDirector(camera, stageCanvas);
const audioEngine = new AudioEngine();
const mpTracker = new MediaPipeTracker();
const platterTracker = new PlatterOpticalTracker();
const stageOverlay = new StageOverlay(stageOverlayCanvas);
const dualCamBridge = new DualCameraBridge();
const midiController = new MidiController();
const demoPerf = new DemoPerformance();
const exporter = new Exporter(stageCanvas, audioEngine);

midiController.onPadTrigger = (padIdx, vel) => ranePerformer.triggerPad(padIdx, vel);
midiController.onButtonTrigger = (btn) => ranePerformer.triggerButton(btn);

// --- APPLICATION STATE ---
const appState = {
  mode: 'demo', // 'demo' | 'video' | 'camera'
  isPlaying: true,
  demoTime: 0,
  audioGain: 1.0,
  manualCrossfader: null,
  backspinRemaining: 0,
  pickingDeck: null, // null | 'deck' | 'left' | 'right' | 'overhead'
  cameraStream: null,
  loadedVideoUrl: null,
  loadedVideoFile: null,
  overheadVideoUrl: null,
  overheadVideoFile: null,
  overheadActive: false,
  overheadIsLive: false,
  overheadSyncOffsetSec: 0,
  lastBoneReport: null
};

// --- TOAST HELPER ---
let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

// --- RESIZE HANDLING ---
function handleResize() {
  const rect = stagePane.getBoundingClientRect();
  const w = Math.max(100, Math.floor(rect.width));
  const h = Math.max(100, Math.floor(rect.height));
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  stageOverlay.resize(w, h);
}
new ResizeObserver(handleResize).observe(stagePane);
handleResize();

// --- BUILD CAMERA DIRECTOR BUTTONS ---
const camStrip = document.getElementById('camera-shots-strip');
const camButtons = {};
for (const shot of CAMERA_SHOTS) {
  const btn = document.createElement('button');
  btn.className = 'cam-btn' + (shot.id === 'main' ? ' active' : '');
  btn.innerHTML = `<span class="cam-key">${shot.key}</span>${shot.label}`;
  btn.addEventListener('click', () => cameraDirector.setShot(shot.id));
  camStrip.appendChild(btn);
  camButtons[shot.id] = btn;
}

cameraDirector.onShotChange = (shotId) => {
  for (const [id, btn] of Object.entries(camButtons)) {
    btn.classList.toggle('active', id === shotId);
  }
  const found = CAMERA_SHOTS.find((s) => s.id === shotId);
  document.getElementById('hud-cam').textContent = found ? found.label : shotId;
};

// --- SKELETON INSPECTOR RENDER ---
function renderBoneReport(report) {
  appState.lastBoneReport = report;
  document.getElementById('avatar-name-label').textContent = avatarManager.modelLabel;

  const statsEl = document.getElementById('bone-stats');
  statsEl.innerHTML = `
    <div class="bone-stat-card"><strong>${report.matchedBody}/${report.expectedBody}</strong><span>Body</span></div>
    <div class="bone-stat-card"><strong>${report.matchedArms}/${report.expectedArms}</strong><span>Arms</span></div>
    <div class="bone-stat-card"><strong>${report.matchedFingers}/${report.expectedFingers}</strong><span>Fingers</span></div>
  `;

  const lines = [];
  lines.push(`Total skeleton bones: ${report.totalBones}`);
  lines.push('--- Auto-Mapped Canonical Bones ---');
  for (const [canon, raw] of Object.entries(report.mapping)) {
    lines.push(`${canon.padEnd(18)} <- ${raw}`);
  }
  if (report.totalBones === 0) {
    lines.push('No THREE.Bone hierarchy detected. Please rig this mesh in Mixamo (65-bone skeleton with fingers).');
  }
  document.getElementById('bone-list').textContent = lines.join('\n');
}
renderBoneReport(avatarManager.retargeter.getBoneReport());

// --- SOURCE MODE SWITCHING ---
function stopLiveCamera() {
  if (appState.cameraStream) {
    for (const t of appState.cameraStream.getTracks()) t.stop();
    appState.cameraStream = null;
  }
}

async function setMode(newMode) {
  appState.mode = newMode;

  document.querySelectorAll('#source-mode-group .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === newMode);
  });

  const videoTransport = document.getElementById('video-transport');
  const demoAudioBtn = document.getElementById('btn-demo-audio');

  if (newMode === 'demo') {
    stopLiveCamera();
    sourceVideo.pause();
    videoTransport.classList.add('hidden');
    demoAudioBtn.classList.remove('hidden');
    previewEmpty.classList.remove('hidden');
    document.getElementById('hud-track-status').textContent = 'Demo Routine (94 BPM)';
    document.getElementById('mp-status-badge').textContent = 'Demo';
  } else if (newMode === 'video') {
    stopLiveCamera();
    audioEngine.setDemoAudio(false);
    updateDemoAudioUI();
    demoAudioBtn.classList.add('hidden');

    if (appState.loadedVideoUrl) {
      sourceVideo.srcObject = null;
      sourceVideo.src = appState.loadedVideoUrl;
      sourceVideo.muted = false;
      videoTransport.classList.remove('hidden');
      previewEmpty.classList.add('hidden');
      ensureTrackerReady();
      if (appState.isPlaying) sourceVideo.play().catch(() => {});
    } else {
      previewEmpty.classList.remove('hidden');
      showToast('Load or drop an .MP4 clip to start tracking!');
    }
  } else if (newMode === 'camera') {
    audioEngine.setDemoAudio(false);
    updateDemoAudioUI();
    videoTransport.classList.add('hidden');
    demoAudioBtn.classList.add('hidden');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } },
        audio: false
      });
      appState.cameraStream = stream;
      sourceVideo.src = '';
      sourceVideo.srcObject = stream;
      sourceVideo.muted = true;
      await sourceVideo.play();
      previewEmpty.classList.add('hidden');
      mpTracker.resetFilters();
      ensureTrackerReady();
      showToast('Live camera active');
    } catch (err) {
      showToast(`Camera access failed: ${err.message}`);
      setMode('demo');
    }
  }
}

async function ensureTrackerReady() {
  if (mpTracker.ready || mpTracker.loading) return;
  const badge = document.getElementById('mp-status-badge');
  const hudStatus = document.getElementById('hud-track-status');
  await mpTracker.init((statusMsg) => {
    badge.textContent = statusMsg;
    hudStatus.textContent = statusMsg;
  });
}

// --- FILE LOADERS (LOCAL BROWSER ONLY — ZERO REMOTE UPLOADS!) ---
async function handleGLBFile(file) {
  try {
    showToast(`Loading ${file.name}...`);
    const report = await avatarManager.loadCustomGLB(file);
    renderBoneReport(report);
    showToast(
      `Loaded ${file.name} (${report.matchedArms}/6 arms, ${report.matchedFingers}/30 fingers mapped)`
    );
    switchInspectorTab('rig');
  } catch (err) {
    console.error(err);
    showToast(`Failed to load GLB: ${err.message}`);
  }
}

async function handleVideoFile(file) {
  if (appState.loadedVideoUrl) URL.revokeObjectURL(appState.loadedVideoUrl);
  appState.loadedVideoFile = file;
  appState.loadedVideoUrl = URL.createObjectURL(file);

  stopLiveCamera();
  sourceVideo.srcObject = null;
  sourceVideo.src = appState.loadedVideoUrl;
  sourceVideo.muted = false;
  sourceVideo.loop = true;

  sourceVideo.onloadedmetadata = () => {
    const scrubber = document.getElementById('video-scrubber');
    scrubber.max = sourceVideo.duration || 100;
    scrubber.value = 0;
    updateVideoTimeLabel();
  };

  try {
    audioEngine.connectVideoElement(sourceVideo);
  } catch {
    // Already connected
  }

  mpTracker.clearBakedFrames();
  mpTracker.resetFilters();
  stageOverlay.resetServo();
  appState.isPlaying = true;
  updatePlayUI();
  await setMode('video');

  try {
    await sourceVideo.play();
  } catch {
    // Browser blocked unmuted autoplay — start muted so video frames track immediately
    sourceVideo.muted = true;
    await sourceVideo.play().catch(() => {});
  }

  switchInspectorTab('track');
  showToast(`Loaded ${file.name} — initializing Pose & Hand tracker...`);
  await ensureTrackerReady();
  if (mpTracker.ready) {
    showToast(`Tracking live on ${file.name}!`);
  }
}

async function handleMidiFile(file) {
  try {
    const count = await midiController.loadMidiFile(file);
    document.getElementById('midi-monitor').textContent = `Loaded ${file.name} (${count} events)`;
    showToast(`MIDI synced: ${count} events`);
  } catch (err) {
    showToast(`MIDI error: ${err.message}`);
  }
}

// File inputs
document.getElementById('input-glb').addEventListener('change', (e) => {
  if (e.target.files?.[0]) handleGLBFile(e.target.files[0]);
  e.target.value = '';
});

document.getElementById('input-video').addEventListener('change', (e) => {
  if (e.target.files?.[0]) handleVideoFile(e.target.files[0]);
  e.target.value = '';
});

document.getElementById('input-midi').addEventListener('change', (e) => {
  if (e.target.files?.[0]) handleMidiFile(e.target.files[0]);
  e.target.value = '';
});

// Drag & Drop anywhere on window
const dropOverlay = document.getElementById('drop-overlay');
let dragCounter = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragCounter++;
  dropOverlay.classList.remove('hidden');
});
window.addEventListener('dragleave', () => {
  dragCounter = Math.max(0, dragCounter - 1);
  if (dragCounter === 0) dropOverlay.classList.add('hidden');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragCounter = 0;
  dropOverlay.classList.add('hidden');
  const files = Array.from(e.dataTransfer?.files || []);
  for (const file of files) {
    const name = file.name.toLowerCase();
    if (name.endsWith('.glb') || name.endsWith('.gltf')) {
      handleGLBFile(file);
    } else if (name.endsWith('.mid') || name.endsWith('.midi')) {
      handleMidiFile(file);
    } else if (file.type.startsWith('video/') || name.endsWith('.mp4') || name.endsWith('.webm') || name.endsWith('.mov')) {
      handleVideoFile(file);
    }
  }
});

// --- UI EVENTS ---
document.querySelectorAll('#source-mode-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => setMode(btn.dataset.mode));
});

function updatePlayUI() {
  document.getElementById('play-icon').textContent = appState.isPlaying ? '❚❚' : '▶';
  document.getElementById('play-label').textContent = appState.isPlaying ? 'Playing' : 'Paused';
}

function togglePlayPause() {
  appState.isPlaying = !appState.isPlaying;
  updatePlayUI();
  if (appState.mode === 'video' && appState.loadedVideoUrl) {
    if (appState.isPlaying) {
      audioEngine.ensureContext();
      sourceVideo.play().catch(() => {});
    } else {
      sourceVideo.pause();
    }
  }
}

document.getElementById('btn-play-pause').addEventListener('click', togglePlayPause);

function updateDemoAudioUI() {
  const dot = document.getElementById('audio-dot');
  dot.classList.toggle('active', audioEngine.demoAudioEnabled);
}

document.getElementById('btn-demo-audio').addEventListener('click', () => {
  audioEngine.setDemoAudio(!audioEngine.demoAudioEnabled);
  updateDemoAudioUI();
});

// Video Scrubber
const videoScrubber = document.getElementById('video-scrubber');
videoScrubber.addEventListener('input', () => {
  if (sourceVideo.duration) {
    sourceVideo.currentTime = Number(videoScrubber.value);
    mpTracker.resetFilters();
    updateVideoTimeLabel();
  }
});

function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function updateVideoTimeLabel() {
  document.getElementById('video-time-label').textContent =
    `${formatTime(sourceVideo.currentTime)} / ${formatTime(sourceVideo.duration)}`;
}

// Sidebar Tabs & Collapse
function switchInspectorTab(tabId) {
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabId}`));
}
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchInspectorTab(btn.dataset.tab));
});
document.getElementById('btn-toggle-sidebar').addEventListener('click', () => {
  document.getElementById('inspector-panel').classList.toggle('collapsed');
  setTimeout(handleResize, 20);
});

// Camera Director Controls
const btnCamTrans = document.getElementById('btn-cam-transition');
btnCamTrans.addEventListener('click', () => {
  cameraDirector.transitionMode = cameraDirector.transitionMode === 'cut' ? 'glide' : 'cut';
  btnCamTrans.textContent = cameraDirector.transitionMode === 'cut' ? 'Cut' : 'Glide';
  btnCamTrans.classList.toggle('active', cameraDirector.transitionMode === 'glide');
});

const btnAutoDir = document.getElementById('btn-auto-director');
btnAutoDir.addEventListener('click', () => {
  cameraDirector.autoDirector = !cameraDirector.autoDirector;
  btnAutoDir.textContent = `Auto-Dir: ${cameraDirector.autoDirector ? 'On' : 'Off'}`;
  btnAutoDir.classList.toggle('active', cameraDirector.autoDirector);
  if (cameraDirector.autoDirector && cameraDirector.activeShot === 'free') {
    cameraDirector.setShot('main');
  }
});

// Keyboard shortcuts (1-8 cameras, Space play/pause)
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
  if (e.code === 'Space') {
    e.preventDefault();
    togglePlayPause();
    return;
  }
  const shot = CAMERA_SHOTS.find((s) => s.key === e.key);
  if (shot) {
    cameraDirector.setShot(shot.id);
  }
});

// --- 4-CORNER RANE PERFORMER TRAPEZOID CALIBRATION + PLATTER ROI PICKER ---
const btnCalibDeck = document.getElementById('btn-calibrate-deck');
const btnPickL = document.getElementById('btn-pick-deck-l');
const btnPickR = document.getElementById('btn-pick-deck-r');
let calibQuadPts = [];

const QUAD_PROMPTS = [
  'Corner 1/4: Click FAR-LEFT corner (DJ side, top-left of Performer in video)',
  'Corner 2/4: Click FAR-RIGHT corner (DJ side, top-right of Performer)',
  'Corner 3/4: Click NEAR-RIGHT corner (Camera side, bottom-right of Performer)',
  'Corner 4/4: Click NEAR-LEFT corner (Camera side, bottom-left of Performer)'
];

function getPickingPrompt() {
  if (!appState.pickingDeck) return null;
  if (appState.pickingDeck === 'deck') {
    return QUAD_PROMPTS[Math.min(3, calibQuadPts.length)];
  }
  return `Click exact center spindle of ${appState.pickingDeck === 'left' ? 'Deck 1 (Yellow, Right)' : 'Deck 2 (Blue, Left)'} platter`;
}

function setPickingDeck(mode) {
  appState.pickingDeck = appState.pickingDeck === mode ? null : mode;
  calibQuadPts = [];
  btnCalibDeck.classList.toggle('picking', appState.pickingDeck === 'deck');
  btnPickL.classList.toggle('picking', appState.pickingDeck === 'left');
  btnPickR.classList.toggle('picking', appState.pickingDeck === 'right');
  stagePane.classList.toggle('picking', !!appState.pickingDeck);
  cameraDirector.controls.enabled = !appState.pickingDeck;

  if (appState.pickingDeck) {
    // Automatically reveal translucent video right in the HUGE main stage window for 5x higher click accuracy!
    if (appState.mode !== 'demo' && stageOverlay.settings.opacity < 0.35) {
      stageOverlay.settings.opacity = 0.50;
      syncStageOverlaySliders();
    }
    showToast(getPickingPrompt());
  }
}

btnCalibDeck.addEventListener('click', () => setPickingDeck('deck'));
btnPickL.addEventListener('click', () => setPickingDeck('left'));
btnPickR.addEventListener('click', () => setPickingDeck('right'));
document.getElementById('btn-clear-decks').addEventListener('click', () => {
  platterTracker.setQuadCalibration(null);
  platterTracker.decks.left.enabled = false;
  platterTracker.decks.right.enabled = false;
  mpTracker.clearDeckCalibration();
  setPickingDeck(null);
  showToast('4-corner calibration & platter trackers cleared');
});

function handleCalibrationNormClick(cx, cy) {
  if (!appState.pickingDeck) return;

  if (appState.pickingDeck === 'deck') {
    calibQuadPts.push({ x: cx, y: cy });
    if (calibQuadPts.length < 4) {
      showToast(QUAD_PROMPTS[calibQuadPts.length]);
      return;
    }
    const quad = mpTracker.setQuadCalibration(calibQuadPts);
    if (quad) {
      platterTracker.setQuadCalibration(quad);
      // Immediately auto-align the Photoshop video layer onto the 3D Rane Performer!
      if (stageOverlay.autoAlignTo3DDeck(quad, ranePerformer, camera, sourceVideo)) {
        syncStageOverlaySliders();
      }
      showToast('4-Corner Perspective Locked & Auto-Aligned to 3D Performer!');
    } else {
      showToast('Degenerate corners — click Far-Left, Far-Right, Near-Right, Near-Left in order.');
    }
    setPickingDeck(null);
    return;
  }

  platterTracker.setDeckROI(appState.pickingDeck, cx, cy);
  showToast(
    platterTracker.quadCalib
      ? `Nudged ${appState.pickingDeck === 'left' ? 'Deck 1' : 'Deck 2'} ring center inside 4-corner perspective lock!`
      : `Locked ${appState.pickingDeck === 'left' ? 'Deck 1' : 'Deck 2'} manual ellipse tracker`
  );
  setPickingDeck(null);
}

// High-precision calibration right inside the BIG combined main stage view!
stagePane.addEventListener('click', (e) => {
  if (!appState.pickingDeck || appState.mode === 'demo') return;
  if (e.target.closest('.camera-bar') || e.target.closest('.stage-hud-top')) return;
  const rect = stagePane.getBoundingClientRect();
  const px = e.clientX - rect.left;
  const py = e.clientY - rect.top;
  const norm = stageOverlay.stagePxToVideoNorm(px, py, mpTracker.settings.mirrorX);
  if (!norm) {
    showToast('Click directly on the overlaid video inside the main stage!');
    return;
  }
  handleCalibrationNormClick(norm.x, norm.y);
});

// Small preview window also stays clickable as a fallback
document.getElementById('video-preview-wrap').addEventListener('click', (e) => {
  if (!appState.pickingDeck) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const cx = (e.clientX - rect.left) / rect.width;
  const cy = (e.clientY - rect.top) / rect.height;
  handleCalibrationNormClick(cx, cy);
});

document.getElementById('sel-marker-mode').addEventListener('change', (e) => {
  platterTracker.setMarkerMode(e.target.value);
});

// Sliders: Platter & Tracking
const bindSlider = (id, valId, fmt, onChange) => {
  const el = document.getElementById(id);
  const valEl = document.getElementById(valId);
  el.addEventListener('input', () => {
    const v = Number(el.value);
    valEl.textContent = fmt(v);
    onChange(v);
  });
};

bindSlider('slider-platter-radius', 'val-platter-radius', (v) => `${Math.round(v * 100)}%`, (v) => {
  platterTracker.setRadius(v);
});
bindSlider('slider-platter-ellipse', 'val-platter-ellipse', (v) => `${Math.round(v * 100)}%`, (v) => {
  platterTracker.setEllipseY(v);
});
bindSlider('slider-stripe-thresh', 'val-stripe-thresh', (v) => `${Math.round(v)}`, (v) => {
  platterTracker.setThreshold(v);
});
document.getElementById('chk-stripe-mask').addEventListener('change', (e) => {
  platterTracker.setShowMask(e.target.checked);
});

// --- STAGE OVERLAY (PHOTOSHOP LAYER), 0ms BAKER & CLOSED-LOOP PARITY SERVO CONTROLS ---
function syncStageOverlaySliders() {
  const s = stageOverlay.settings;
  document.getElementById('slider-stage-opacity').value = s.opacity;
  document.getElementById('val-stage-opacity').textContent = `${Math.round(s.opacity * 100)}%`;
  document.getElementById('slider-parity-strength').value = s.parityStrength;
  document.getElementById('val-parity-strength').textContent = `${Math.round(s.parityStrength * 100)}%`;
  document.getElementById('slider-stage-scale').value = s.scale;
  document.getElementById('val-stage-scale').textContent = `${Math.round(s.scale * 100)}%`;
  document.getElementById('slider-stage-ox').value = s.offsetX;
  document.getElementById('val-stage-ox').textContent = `${Math.round(s.offsetX * 100)}%`;
  document.getElementById('slider-stage-oy').value = s.offsetY;
  document.getElementById('val-stage-oy').textContent = `${Math.round(s.offsetY * 100)}%`;
}

document.getElementById('btn-auto-align-stage').addEventListener('click', () => {
  if (!mpTracker.quadCalib) {
    showToast('Click "Calibrate Performer (4 Corners)" first so Auto-Align knows your real deck corners!');
    return;
  }
  const ok = stageOverlay.autoAlignTo3DDeck(mpTracker.quadCalib, ranePerformer, camera, sourceVideo);
  if (ok) {
    syncStageOverlaySliders();
    showToast('Aligned translucent video layer directly onto the 3D Rane Performer! Click "Match Robot Size" to sync proportions 1:1.');
  } else {
    showToast('Could not align from this camera angle — switch to Main Booth (key 1) and retry.');
  }
});

document.getElementById('btn-match-robot-scale').addEventListener('click', () => {
  const res = stageOverlay.matchRobotScaleToVideo(mpTracker, avatarManager, camera, sourceVideo);
  if (!res) {
    showToast('Make sure your video is playing with Pose detected and aligned over the 3D deck first!');
    return;
  }
  document.getElementById('slider-avatar-scale').value = res.scale.toFixed(2);
  document.getElementById('val-avatar-scale').textContent = `${res.scale.toFixed(2)}x`;
  document.getElementById('slider-avatar-y').value = res.heightOffset.toFixed(2);
  document.getElementById('val-avatar-y').textContent = `${res.heightOffset.toFixed(2)}m`;
  showToast(`Matched Robot Size 1:1 to your video shoulders (Scale: ${res.scale.toFixed(2)}x, Height: ${res.heightOffset.toFixed(2)}m)!`);
});

document.getElementById('btn-reset-parity').addEventListener('click', () => {
  stageOverlay.settings.opacity = 0;
  stageOverlay.settings.parityStrength = 0;
  stageOverlay.settings.scale = 1.0;
  stageOverlay.settings.offsetX = 0;
  stageOverlay.settings.offsetY = 0;
  stageOverlay.resetServo();
  syncStageOverlaySliders();
  showToast('Reset stage video overlay & parity servo');
});

const btnBakeVideo = document.getElementById('btn-bake-video');
btnBakeVideo.addEventListener('click', async () => {
  if (appState.mode !== 'video' || !sourceVideo.duration) {
    showToast('Load an .MP4 performance video first to bake a 0ms track!');
    return;
  }
  if (mpTracker.isBaking) {
    mpTracker.cancelBakeFlag = true;
    return;
  }
  await ensureTrackerReady();
  if (!mpTracker.ready) return;

  btnBakeVideo.textContent = 'Baking 0%...';
  showToast('Pre-tracking every frame at 30fps (Pose + Hands + Platters) for 0.0ms playback lag...');
  const count = await mpTracker.bakeVideoFrames(sourceVideo, platterTracker, (cur, total) => {
    const pct = Math.round((cur / total) * 100);
    btnBakeVideo.textContent = `Baking ${pct}% (${cur}/${total})`;
    document.getElementById('hud-track-status').textContent = `Baking 0ms Track: ${pct}%`;
  });
  btnBakeVideo.textContent = count > 0 ? `Re-Bake (${count}f)` : 'Bake 0ms Track (.MP4)';
  if (count > 0) {
    showToast(`Baked ${count} frames! Playback & 60fps video capture now locked at 0.0ms lag!`);
  }
});

document.getElementById('btn-clear-bake').addEventListener('click', () => {
  mpTracker.clearBakedFrames();
  btnBakeVideo.textContent = 'Bake 0ms Track (.MP4)';
  showToast('Switched back to live real-time tracking');
});

document.getElementById('chk-stage-diff').addEventListener('change', (e) => {
  stageOverlay.settings.showDiff = e.target.checked;
});
bindSlider('slider-stage-opacity', 'val-stage-opacity', (v) => `${Math.round(v * 100)}%`, (v) => {
  stageOverlay.settings.opacity = v;
});
bindSlider('slider-cam-fov', 'val-cam-fov', (v) => `${Math.round(v)}°`, (v) => {
  cameraDirector.mainFov = v;
  camera.fov = v;
  camera.updateProjectionMatrix();
  if (mpTracker.quadCalib && stageOverlay.settings.opacity > 0.01) {
    stageOverlay.autoAlignTo3DDeck(mpTracker.quadCalib, ranePerformer, camera, sourceVideo);
    syncStageOverlaySliders();
  }
});
bindSlider('slider-parity-strength', 'val-parity-strength', (v) => `${Math.round(v * 100)}%`, (v) => {
  stageOverlay.settings.parityStrength = v;
  if (v <= 0.01) stageOverlay.resetServo();
});
bindSlider('slider-stage-scale', 'val-stage-scale', (v) => `${Math.round(v * 100)}%`, (v) => {
  stageOverlay.settings.scale = v;
});
bindSlider('slider-stage-ox', 'val-stage-ox', (v) => `${Math.round(v * 100)}%`, (v) => {
  stageOverlay.settings.offsetX = v;
});
bindSlider('slider-stage-oy', 'val-stage-oy', (v) => `${Math.round(v * 100)}%`, (v) => {
  stageOverlay.settings.offsetY = v;
});

document.getElementById('chk-scratch-snap').addEventListener('change', (e) => {
  mpTracker.settings.scratchSnap = e.target.checked;
});
document.getElementById('chk-midi-pin').addEventListener('change', (e) => {
  mpTracker.settings.midiPin = e.target.checked;
});

// --- DUAL-CAMERA: ZERO-APP PHONE WEBRTC STREAMING (QR) + OVERHEAD .MP4 + AUDIO CLAP-SYNC ---
let overheadQuadPts = [];
const btnCalibOverhead = document.getElementById('btn-calibrate-overhead');
const qrDrawer = document.getElementById('qr-pairing-drawer');
const dualCamStatus = document.getElementById('dual-cam-status');

dualCamBridge.onStatus = (msg) => {
  dualCamStatus.textContent = msg.slice(0, 22);
};

dualCamBridge.onStream = async (role, mediaStream) => {
  if (role === 'front') {
    stopLiveCamera();
    appState.cameraStream = mediaStream;
    sourceVideo.src = '';
    sourceVideo.srcObject = mediaStream;
    sourceVideo.muted = true;
    await sourceVideo.play().catch(() => {});
    previewEmpty.classList.add('hidden');
    appState.mode = 'camera';
    document.querySelectorAll('#source-mode-group .seg-btn').forEach((b) =>
      b.classList.toggle('active', b.dataset.mode === 'camera')
    );
    await ensureTrackerReady();
    showToast('Front Phone (J3) connected live over Wi-Fi!');
  } else {
    overheadVideo.src = '';
    overheadVideo.srcObject = mediaStream;
    overheadVideo.muted = true;
    await overheadVideo.play().catch(() => {});
    appState.overheadActive = true;
    appState.overheadIsLive = true;
    overheadPreviewBox.classList.remove('hidden');
    dualCamStatus.textContent = 'Dual Live (Front+Top)';
    await ensureTrackerReady();
    showToast('Overhead Phone (J7) live! Click "Calibrate Overhead (4)" for exact top-down hands & platters.');
  }
};

document.getElementById('btn-pair-phones').addEventListener('click', async () => {
  const opening = qrDrawer.classList.contains('hidden');
  qrDrawer.classList.toggle('hidden');
  if (opening) {
    dualCamBridge.startHost();
    await dualCamBridge.renderQRCode(document.getElementById('qr-front-canvas'), 'front');
    await dualCamBridge.renderQRCode(document.getElementById('qr-overhead-canvas'), 'overhead');
    document.getElementById('qr-room-label').textContent =
      `Room: ${dualCamBridge.roomCode} — Scan with Chrome on your Galaxy J3 / J7 (same Wi-Fi)`;
    showToast(`Phone receiver open (Room ${dualCamBridge.roomCode}) — scan either QR code in Chrome on your phones!`);
  }
});

document.getElementById('input-overhead-video').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  e.target.value = '';
  if (appState.overheadVideoUrl) URL.revokeObjectURL(appState.overheadVideoUrl);
  appState.overheadVideoFile = file;
  appState.overheadVideoUrl = URL.createObjectURL(file);
  overheadVideo.srcObject = null;
  overheadVideo.src = appState.overheadVideoUrl;
  overheadVideo.muted = true;
  overheadVideo.loop = true;
  appState.overheadActive = true;
  appState.overheadIsLive = false;
  overheadPreviewBox.classList.remove('hidden');
  dualCamStatus.textContent = 'Dual .MP4 Ready';
  await overheadVideo.play().catch(() => {});
  await ensureTrackerReady();
  showToast(`Loaded Overhead ${file.name} — click "Auto Clap-Sync" & "Calibrate Overhead (4)"!`);
});

btnCalibOverhead.addEventListener('click', () => {
  if (!appState.overheadActive) {
    showToast('Connect an Overhead Phone or load an Overhead .MP4 first!');
    return;
  }
  const active = appState.pickingDeck === 'overhead';
  setPickingDeck(null);
  if (!active) {
    appState.pickingDeck = 'overhead';
    overheadQuadPts = [];
    btnCalibOverhead.classList.add('picking');
    showToast('Overhead 1/4: Click FAR-LEFT corner (DJ side) of Rane Performer in the Overhead preview');
  }
});

document.getElementById('overhead-preview-wrap').addEventListener('click', (e) => {
  if (appState.pickingDeck !== 'overhead') return;
  const rect = e.currentTarget.getBoundingClientRect();
  const cx = (e.clientX - rect.left) / rect.width;
  const cy = (e.clientY - rect.top) / rect.height;
  overheadQuadPts.push({ x: cx, y: cy });
  if (overheadQuadPts.length < 4) {
    showToast(`Overhead ${overheadQuadPts.length + 1}/4: ${QUAD_PROMPTS[overheadQuadPts.length]}`);
    return;
  }
  const quad = mpTracker.setOverheadQuadCalibration(overheadQuadPts);
  if (quad) {
    // Route Platter Optical Tracker directly onto the flat, unobstructed Overhead view!
    platterTracker.setQuadCalibration(quad);
    dualCamStatus.textContent = '3D Dual-Cam Locked!';
    showToast('Overhead 4-Corner Lock Active! Platter tracking & hand (X, Z) now driven from Overhead view!');
  } else {
    showToast('Degenerate overhead corners — click Far-Left, Far-Right, Near-Right, Near-Left in order.');
  }
  appState.pickingDeck = null;
  btnCalibOverhead.classList.remove('picking');
});

document.getElementById('btn-clap-sync').addEventListener('click', async () => {
  if (!appState.loadedVideoFile || !appState.overheadVideoFile) {
    showToast('Load both a Front .MP4 and an Overhead .MP4 to run Auto Clap-Sync!');
    return;
  }
  showToast('Analyzing audio transients to auto-sync Front & Overhead videos...');
  try {
    const offsetSec = await dualCamBridge.computeAudioSyncOffsetSec(
      appState.loadedVideoFile,
      appState.overheadVideoFile
    );
    appState.overheadSyncOffsetSec = offsetSec;
    document.getElementById('slider-overhead-offset').value = offsetSec.toFixed(2);
    document.getElementById('val-overhead-offset').textContent = `${offsetSec >= 0 ? '+' : ''}${offsetSec.toFixed(2)}s`;
    showToast(`Auto Clap-Sync locked! Offset = ${offsetSec >= 0 ? '+' : ''}${offsetSec.toFixed(3)}s`);
  } catch (err) {
    showToast(`Clap-sync error: ${err.message}`);
  }
});

bindSlider('slider-overhead-offset', 'val-overhead-offset', (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}s`, (v) => {
  appState.overheadSyncOffsetSec = v;
});

document.getElementById('btn-recenter-body').addEventListener('click', () => {
  mpTracker.recenterBody();
  showToast('Recentered standing position — stepping left/right now anchored to current stance');
});
bindSlider('slider-smooth', 'val-smooth', (v) => `${Math.round(v * 100)}%`, (v) => {
  mpTracker.settings.responsiveness = v;
  mpTracker.updateSmoothingParams();
});
bindSlider('slider-reach-x', 'val-reach-x', (v) => v.toFixed(2), (v) => {
  mpTracker.settings.reachX = v;
});
bindSlider('slider-base-y', 'val-base-y', (v) => v.toFixed(2), (v) => {
  mpTracker.settings.baseY = v;
});
bindSlider('slider-depth-z', 'val-depth-z', (v) => v.toFixed(2), (v) => {
  mpTracker.settings.depthZ = v;
});
document.getElementById('chk-mirror-x').addEventListener('change', (e) => {
  mpTracker.settings.mirrorX = e.target.checked;
});
document.getElementById('chk-hand-xf').addEventListener('change', (e) => {
  mpTracker.settings.handAutoCrossfader = e.target.checked;
});

// Sliders: Rig Calibration
bindSlider('slider-avatar-scale', 'val-avatar-scale', (v) => `${v.toFixed(2)}x`, (v) => {
  avatarManager.calibration.scale = v;
  avatarManager.applyCalibration();
});
bindSlider('slider-avatar-y', 'val-avatar-y', (v) => `${v.toFixed(2)}m`, (v) => {
  avatarManager.calibration.heightOffset = v;
  avatarManager.applyCalibration();
});
bindSlider('slider-avatar-z', 'val-avatar-z', (v) => `${v.toFixed(2)}m`, (v) => {
  avatarManager.calibration.depthZ = v;
  avatarManager.applyCalibration();
});
bindSlider('slider-deck-clamp', 'val-deck-clamp', (v) => `${v.toFixed(2)}m`, (v) => {
  avatarManager.calibration.deckClampY = v;
});

document.getElementById('btn-reset-avatar').addEventListener('click', () => {
  const report = avatarManager.loadBuiltin();
  renderBoneReport(report);
  showToast('Restored Built-in DJ Automaton');
});

document.getElementById('btn-copy-bones').addEventListener('click', async () => {
  if (!appState.lastBoneReport) return;
  const text = JSON.stringify(
    {
      model: avatarManager.modelLabel,
      matchedBody: `${appState.lastBoneReport.matchedBody}/${appState.lastBoneReport.expectedBody}`,
      matchedArms: `${appState.lastBoneReport.matchedArms}/${appState.lastBoneReport.expectedArms}`,
      matchedFingers: `${appState.lastBoneReport.matchedFingers}/${appState.lastBoneReport.expectedFingers}`,
      allBones: appState.lastBoneReport.allBones
    },
    null,
    2
  );
  try {
    await navigator.clipboard.writeText(text);
    showToast('Copied skeleton bone report to clipboard — paste in chat if any bones need custom mapping!');
  } catch {
    showToast('Copy failed — you can select text in the Bone Inspector box directly.');
  }
});

// Deck & Lighting Controls
document.getElementById('sel-waveform-theme').addEventListener('change', (e) => {
  ranePerformer.setWaveformTheme(e.target.value);
});
document.getElementById('sel-lighting-mood').addEventListener('change', (e) => {
  stage.setLightingMood(e.target.value);
});
bindSlider('slider-audio-gain', 'val-audio-gain', (v) => `${v.toFixed(2)}x`, (v) => {
  appState.audioGain = v;
});

document.getElementById('btn-test-midi').addEventListener('click', () => {
  const count = midiController.loadDemoMidiRoutine();
  document.getElementById('midi-monitor').textContent = midiController.lastEventText;
  showToast(`Playing 4-bar MIDI lights routine (${count} events: RGB pads, filter sweeps, FX paddles & CUE!)`);
});

document.getElementById('btn-clear-midi').addEventListener('click', () => {
  midiController.clearMidiOverride();
  document.getElementById('midi-monitor').textContent = midiController.lastEventText;
  showToast('Cleared MIDI sequence');
});

document.getElementById('btn-download-midi-py').addEventListener('click', () => {
  midiController.downloadMidiRecorderScript();
  showToast('Downloaded record_rane_midi.py — run on your PC/Mac to record Rane Performer USB MIDI to .mid!');
});

const midiRawLogEl = document.getElementById('midi-raw-log');
midiController.onRawLogUpdate = (lines) => {
  if (midiRawLogEl) midiRawLogEl.textContent = lines.join('\n') || 'Raw MIDI monitor waiting...';
};

document.getElementById('btn-connect-midi').addEventListener('click', async () => {
  try {
    const dev = await midiController.connectLiveWebMIDI();
    document.getElementById('midi-monitor').textContent = `Connected: ${dev}`;
    showToast(`MIDI Connected: ${dev} — click "Calibrate MIDI (Learn)" to map your Rane Performer!`);
  } catch (err) {
    const isPolicy = /permission|policy|security/i.test(err.message || '');
    const msg = isPolicy
      ? 'USB Web MIDI is blocked inside embedded preview iframes — open the GitHub Pages URL in Chrome/Edge!'
      : err.message;
    document.getElementById('midi-monitor').textContent = isPolicy
      ? 'USB MIDI blocked by iframe policy — open GitHub Pages URL in Chrome'
      : err.message;
    showToast(msg);
  }
});

const btnLearnMidi = document.getElementById('btn-learn-midi');
btnLearnMidi.addEventListener('click', async () => {
  if (midiController.learnIdx >= 0) {
    midiController.cancelLearnWizard();
    btnLearnMidi.classList.remove('picking');
    btnLearnMidi.textContent = 'Calibrate MIDI (Learn)';
    showToast('MIDI calibration canceled');
    return;
  }
  if (!midiController.access) {
    try {
      const dev = await midiController.connectLiveWebMIDI();
      document.getElementById('midi-monitor').textContent = `Connected: ${dev}`;
    } catch (err) {
      showToast('Connect USB MIDI first (open on GitHub Pages in Chrome/Edge)!');
      return;
    }
  }
  btnLearnMidi.classList.add('picking');
  btnLearnMidi.textContent = 'Cancel Learn';
  midiController.startLearnWizard((prompt, done) => {
    if (done) {
      btnLearnMidi.classList.remove('picking');
      btnLearnMidi.textContent = 'Calibrate MIDI (Learn)';
      if (prompt) {
        document.getElementById('midi-monitor').textContent = prompt;
        showToast(prompt);
      }
    } else if (prompt) {
      document.getElementById('midi-monitor').textContent = `LEARN ${prompt}`;
      showToast(`MIDI LEARN — ${prompt}`);
    }
  });
});

document.getElementById('btn-copy-midi-log').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(midiController.getMidiReportText());
    showToast('Copied MIDI map & raw log to clipboard — paste in chat if any control needs custom mapping!');
  } catch {
    showToast('Copy failed — select text from the Raw MIDI box directly.');
  }
});

bindSlider('slider-manual-xf', 'val-manual-xf', (v) => v.toFixed(2), (v) => {
  appState.manualCrossfader = v;
});
document.getElementById('btn-release-xf').addEventListener('click', () => {
  appState.manualCrossfader = null;
  document.getElementById('val-manual-xf').textContent = 'Auto';
});
document.getElementById('btn-test-pads').addEventListener('click', () => {
  for (let i = 0; i < 16; i++) {
    setTimeout(() => ranePerformer.triggerPad(i), i * 35);
  }
});
document.getElementById('btn-test-backspin').addEventListener('click', () => {
  appState.backspinRemaining = 1.4;
  cameraDirector.setShot('deckL');
  showToast('Backspinning Deck 1 — watch the platter stripe & vertical waveform reverse!');
});

// --- EXPORT & RECORDING ---
function toggleVideoRecording() {
  const topBtn = document.getElementById('btn-record-video');
  const exportBtn = document.getElementById('btn-export-rec-toggle');
  const recChip = document.getElementById('hud-rec-chip');

  if (!exporter.isRecordingVideo) {
    exporter.startVideoRecording(() => {
      topBtn.classList.remove('recording');
      document.getElementById('rec-label').textContent = 'Rec Video';
      exportBtn.textContent = 'Start 60fps Video Capture';
      recChip.classList.add('hidden');
      showToast('Video saved to Downloads (.webm)');
    });
    topBtn.classList.add('recording');
    document.getElementById('rec-label').textContent = 'Stop Rec';
    exportBtn.textContent = 'Stop & Save Video (.webm)';
    recChip.classList.remove('hidden');
    showToast('Recording 60fps stage output...');
  } else {
    exporter.stopVideoRecording();
  }
}

document.getElementById('btn-record-video').addEventListener('click', toggleVideoRecording);
document.getElementById('btn-export-rec-toggle').addEventListener('click', toggleVideoRecording);

const btnMocapRec = document.getElementById('btn-mocap-record');
btnMocapRec.addEventListener('click', () => {
  if (!exporter.isCapturingMotion) {
    exporter.startMotionCapture();
    btnMocapRec.textContent = 'Stop & Download Motion JSON';
    btnMocapRec.classList.add('primary-sub');
    showToast('Capturing 60fps bone + hardware keyframes...');
  } else {
    const count = exporter.stopAndDownloadMotionJSON();
    btnMocapRec.textContent = 'Start Motion JSON Capture';
    btnMocapRec.classList.remove('primary-sub');
    document.getElementById('mocap-status').textContent = `Exported ${count} frames`;
    showToast(`Downloaded Blender mocap JSON (${count} frames)`);
  }
});

document.getElementById('btn-download-blender-py').addEventListener('click', () => {
  exporter.downloadBlenderImportScript();
  showToast('Downloaded blender_import_robodj.py');
});

// --- MAIN 60FPS STUDIO LOOP ---
let lastNow = performance.now();
let fpsFrames = 0;
let fpsAccum = 0;

function animate(now) {
  requestAnimationFrame(animate);

  const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
  lastNow = now;
  const wallSec = now / 1000;

  // FPS telemetry
  fpsFrames++;
  fpsAccum += dt;
  if (fpsAccum >= 0.4) {
    document.getElementById('hud-fps').textContent = String(Math.round(fpsFrames / fpsAccum));
    fpsFrames = 0;
    fpsAccum = 0;
  }

  // Recording timer
  if (exporter.isRecordingVideo) {
    document.getElementById('hud-rec-timer').textContent = `REC ${formatTime(exporter.getRecordingElapsedSec())}`;
  }

  // Update Audio Metrics
  const isSyntheticDemo = appState.mode === 'demo';
  const audioMetrics = audioEngine.update(appState.demoTime, isSyntheticDemo, appState.audioGain);

  let activePose = null;
  let hwOverride = {};

  if (appState.mode === 'demo') {
    if (appState.isPlaying) {
      appState.demoTime += dt;
    }
    const frame = demoPerf.evaluate(appState.demoTime, appState.isPlaying ? dt : 0, ranePerformer);
    activePose = frame.pose;
    hwOverride = frame.hardware;
    if (midiController.hasMidiOverride) {
      midiController.syncToTime(appState.demoTime);
    }
  } else {
    // Video or Live Camera mode
    if (appState.mode === 'video' && sourceVideo.duration) {
      videoScrubber.value = sourceVideo.currentTime;
      updateVideoTimeLabel();
      midiController.syncToTime(sourceVideo.currentTime);
    }

    let tracked;
    let bakedSample = null;
    if (appState.mode === 'video' && !mpTracker.isBaking && mpTracker.bakedFrames.length > 0) {
      // ZERO-LAG 0.0ms BAKED TRACK PLAYBACK!
      bakedSample = mpTracker.sampleBakedFrame(sourceVideo.currentTime);
      tracked = bakedSample.pose;
      if (bakedSample.leftPlatterAngle !== undefined) {
        hwOverride.leftAngle = bakedSample.leftPlatterAngle;
        platterTracker.decks.left.rawAngle = ((bakedSample.leftPlatterAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        platterTracker.decks.left.rpm = bakedSample.leftPlatterRpm;
        platterTracker.decks.left.initialized = true;
      }
      if (bakedSample.rightPlatterAngle !== undefined) {
        hwOverride.rightAngle = bakedSample.rightPlatterAngle;
        platterTracker.decks.right.rawAngle = ((bakedSample.rightPlatterAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        platterTracker.decks.right.rpm = bakedSample.rightPlatterRpm;
        platterTracker.decks.right.initialized = true;
      }
    } else {
      // Ultra-low-latency WASM GPU (or FP16 WebGL fallback) Pose + 21-pt Hands
      tracked = mpTracker.processFrame(sourceVideo, now, dt);

      // True 2-Camera 3D Triangulation: if Overhead phone/.mp4 is active & calibrated,
      // pull millimeter-accurate (X, Z) hands AND unobstructed top-down platters from Overhead!
      const useOverhead = appState.overheadActive && overheadVideo.readyState >= 2 && !!mpTracker.overheadQuadCalib;
      if (appState.overheadActive && !appState.overheadIsLive && appState.mode === 'video' && overheadVideo.duration) {
        // Keep Overhead .MP4 time-locked to Front .MP4 within ±45ms
        const targetOhTime = Math.max(0, Math.min(overheadVideo.duration - 0.02, sourceVideo.currentTime + appState.overheadSyncOffsetSec));
        if (Math.abs(overheadVideo.currentTime - targetOhTime) > 0.045) {
          overheadVideo.currentTime = targetOhTime;
        }
        if (sourceVideo.paused && !overheadVideo.paused) overheadVideo.pause();
        else if (!sourceVideo.paused && overheadVideo.paused) overheadVideo.play().catch(() => {});
      }

      if (useOverhead) {
        mpTracker.processOverheadFrame(overheadVideo, now);
      }

      const platterSource = useOverhead ? overheadVideo : sourceVideo;
      const platterAngles = platterTracker.processVideoFrame(platterSource, now);
      if (platterAngles) {
        if (platterAngles.left !== undefined) hwOverride.leftAngle = platterAngles.left;
        if (platterAngles.right !== undefined) hwOverride.rightAngle = platterAngles.right;
      }

      // Draw Overhead preview overlay (4-corner lock + flat top-down platter spokes + overhead hand dots)
      if (appState.overheadActive) {
        overheadCtx.clearRect(0, 0, overheadCanvas.width, overheadCanvas.height);
        if (overheadQuadPts.length > 0 && appState.pickingDeck === 'overhead') {
          overheadCtx.fillStyle = '#f59e0b';
          for (const pt of overheadQuadPts) {
            overheadCtx.beginPath();
            overheadCtx.arc(pt.x * overheadCanvas.width, pt.y * overheadCanvas.height, 5, 0, Math.PI * 2);
            overheadCtx.fill();
          }
        }
        if (mpTracker.overheadQuadCalib) {
          const cs = mpTracker.overheadQuadCalib.corners;
          overheadCtx.strokeStyle = 'rgba(245, 158, 11, 0.8)';
          overheadCtx.lineWidth = 2;
          overheadCtx.beginPath();
          overheadCtx.moveTo(cs[0].x * overheadCanvas.width, cs[0].y * overheadCanvas.height);
          for (let i = 1; i < 4; i++) overheadCtx.lineTo(cs[i].x * overheadCanvas.width, cs[i].y * overheadCanvas.height);
          overheadCtx.closePath();
          overheadCtx.stroke();
          platterTracker.drawOverlay(overheadCtx, overheadCanvas.width, overheadCanvas.height);
        }
        if (mpTracker.lastOverheadNormHands.length) {
          overheadCtx.fillStyle = '#38bdf8';
          for (const lms of mpTracker.lastOverheadNormHands) {
            for (const p of lms) {
              overheadCtx.beginPath();
              overheadCtx.arc(p.x * overheadCanvas.width, p.y * overheadCanvas.height, 2.5, 0, Math.PI * 2);
              overheadCtx.fill();
            }
          }
        }
      }
    }

    activePose = tracked;

    // Virtual hand-proximity RGB Cue Pad & CUE button flashes when hands dip onto pad banks!
    ranePerformer.checkHandProximityTriggers(tracked.leftHandPos, tracked.rightHandPos);

    // Draw Front Preview Overlay (4-Corner Perspective Trapezoid + Skeleton + 21-pt Hands + Platter Rings if single-cam)
    previewCtx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
    mpTracker.drawDebugOverlay(previewCtx, previewCanvas.width, previewCanvas.height, calibQuadPts);
    if (!mpTracker.overheadQuadCalib) {
      platterTracker.drawOverlay(previewCtx, previewCanvas.width, previewCanvas.height);
    }

    // Update Tracking LED indicators
    document.getElementById('ind-pose').className = 'dot' + (tracked.poseDetected ? ' active' : '');
    document.getElementById('ind-lhand').className = 'dot' + (tracked.leftHandDetected ? ' cyan' : '');
    document.getElementById('ind-rhand').className = 'dot' + (tracked.rightHandDetected ? ' cyan' : '');
    const platterActive = platterTracker.decks.left.enabled || platterTracker.decks.right.enabled;
    document.getElementById('ind-platter').className = 'dot' + (platterActive ? ' warn' : '');

    if (mpTracker.ready && !mpTracker.isBaking) {
      const handCount = (tracked.leftHandDetected ? 1 : 0) + (tracked.rightHandDetected ? 1 : 0);
      const engineTag = bakedSample
        ? '0ms Baked'
        : `${mpTracker.backendMode === 'wasm' ? 'WASM' : 'WebGL'} ${Math.round(mpTracker.lastInferMs)}ms`;
      const camTag = mpTracker.overheadQuadCalib ? ' · Dual-3D' : '';
      document.getElementById('hud-track-status').textContent =
        `${engineTag}${camTag}: ${tracked.poseDetected ? 'Pose' : 'No Pose'} · ${handCount}/2 Hands`;
    }
    if (tracked.inferredCrossfader !== null && !midiController.hasMidiOverride) {
      hwOverride.crossfader = tracked.inferredCrossfader;
    }

    // Apply Scratch-Snap platter contact magnet (if platter spins backwards or scratches, snap nearest hand onto vinyl!)
    if (activePose) {
      activePose = stageOverlay.applyScratchSnap(
        activePose,
        platterTracker,
        bakedSample,
        avatarManager.calibration.deckClampY,
        mpTracker.settings.scratchSnap
      );
    }
  }

  // Test Backspin override (reverse-spins Deck 1 so bidirectional waveform reversal is immediately visible)
  if (appState.backspinRemaining > 0) {
    appState.backspinRemaining = Math.max(0, appState.backspinRemaining - dt);
    const speed = -18.0 * Math.min(1, appState.backspinRemaining / 0.45);
    hwOverride.leftAngle = ranePerformer.state.leftAngle + speed * dt;
  }

  // Merge MIDI & Manual Crossfader overrides
  if (midiController.hasMidiOverride) {
    hwOverride.crossfader = midiController.state.crossfader;
    hwOverride.channelFaders = midiController.state.channelFaders;
    hwOverride.filterKnobs = midiController.state.filterKnobs;
    hwOverride.fxLeft = midiController.state.fxLeft;
    hwOverride.fxRight = midiController.state.fxRight;
    document.getElementById('midi-monitor').textContent = midiController.lastEventText;
  }
  if (appState.manualCrossfader !== null) {
    hwOverride.crossfader = appState.manualCrossfader;
  }

  // Apply Hardware-Driven MIDI IK Contact Pinning & zero-cost Closed-Loop Visual Parity Servo
  if (appState.mode !== 'demo' && activePose) {
    activePose = stageOverlay.applyMidiContactPinning(
      activePose,
      midiController,
      ranePerformer,
      now,
      mpTracker.settings.midiPin
    );
    activePose = stageOverlay.applyParityOffset(activePose);
  }

  // Update 3D Rane Performer, Booth Lighting, Robot Rig, and Virtual Camera Director
  ranePerformer.update(dt, audioMetrics, hwOverride);
  stage.update(audioMetrics);
  avatarManager.update(activePose, audioMetrics);
  cameraDirector.update(wallSec, dt);

  // Capture Blender motion frame if active
  if (exporter.isCapturingMotion) {
    exporter.recordMotionFrame(avatarManager.retargeter, ranePerformer.state);
    document.getElementById('mocap-status').textContent = `${exporter.motionFrames.length} frames captured`;
  }

  renderer.render(scene, camera);

  // Render Photoshop-style translucent video overlay + Dual Skeleton Diff + Big-Stage Calibration UI
  stageOverlay.updateAndDraw({
    videoEl: sourceVideo,
    mpTracker,
    platterTracker,
    avatarManager,
    camera,
    active: appState.mode !== 'demo',
    dt,
    calibQuadPts,
    pickingPrompt: getPickingPrompt()
  });
}

requestAnimationFrame(animate);
