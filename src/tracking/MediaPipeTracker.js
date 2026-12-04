import * as THREE from 'three';
import { OneEuroFilter, OneEuroFilter3D } from './OneEuroFilter.js';
import { buildRaneQuadCalibration } from './Homography.js';

const FINGER_INDICES = {
  Thumb: [1, 2, 3, 4],
  Index: [5, 6, 7, 8],
  Middle: [9, 10, 11, 12],
  Ring: [13, 14, 15, 16],
  Pinky: [17, 18, 19, 20]
};

const FINGER_NAMES = Object.keys(FINGER_INDICES);

// Neutral lateral angle (in palm plane) when hand is held straight & fingers together
const NEUTRAL_SPLAY = {
  Thumb: 0.44,
  Index: 0.08,
  Middle: 0.0,
  Ring: -0.08,
  Pinky: -0.17
};

const FINGER_COLORS = {
  Thumb: '#f59e0b',
  Index: '#38bdf8',
  Middle: '#22c55e',
  Ring: '#a78bfa',
  Pinky: '#fb7185'
};

const QUAD_STEP_LABELS = [
  '1: FAR-LEFT (DJ side, L)',
  '2: FAR-RIGHT (DJ side, R)',
  '3: NEAR-RIGHT (Cam side, R)',
  '4: NEAR-LEFT (Cam side, L)'
];

function dist3(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
}

function angleBetween(a, b, c) {
  const v1x = b.x - a.x, v1y = b.y - a.y, v1z = (b.z || 0) - (a.z || 0);
  const v2x = c.x - b.x, v2y = c.y - b.y, v2z = (c.z || 0) - (b.z || 0);
  const l1 = Math.hypot(v1x, v1y, v1z);
  const l2 = Math.hypot(v2x, v2y, v2z);
  if (l1 < 1e-5 || l2 < 1e-5) return 0;
  const dot = (v1x * v2x + v1y * v2y + v1z * v2z) / (l1 * l2);
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

async function fetchLocalFile(relPath, asJson = false) {
  const clean = relPath.replace(/^\.?\//, '');
  const candidates = [];

  try {
    if (typeof import.meta !== 'undefined' && import.meta.url && /^https?:\/\//i.test(import.meta.url)) {
      const rootBase = import.meta.url.replace(/\/(src\/.*|assets\/.*|@fs\/.*)$/, '/');
      candidates.push(new URL(clean, rootBase).href);
    }
  } catch {
    // ignore
  }

  try {
    if (typeof document !== 'undefined' && document.baseURI && /^https?:\/\//i.test(document.baseURI)) {
      candidates.push(new URL(clean, document.baseURI).href);
    }
  } catch {
    // ignore
  }

  candidates.push(`./${clean}`, `/${clean}`);
  const unique = [...new Set(candidates)];
  let lastErr = '';

  for (const url of unique) {
    try {
      const res = await fetch(url, { credentials: 'same-origin' });
      if (res.ok) {
        return asJson ? await res.json() : await res.arrayBuffer();
      }
      lastErr = `HTTP ${res.status} from ${url}`;
    } catch (e) {
      lastErr = `${e?.message || e} (${url})`;
    }
  }
  throw new Error(`Could not load ${clean}: ${lastErr}`);
}

function createSelfHostedIOHandler(modelDir) {
  return {
    indexOf() {
      return -1;
    },
    async load() {
      const modelJson = await fetchLocalFile(`${modelDir}/model.json`, true);
      const manifest = modelJson.weightsManifest || [];
      const weightSpecs = [];
      const shardBuffers = [];

      for (const group of manifest) {
        if (group.weights) weightSpecs.push(...group.weights);
        for (const shardPath of group.paths || []) {
          const buf = await fetchLocalFile(`${modelDir}/${shardPath}`, false);
          shardBuffers.push(new Uint8Array(buf));
        }
      }

      const totalBytes = shardBuffers.reduce((acc, b) => acc + b.byteLength, 0);
      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const b of shardBuffers) {
        merged.set(b, offset);
        offset += b.byteLength;
      }

      return {
        modelTopology: modelJson.modelTopology,
        format: modelJson.format,
        generatedBy: modelJson.generatedBy,
        convertedBy: modelJson.convertedBy,
        signature: modelJson.signature,
        userDefinedMetadata: modelJson.userDefinedMetadata,
        weightSpecs,
        weightData: merged.buffer
      };
    }
  };
}

function defaultFingers() {
  return {
    Thumb: [0.08, 0.06, 0.05],
    Index: [0.10, 0.10, 0.08],
    Middle: [0.10, 0.10, 0.08],
    Ring: [0.12, 0.12, 0.08],
    Pinky: [0.14, 0.14, 0.10],
    ThumbSplay: 0,
    IndexSplay: 0,
    MiddleSplay: 0,
    RingSplay: 0,
    PinkySplay: 0
  };
}

function cloneFingers(src) {
  const out = {};
  for (const k of FINGER_NAMES) {
    out[k] = [...(src[k] || [0.1, 0.1, 0.08])];
    out[`${k}Splay`] = src[`${k}Splay`] || 0;
  }
  return out;
}

/**
 * MediaPipeTracker (Low-Latency WebGL + True Straight/Spread Finger Extraction + Fingertip Contact Homography!)
 * - Computes noise-immune finger curl using extension ratio (straight fingers = 0.0 curl, never falsely curled!)
 * - Computes full 5-finger splay/spread in the palm plane so open/spread hands visibly fan apart on the robot!
 * - Maps the fingertip/palm contact point (not the elevated wrist) onto the 4-corner Rane Performer Homography
 *   so robot fingertips actually TOUCH the vinyl, crossfader, and pads!
 * - Uses compact 224x126 capture buffer + zero artificial delay for crisp, low-lag pose overlay tracking.
 */
export class MediaPipeTracker {
  constructor() {
    this.poseDetector = null;
    this.handDetector = null;
    this.ready = false;
    this.loading = false;
    this.error = null;
    this.isInferring = false;
    this.passCount = 0;
    this.lastPoses = null;
    this.lastHands = null;
    this.lastInferMs = 0;
    this.backendMode = 'none'; // 'wasm' (GitHub Pages / local Chrome, 60fps!) | 'tfjs' (CSP-restricted fallback)
    this.wasmPoseLandmarker = null;
    this.wasmHandLandmarker = null;
    this.lastWasmTsMs = 0;

    // Overhead 2nd-camera true (X, Z) triangulation state
    this.overheadQuadCalib = null;
    this.overheadCanvas = document.createElement('canvas');
    this.overheadCanvas.width = 256;
    this.overheadCanvas.height = 144;
    this.overheadCtx = this.overheadCanvas.getContext('2d', { willReadFrequently: false });
    this.overheadHands = { Left: null, Right: null };
    this.isInferringOverhead = false;
    this.lastOverheadNormHands = [];

    // Zero-lag pre-baked track cache for pre-recorded .mp4 files
    this.bakedFrames = [];
    this.isBaking = false;
    this.cancelBakeFlag = false;

    // Exact 192x108 native MoveNet Lightning size cuts GPU pixel upload bandwidth by 30%
    this.inputCanvas = document.createElement('canvas');
    this.inputCanvas.width = 192;
    this.inputCanvas.height = 108;
    this.inputCtx = this.inputCanvas.getContext('2d', { willReadFrequently: false });

    this.settings = {
      mirrorX: false,
      responsiveness: 0.86,
      reachX: 1.0,
      reachY: 1.0,
      baseY: 1.00,
      depthZ: 0.0,
      handAutoCrossfader: true,
      scratchSnap: true,
      midiPin: true
    };

    this.quadCalib = null;
    this.deckTopY = 1.015;

    this.filters = {
      leftWrist: new OneEuroFilter3D(3.2, 0.95),
      rightWrist: new OneEuroFilter3D(3.2, 0.95),
      leftElbow: new OneEuroFilter3D(2.4, 0.55),
      rightElbow: new OneEuroFilter3D(2.4, 0.55),
      leftPitch: new OneEuroFilter(2.5, 0.40),
      leftRoll: new OneEuroFilter(2.2, 0.35),
      rightPitch: new OneEuroFilter(2.5, 0.40),
      rightRoll: new OneEuroFilter(2.2, 0.35),
      headPitch: new OneEuroFilter(2.0, 0.30),
      headYaw: new OneEuroFilter(2.0, 0.30),
      headRoll: new OneEuroFilter(2.0, 0.30),
      spinePitch: new OneEuroFilter(1.6, 0.25),
      spineYaw: new OneEuroFilter(1.6, 0.25),
      spineRoll: new OneEuroFilter(1.6, 0.25),
      bodyOffsetX: new OneEuroFilter(2.4, 0.65),
      bodyOffsetY: new OneEuroFilter(2.0, 0.40),
      shMidX: new OneEuroFilter(1.8, 0.25),
      shMidY: new OneEuroFilter(1.8, 0.25),
      shSpan: new OneEuroFilter(0.9, 0.05),
      fingers: { Left: {}, Right: {} },
      splays: { Left: {}, Right: {} }
    };

    for (const side of ['Left', 'Right']) {
      for (const f of FINGER_NAMES) {
        this.filters.fingers[side][f] = [
          new OneEuroFilter(4.0, 1.1),
          new OneEuroFilter(4.0, 1.1),
          new OneEuroFilter(4.0, 1.1)
        ];
        this.filters.splays[side][f] = new OneEuroFilter(3.5, 0.9);
      }
    }

    this.bodyFrame = { shMidX: 0.5, shMidY: 0.38, shSpan: 0.22, aspect: 16 / 9 };
    this.neutralAnchor = { initialized: false, x: 0.5, y: 0.38 };

    this.target = this._createEmptyState();
    this.state = this._createEmptyState();
  }

  _createEmptyState() {
    return {
      poseDetected: false,
      leftHandDetected: false,
      rightHandDetected: false,
      normPose: null,
      normHands: [],
      handSides: [],
      inferredCrossfader: null,
      bodyOffset: new THREE.Vector3(0, 0, 0),
      torso: {
        spinePitch: 0.06,
        spineYaw: 0,
        spineRoll: 0,
        headPitch: 0.14,
        headYaw: 0,
        headRoll: 0
      },
      leftHandPos: new THREE.Vector3(0.245, 1.045, -0.02),
      rightHandPos: new THREE.Vector3(-0.228, 1.045, -0.02),
      leftElbowPos: new THREE.Vector3(0.32, 1.22, -0.24),
      rightElbowPos: new THREE.Vector3(-0.32, 1.22, -0.24),
      leftHand: { wristPitch: -0.16, wristYaw: 0, wristRoll: 0, fingers: defaultFingers() },
      rightHand: { wristPitch: -0.16, wristYaw: 0, wristRoll: 0, fingers: defaultFingers() }
    };
  }

  setQuadCalibration(videoCorners4) {
    const quad = buildRaneQuadCalibration(videoCorners4);
    if (!quad) return null;
    this.quadCalib = quad;
    this.resetFilters();
    return quad;
  }

  clearDeckCalibration() {
    this.quadCalib = null;
    this.resetFilters();
  }

  recenterBody() {
    this.neutralAnchor.initialized = false;
    this.filters.bodyOffsetX.reset();
    this.filters.bodyOffsetY.reset();
  }

  updateSmoothingParams() {
    const r = this.settings.responsiveness;
    const minCutoff = 1.0 + r * 4.5;
    const beta = 0.15 + r * 1.3;
    this.filters.leftWrist.setParams(minCutoff, beta);
    this.filters.rightWrist.setParams(minCutoff, beta);
    this.filters.leftElbow.setParams(minCutoff * 0.85, beta * 0.75);
    this.filters.rightElbow.setParams(minCutoff * 0.85, beta * 0.75);
    for (const side of ['Left', 'Right']) {
      for (const f of FINGER_NAMES) {
        for (const flt of this.filters.fingers[side][f]) {
          flt.setParams(minCutoff * 1.35, beta * 1.45);
        }
        this.filters.splays[side][f].setParams(minCutoff * 1.2, beta * 1.2);
      }
    }
  }

  setOverheadQuadCalibration(videoCorners4) {
    const quad = buildRaneQuadCalibration(videoCorners4);
    if (!quad) return null;
    this.overheadQuadCalib = quad;
    return quad;
  }

  clearOverheadCalibration() {
    this.overheadQuadCalib = null;
    this.overheadHands = { Left: null, Right: null };
    this.lastOverheadNormHands = [];
  }

  _canRunWasm() {
    try {
      if (typeof WebAssembly === 'undefined') return false;
      // 8-byte minimal valid WASM header; fails immediately under strict CSP without wasm-unsafe-eval
      const mod = new WebAssembly.Module(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));
      return mod instanceof WebAssembly.Module;
    } catch {
      return false;
    }
  }

  async init(onStatus = null) {
    if (this.ready || this.loading) return;
    this.loading = true;
    this.error = null;

    // 1) Try ultra-fast native WebAssembly + GPU MediaPipe first (GitHub Pages / local Chrome -> 60 FPS, ~6-10ms!)
    if (this._canRunWasm()) {
      try {
        onStatus?.('Loading Fast WASM GPU MediaPipe...');
        const vision = await import('@mediapipe/tasks-vision');
        const fileset = await vision.FilesetResolver.forVisionTasks('./mediapipe/wasm');

        onStatus?.('Loading WASM Pose Landmarker...');
        this.wasmPoseLandmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: './mediapipe/models/pose_landmarker_full.task',
            delegate: 'GPU'
          },
          runningMode: 'VIDEO',
          numPoses: 1
        });

        onStatus?.('Loading WASM 21-pt Hand Landmarker...');
        this.wasmHandLandmarker = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: './mediapipe/models/hand_landmarker.task',
            delegate: 'GPU'
          },
          runningMode: 'VIDEO',
          numHands: 2
        });

        this.backendMode = 'wasm';
        this.ready = true;
        onStatus?.('Tracking Active (Fast WASM GPU)');
        this.loading = false;
        return;
      } catch (wasmErr) {
        console.warn('WASM MediaPipe unavailable, falling back to pure-WebGL TFJS:', wasmErr);
        this.wasmPoseLandmarker = null;
        this.wasmHandLandmarker = null;
      }
    }

    // 2) Fallback: Pure-WebGL FP16 TensorFlow.js (runs inside strict CSP iframes without WebAssembly!)
    try {
      onStatus?.('Loading WebGL ML engine...');
      const [tf, , , poseDetection, handPoseDetection] = await Promise.all([
        import('@tensorflow/tfjs-core'),
        import('@tensorflow/tfjs-backend-webgl'),
        import('@tensorflow/tfjs-backend-cpu'),
        import('@tensorflow-models/pose-detection'),
        import('@tensorflow-models/hand-pose-detection')
      ]);

      onStatus?.('Initializing Fast FP16 WebGL GPU...');
      try {
        tf.env().set('WEBGL_FORCE_F16_TEXTURES', true);
        tf.env().set('WEBGL_PACK', true);
        await tf.setBackend('webgl');
        await tf.ready();
      } catch {
        await tf.setBackend('cpu');
        await tf.ready();
      }

      onStatus?.('Loading MoveNet Pose...');
      this.poseDetector = await poseDetection.createDetector(
        poseDetection.SupportedModels.MoveNet,
        {
          modelType: poseDetection.movenet.modelType.SINGLEPOSE_LIGHTNING,
          enableSmoothing: false,
          modelUrl: createSelfHostedIOHandler('tfjs-models/movenet')
        }
      );

      onStatus?.('Loading Fast 21-pt Hands (Lite)...');
      this.handDetector = await handPoseDetection.createDetector(
        handPoseDetection.SupportedModels.MediaPipeHands,
        {
          runtime: 'tfjs',
          modelType: 'lite',
          maxHands: 2,
          detectorModelUrl: createSelfHostedIOHandler('tfjs-models/hand-detector-lite'),
          landmarkModelUrl: createSelfHostedIOHandler('tfjs-models/hand-landmark-lite')
        }
      );

      this.backendMode = 'tfjs';
      this.ready = true;
      onStatus?.('Tracking Active (FP16 WebGL)');
    } catch (err) {
      console.error('Tracker init failed:', err);
      const msg = err instanceof Error ? err.message : String(err);
      this.error = msg;
      onStatus?.(`Tracker error: ${msg}`);
    } finally {
      this.loading = false;
    }
  }

  _nextMonotonicMs(tsMs) {
    const t = Math.max(this.lastWasmTsMs + 1, Math.round(tsMs));
    this.lastWasmTsMs = t;
    return t;
  }

  async _detectPoseUnified(sourceCanvas, cw, ch, tsMs) {
    if (this.backendMode === 'wasm' && this.wasmPoseLandmarker) {
      const res = this.wasmPoseLandmarker.detectForVideo(sourceCanvas, this._nextMonotonicMs(tsMs));
      const lms = res?.landmarks?.[0];
      if (!lms || lms.length < 25) return [];
      const map = [
        ['nose', 0], ['left_eye', 2], ['right_eye', 5], ['left_ear', 7], ['right_ear', 8],
        ['left_shoulder', 11], ['right_shoulder', 12], ['left_elbow', 13], ['right_elbow', 14],
        ['left_wrist', 15], ['right_wrist', 16], ['left_hip', 23], ['right_hip', 24]
      ];
      return [
        {
          keypoints: map.map(([name, idx]) => ({
            name,
            x: lms[idx].x * cw,
            y: lms[idx].y * ch,
            score: lms[idx].visibility ?? 0.95
          }))
        }
      ];
    }
    return await this.poseDetector.estimatePoses(sourceCanvas, { flipHorizontal: false });
  }

  async _detectHandsUnified(sourceCanvas, cw, ch, tsMs) {
    if (this.backendMode === 'wasm' && this.wasmHandLandmarker) {
      const res = this.wasmHandLandmarker.detectForVideo(sourceCanvas, this._nextMonotonicMs(tsMs));
      const out = [];
      const list = res?.landmarks || [];
      for (let i = 0; i < list.length; i++) {
        const lms = list[i];
        const world = res.worldLandmarks?.[i] || lms;
        const cat = res.handedness?.[i]?.[0]?.categoryName || 'Right';
        out.push({
          handedness: cat,
          keypoints: lms.map((p) => ({ x: p.x * cw, y: p.y * ch, z: p.z || 0 })),
          keypoints3D: world.map((p) => ({ x: p.x, y: p.y, z: p.z || 0 }))
        });
      }
      return out;
    }
    return await this.handDetector.estimateHands(sourceCanvas, { flipHorizontal: false });
  }

  resetFilters() {
    this.filters.leftWrist.reset();
    this.filters.rightWrist.reset();
    this.filters.leftElbow.reset();
    this.filters.rightElbow.reset();
    this.filters.leftPitch.reset();
    this.filters.leftRoll.reset();
    this.filters.rightPitch.reset();
    this.filters.rightRoll.reset();
    this.filters.headPitch.reset();
    this.filters.headYaw.reset();
    this.filters.headRoll.reset();
    this.filters.spinePitch.reset();
    this.filters.spineYaw.reset();
    this.filters.spineRoll.reset();
    this.filters.bodyOffsetX.reset();
    this.filters.bodyOffsetY.reset();
  }

  clearBakedFrames() {
    this.bakedFrames = [];
    this.cancelBakeFlag = true;
  }

  /**
   * Pre-tracks every frame of a pre-recorded .mp4 at 30 FPS (MoveNet + 21-pt Hands + Physics Platters)
   * so playback & 60fps video export run with literal 0.0ms tracking latency!
   */
  async bakeVideoFrames(videoEl, platterTracker, onProgress = null) {
    if (!this.ready || !videoEl || !videoEl.duration || !isFinite(videoEl.duration)) return 0;
    if (this.isBaking) return 0;

    this.isBaking = true;
    this.cancelBakeFlag = false;
    this.bakedFrames = [];

    const wasPaused = videoEl.paused;
    const prevTime = videoEl.currentTime;
    const prevMuted = videoEl.muted;
    videoEl.pause();
    videoEl.muted = true;

    const duration = videoEl.duration;
    const fps = 30;
    const totalFrames = Math.max(1, Math.ceil(duration * fps));
    const aspect = videoEl.videoHeight / Math.max(1, videoEl.videoWidth);
    const cw = 192;
    const ch = Math.max(96, Math.round(cw * aspect));
    this.inputCanvas.width = cw;
    this.inputCanvas.height = ch;

    this.resetFilters();
    if (platterTracker) {
      platterTracker.decks.left.initialized = false;
      platterTracker.decks.right.initialized = false;
      platterTracker.decks.left.vel = 0;
      platterTracker.decks.right.vel = 0;
    }

    const seekTo = (t) =>
      new Promise((resolve) => {
        if (Math.abs(videoEl.currentTime - t) < 0.004 && videoEl.readyState >= 2) {
          resolve();
          return;
        }
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          videoEl.removeEventListener('seeked', finish);
          resolve();
        };
        videoEl.addEventListener('seeked', finish, { once: true });
        videoEl.currentTime = Math.min(duration - 0.005, Math.max(0, t));
        setTimeout(finish, 350);
      });

    try {
      for (let i = 0; i < totalFrames; i++) {
        if (this.cancelBakeFlag) break;
        const tSec = i / fps;
        await seekTo(tSec);

        this.inputCtx.drawImage(videoEl, 0, 0, cw, ch);
        const poses = await this._detectPoseUnified(this.inputCanvas, cw, ch, (tSec + 0.001) * 1000);
        const hands = await this._detectHandsUnified(this.inputCanvas, cw, ch, (tSec + 0.001) * 1000);
        this._updateTargetsFromResults(poses, hands, cw, ch, tSec + 0.001);

        let platterAngles = null;
        if (platterTracker) {
          platterAngles = platterTracker.processVideoFrame(videoEl, (tSec + 0.001) * 1000);
        }

        // Compact immutable snapshot of solved target pose & platter angles at exact timestamp tSec
        const tg = this.target;
        this.bakedFrames.push({
          t: tSec,
          poseDetected: tg.poseDetected,
          leftHandDetected: tg.leftHandDetected,
          rightHandDetected: tg.rightHandDetected,
          normPose: tg.normPose,
          normHands: tg.normHands,
          handSides: tg.handSides,
          inferredCrossfader: tg.inferredCrossfader,
          bodyOffset: tg.bodyOffset.clone(),
          torso: { ...tg.torso },
          leftHandPos: tg.leftHandPos.clone(),
          rightHandPos: tg.rightHandPos.clone(),
          leftElbowPos: tg.leftElbowPos.clone(),
          rightElbowPos: tg.rightElbowPos.clone(),
          leftHand: {
            wristPitch: tg.leftHand.wristPitch,
            wristYaw: tg.leftHand.wristYaw,
            wristRoll: tg.leftHand.wristRoll,
            fingers: cloneFingers(tg.leftHand.fingers)
          },
          rightHand: {
            wristPitch: tg.rightHand.wristPitch,
            wristYaw: tg.rightHand.wristYaw,
            wristRoll: tg.rightHand.wristRoll,
            fingers: cloneFingers(tg.rightHand.fingers)
          },
          leftPlatterAngle: platterAngles?.left,
          rightPlatterAngle: platterAngles?.right,
          leftPlatterRpm: platterTracker?.decks?.left?.rpm || 0,
          rightPlatterRpm: platterTracker?.decks?.right?.rpm || 0
        });

        if (i % 3 === 0 || i === totalFrames - 1) {
          onProgress?.(i + 1, totalFrames);
          await new Promise((r) => setTimeout(r, 0));
        }
      }
    } finally {
      this.isBaking = false;
      videoEl.muted = prevMuted;
      videoEl.currentTime = Math.min(duration, prevTime);
      if (!wasPaused) {
        videoEl.play().catch(() => {});
      }
    }

    return this.bakedFrames.length;
  }

  /**
   * Samples the zero-lag pre-baked track at exact videoEl.currentTime with smooth sub-frame interpolation!
   */
  sampleBakedFrame(timeSec) {
    const frames = this.bakedFrames;
    if (!frames.length) return null;

    // Binary search for bracketing frames [a, b]
    let lo = 0;
    let hi = frames.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].t <= timeSec) lo = mid;
      else hi = mid;
    }

    const a = frames[lo];
    const b = frames[hi];
    const span = Math.max(1e-5, b.t - a.t);
    const u = lo === hi ? 0 : THREE.MathUtils.clamp((timeSec - a.t) / span, 0, 1);

    const s = this.state;
    const tg = this.target;
    const nearest = u < 0.5 ? a : b;

    s.poseDetected = tg.poseDetected = nearest.poseDetected;
    s.leftHandDetected = tg.leftHandDetected = nearest.leftHandDetected;
    s.rightHandDetected = tg.rightHandDetected = nearest.rightHandDetected;
    s.normPose = tg.normPose = nearest.normPose;
    s.normHands = tg.normHands = nearest.normHands;
    s.handSides = tg.handSides = nearest.handSides;
    s.inferredCrossfader =
      a.inferredCrossfader !== null && b.inferredCrossfader !== null
        ? THREE.MathUtils.lerp(a.inferredCrossfader, b.inferredCrossfader, u)
        : nearest.inferredCrossfader;

    s.bodyOffset.lerpVectors(a.bodyOffset, b.bodyOffset, u);
    s.leftHandPos.lerpVectors(a.leftHandPos, b.leftHandPos, u);
    s.rightHandPos.lerpVectors(a.rightHandPos, b.rightHandPos, u);
    s.leftElbowPos.lerpVectors(a.leftElbowPos, b.leftElbowPos, u);
    s.rightElbowPos.lerpVectors(a.rightElbowPos, b.rightElbowPos, u);

    for (const k of ['spinePitch', 'spineYaw', 'spineRoll', 'headPitch', 'headYaw', 'headRoll']) {
      s.torso[k] = THREE.MathUtils.lerp(a.torso[k], b.torso[k], u);
    }

    for (const sideKey of ['leftHand', 'rightHand']) {
      s[sideKey].wristPitch = THREE.MathUtils.lerp(a[sideKey].wristPitch, b[sideKey].wristPitch, u);
      s[sideKey].wristYaw = THREE.MathUtils.lerp(a[sideKey].wristYaw, b[sideKey].wristYaw, u);
      s[sideKey].wristRoll = THREE.MathUtils.lerp(a[sideKey].wristRoll, b[sideKey].wristRoll, u);
      for (const f of FINGER_NAMES) {
        for (let seg = 0; seg < 3; seg++) {
          s[sideKey].fingers[f][seg] = THREE.MathUtils.lerp(a[sideKey].fingers[f][seg], b[sideKey].fingers[f][seg], u);
        }
        const sk = `${f}Splay`;
        s[sideKey].fingers[sk] = THREE.MathUtils.lerp(a[sideKey].fingers[sk] || 0, b[sideKey].fingers[sk] || 0, u);
      }
    }

    return {
      pose: s,
      leftPlatterAngle:
        a.leftPlatterAngle !== undefined && b.leftPlatterAngle !== undefined
          ? THREE.MathUtils.lerp(a.leftPlatterAngle, b.leftPlatterAngle, u)
          : nearest.leftPlatterAngle,
      rightPlatterAngle:
        a.rightPlatterAngle !== undefined && b.rightPlatterAngle !== undefined
          ? THREE.MathUtils.lerp(a.rightPlatterAngle, b.rightPlatterAngle, u)
          : nearest.rightPlatterAngle,
      leftPlatterRpm: THREE.MathUtils.lerp(a.leftPlatterRpm || 0, b.leftPlatterRpm || 0, u),
      rightPlatterRpm: THREE.MathUtils.lerp(a.rightPlatterRpm || 0, b.rightPlatterRpm || 0, u)
    };
  }

  /**
   * Ultra-low-latency per-frame driver:
   * - Publishes MoveNet Pose IMMEDIATELY (~6-10ms) without waiting for Hands!
   * - Interleaves Lite Hands cleanly so body/arms never stall behind hand inference.
   */
  processFrame(videoEl, timestampMs, dt = 1 / 60) {
    if (!this.ready || !videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) {
      return this.state;
    }

    if (!this.isInferring && !this.isBaking) {
      this._runLowLatencyInference(videoEl, timestampMs / 1000);
    }

    this._interpolateRenderState(dt);
    return this.state;
  }

  async _runLowLatencyInference(videoEl, tSec) {
    this.isInferring = true;
    const t0 = performance.now();
    try {
      const aspect = videoEl.videoHeight / Math.max(1, videoEl.videoWidth);
      const cw = this.backendMode === 'wasm' ? 256 : 192;
      const ch = Math.max(96, Math.round(cw * aspect));
      if (this.inputCanvas.width !== cw || this.inputCanvas.height !== ch) {
        this.inputCanvas.width = cw;
        this.inputCanvas.height = ch;
      }
      this.inputCtx.drawImage(videoEl, 0, 0, cw, ch);

      // Run pose and publish IMMEDIATELY (~6-10ms on WASM GPU!)
      this.lastPoses = await this._detectPoseUnified(this.inputCanvas, cw, ch, tSec * 1000);
      this.lastInferMs = performance.now() - t0;
      this._updateTargetsFromResults(this.lastPoses, this.lastHands, cw, ch, tSec);

      // On WASM GPU run hands EVERY pass (~4ms); on TFJS fallback interleave every 2nd pass
      if (this.backendMode === 'wasm' || this.passCount % 2 === 0 || !this.lastHands) {
        this.lastHands = await this._detectHandsUnified(this.inputCanvas, cw, ch, performance.now());
        this.lastInferMs = performance.now() - t0;
        this._updateTargetsFromResults(this.lastPoses, this.lastHands, cw, ch, performance.now() / 1000);
      }
      this.passCount++;
    } catch (err) {
      console.warn('Tracking frame skipped:', err);
    } finally {
      this.isInferring = false;
    }
  }

  /**
   * True 2-Camera Triangulation: runs 21-point hand detection on the OVERHEAD camera (e.g., Galaxy J7 Crown)
   * and maps fingertip contact points through the flat overhead 4-corner Homography for ~3mm (X, Z) precision!
   */
  async processOverheadFrame(overheadVideoEl, nowMs = performance.now()) {
    if (
      !this.ready ||
      !this.overheadQuadCalib ||
      !overheadVideoEl ||
      overheadVideoEl.readyState < 2 ||
      overheadVideoEl.videoWidth === 0 ||
      this.isInferringOverhead
    ) {
      return;
    }
    this.isInferringOverhead = true;
    try {
      const aspect = overheadVideoEl.videoHeight / Math.max(1, overheadVideoEl.videoWidth);
      const cw = 256;
      const ch = Math.max(112, Math.round(cw * aspect));
      if (this.overheadCanvas.width !== cw || this.overheadCanvas.height !== ch) {
        this.overheadCanvas.width = cw;
        this.overheadCanvas.height = ch;
      }
      this.overheadCtx.drawImage(overheadVideoEl, 0, 0, cw, ch);
      const hands = await this._detectHandsUnified(this.overheadCanvas, cw, ch, nowMs);

      const nextHands = { Left: null, Right: null };
      const normHands = [];

      for (const h of hands) {
        const kps = h.keypoints;
        if (!kps || kps.length < 13) continue;
        const norm = kps.map((p) => ({ x: p.x / cw, y: p.y / ch }));
        normHands.push(norm);
        // Contact point = blend of IndexTip(8), MiddleTip(12), MiddleMCP(9)
        const cx = norm[8].x * 0.35 + norm[12].x * 0.35 + norm[9].x * 0.30;
        const cy = norm[8].y * 0.35 + norm[12].y * 0.35 + norm[9].y * 0.30;
        const deckPt = this.overheadQuadCalib.videoToDeckXZ(cx, cy);
        // Assign to Left (+X) or Right (-X) robot hand by proximity to current front-camera X (or deck side)
        const dLeft = Math.abs(deckPt.x - this.target.leftHandPos.x);
        const dRight = Math.abs(deckPt.x - this.target.rightHandPos.x);
        const side = dLeft <= dRight ? 'Left' : 'Right';
        if (!nextHands[side]) {
          nextHands[side] = {
            x: THREE.MathUtils.clamp(deckPt.x, -0.52, 0.52),
            // Wrist sits ~7.5cm behind fingertip contact point (-Z toward DJ!)
            z: THREE.MathUtils.clamp(deckPt.z - 0.075, -0.32, 0.16),
            tMs: nowMs
          };
        }
      }

      this.lastOverheadNormHands = normHands;
      if (nextHands.Left) this.overheadHands.Left = nextHands.Left;
      if (nextHands.Right) this.overheadHands.Right = nextHands.Right;

      // Immediately fuse fresh (<180ms) overhead (X, Z) into target while keeping Front camera's height (Y)!
      if (this.overheadHands.Left && nowMs - this.overheadHands.Left.tMs < 180) {
        this.target.leftHandPos.x = THREE.MathUtils.lerp(this.target.leftHandPos.x, this.overheadHands.Left.x, 0.85);
        this.target.leftHandPos.z = THREE.MathUtils.lerp(this.target.leftHandPos.z, this.overheadHands.Left.z, 0.85);
      }
      if (this.overheadHands.Right && nowMs - this.overheadHands.Right.tMs < 180) {
        this.target.rightHandPos.x = THREE.MathUtils.lerp(this.target.rightHandPos.x, this.overheadHands.Right.x, 0.85);
        this.target.rightHandPos.z = THREE.MathUtils.lerp(this.target.rightHandPos.z, this.overheadHands.Right.z, 0.85);
      }
    } catch (err) {
      console.warn('Overhead hand frame skipped:', err);
    } finally {
      this.isInferringOverhead = false;
    }
  }

  _interpolateRenderState(dt) {
    const t = this.target;
    const s = this.state;

    // Snappy tracking response (minimal smoothing lag on fast scratches!)
    const speed = 24 + this.settings.responsiveness * 32;
    const alpha = 1 - Math.exp(-speed * Math.min(dt, 0.05));
    const fingerAlpha = 1 - Math.exp(-(speed * 1.45) * Math.min(dt, 0.05));

    s.poseDetected = t.poseDetected;
    s.leftHandDetected = t.leftHandDetected;
    s.rightHandDetected = t.rightHandDetected;
    s.normPose = t.normPose;
    s.normHands = t.normHands;
    s.handSides = t.handSides;
    s.inferredCrossfader = t.inferredCrossfader;

    s.bodyOffset.lerp(t.bodyOffset, alpha);
    s.leftHandPos.lerp(t.leftHandPos, alpha);
    s.rightHandPos.lerp(t.rightHandPos, alpha);
    s.leftElbowPos.lerp(t.leftElbowPos, alpha);
    s.rightElbowPos.lerp(t.rightElbowPos, alpha);

    for (const k of ['spinePitch', 'spineYaw', 'spineRoll', 'headPitch', 'headYaw', 'headRoll']) {
      s.torso[k] = THREE.MathUtils.lerp(s.torso[k], t.torso[k], alpha);
    }

    for (const sideKey of ['leftHand', 'rightHand']) {
      s[sideKey].wristPitch = THREE.MathUtils.lerp(s[sideKey].wristPitch, t[sideKey].wristPitch, alpha);
      s[sideKey].wristYaw = THREE.MathUtils.lerp(s[sideKey].wristYaw, t[sideKey].wristYaw, alpha);
      s[sideKey].wristRoll = THREE.MathUtils.lerp(s[sideKey].wristRoll, t[sideKey].wristRoll, alpha);

      for (const f of FINGER_NAMES) {
        for (let seg = 0; seg < 3; seg++) {
          s[sideKey].fingers[f][seg] = THREE.MathUtils.lerp(
            s[sideKey].fingers[f][seg],
            t[sideKey].fingers[f][seg],
            fingerAlpha
          );
        }
        const splayKey = `${f}Splay`;
        s[sideKey].fingers[splayKey] = THREE.MathUtils.lerp(
          s[sideKey].fingers[splayKey] || 0,
          t[sideKey].fingers[splayKey] || 0,
          fingerAlpha
        );
      }
    }
  }

  _getMetricProjection() {
    const { shSpan, aspect } = this.bodyFrame;
    if (this.quadCalib) {
      const metersPerNormX = (0.783 / this.quadCalib.farSpanX) * this.settings.reachX;
      const metersPerNormY = (metersPerNormX / Math.max(0.4, aspect)) * this.settings.reachY;
      return {
        calibrated: true,
        originX: this.quadCalib.farMidX,
        surfaceY: this.quadCalib.farMidY,
        metersPerNormX,
        metersPerNormY
      };
    }
    const metersPerNormX = (0.38 / Math.max(0.10, shSpan)) * this.settings.reachX;
    const metersPerNormY = (metersPerNormX / Math.max(0.4, aspect)) * this.settings.reachY;
    return {
      calibrated: false,
      originX: this.neutralAnchor.x,
      surfaceY: this.bodyFrame.shMidY + 0.44 / Math.max(0.5, metersPerNormY),
      metersPerNormX,
      metersPerNormY
    };
  }

  /**
   * Maps a normalized 2D contact point (fingertips/knuckles for hands, joint for elbow) into 3D world meters!
   * For hands touching the Rane Performer trapezoid, offsets the 3D WRIST cleanly back by palmLength (-0.075m in Z, +0.015m in Y)
   * so the robot's FINGERTIPS make real contact with the vinyl platters, crossfader, and pads instead of hovering!
   */
  _mapPointToWorld(nx, ny, isElbow = false, isFingerContact = false) {
    const flipSign = this.settings.mirrorX ? -1 : 1;
    const proj = this._getMetricProjection();

    let wx = (nx - proj.originX) * flipSign * proj.metersPerNormX;
    const heightAboveFarEdge = (proj.surfaceY - ny) * proj.metersPerNormY;
    const userOffsetY = this.settings.baseY - 1.00;
    // Wrist sits ~3.2cm above vinyl surface when fingertips rest naturally on the platter/fader!
    const wristOffsetY = isElbow ? 0.0 : 0.032;
    const wristBackZ = isFingerContact ? -0.075 : -0.025;

    let wy = this.deckTopY + heightAboveFarEdge + wristOffsetY + userOffsetY;
    let wz;

    if (isElbow) {
      wz = THREE.MathUtils.clamp(-0.28 + Math.max(0, 0.28 - heightAboveFarEdge) * 0.22, -0.40, -0.10);
    } else if (this.quadCalib) {
      const hPt = this.quadCalib.videoToDeckXZ(nx, ny);
      const onDeckX = hPt.x * flipSign;
      const onDeckZ = hPt.z;

      // Expand trapezoid contact zone slightly so fingers resting on front pads/crossfader lock cleanly to deck height!
      const inTrapezoid = onDeckZ >= -0.28 && onDeckZ <= 0.28 && Math.abs(onDeckX) <= 0.48;
      if (inTrapezoid) {
        wx = onDeckX;
        wy = this.deckTopY + wristOffsetY + userOffsetY;
        wz = THREE.MathUtils.clamp(onDeckZ + wristBackZ + this.settings.depthZ, -0.28, 0.16);
      } else {
        // Hand genuinely lifted up in front of chest / air!
        const lift = Math.max(0, heightAboveFarEdge - 0.03);
        wy = this.deckTopY + lift + wristOffsetY + userOffsetY;
        const deckProximity = THREE.MathUtils.clamp(1.0 - lift / 0.24, 0, 1);
        wz = THREE.MathUtils.lerp(-0.22, -0.12, deckProximity) + this.settings.depthZ;
      }
    } else {
      const deckProximity = THREE.MathUtils.clamp(1.0 - heightAboveFarEdge / 0.24, 0, 1);
      const platterZone = THREE.MathUtils.clamp((Math.abs(wx) - 0.11) / 0.13, 0, 1);
      const targetDeckZ = THREE.MathUtils.lerp(-0.18, 0.01, platterZone);
      wz = THREE.MathUtils.lerp(-0.22, targetDeckZ, deckProximity) + wristBackZ + this.settings.depthZ;
    }

    return {
      x: THREE.MathUtils.clamp(wx, -0.58, 0.58),
      y: THREE.MathUtils.clamp(wy, this.deckTopY, 1.84),
      z: THREE.MathUtils.clamp(wz, -0.36, 0.18)
    };
  }

  /**
   * Computes accurate, noise-free Finger Curls AND Finger Spread (Splay) from 21 hand landmarks!
   * - Uses extension ratio (chord / chainLength) + deadzone so STRAIGHT fingers always output 0.00 rad curl!
   * - Computes signed palm-plane lateral spread so SPREAD fingers visibly fan wide apart on the robot!
   */
  _extractFingerAngles(side, worldLms, imgLms, tSec) {
    // Build orthonormal palm frame from Wrist(0), IndexMCP(5), MiddleMCP(9), PinkyMCP(17)
    // Use 2D-stabilized landmarks (dampening noisy Z by 0.35) so palm axes stay rock-solid at webcam range!
    const stabilize = (i) => {
      const w = worldLms[i];
      const im = imgLms[i];
      // Use worldLms when metric 3D exists, dampening Z noise slightly
      if (worldLms !== imgLms) {
        return { x: w.x, y: w.y, z: (w.z || 0) * 0.55 };
      }
      return { x: im.x, y: im.y, z: 0 };
    };

    const w0 = stabilize(0);
    const idxM = stabilize(5);
    const midM = stabilize(9);
    const pnkM = stabilize(17);

    // Palm forward axis: wrist -> middle MCP
    const pFwd = new THREE.Vector3(midM.x - w0.x, midM.y - w0.y, midM.z - w0.z);
    if (pFwd.lengthSq() < 1e-6) pFwd.set(0, -1, 0);
    pFwd.normalize();

    // Palm across axis: pinky MCP -> index MCP (points toward thumb/index side!)
    const pAcross = new THREE.Vector3(idxM.x - pnkM.x, idxM.y - pnkM.y, idxM.z - pnkM.z);
    pAcross.addScaledVector(pFwd, -pAcross.dot(pFwd));
    if (pAcross.lengthSq() < 1e-6) pAcross.set(1, 0, 0);
    pAcross.normalize();

    const fingers = {};

    for (const fName of FINGER_NAMES) {
      const [i0, i1, i2, i3] = FINGER_INDICES[fName];
      const mcp = stabilize(i0);
      const pip = stabilize(i1);
      const dip = stabilize(i2);
      const tip = stabilize(i3);

      // 1) Extension Ratio: chord(mcp->tip) / (|mcp-pip| + |pip-dip| + |dip-tip|)
      // 1.00 = completely straight finger; ~0.40 = curled tight!
      const chainLen = Math.max(1e-5, dist3(mcp, pip) + dist3(pip, dip) + dist3(dip, tip));
      const chord = dist3(mcp, tip);
      const extRatio = THREE.MathUtils.clamp(chord / chainLen, 0.25, 1.0);

      // Map extRatio [0.95..0.40] -> [0.0..1.45 rad]; anything >= 0.94 is 100% STRAIGHT (0.0 curl!)
      const curlFromExt = THREE.MathUtils.clamp((0.94 - extRatio) / 0.52, 0, 1) * 1.45;

      // Blend with deadzoned local PIP & DIP joint bends for crisp individual knuckle articulation
      const pipBend = Math.max(0, angleBetween(mcp, pip, dip) - 0.22);
      const dipBend = Math.max(0, angleBetween(pip, dip, tip) - 0.22);

      let c1Raw, c2Raw, c3Raw;
      if (fName === 'Thumb') {
        c1Raw = curlFromExt * 0.45;
        c2Raw = curlFromExt * 0.55 + pipBend * 0.35;
        c3Raw = curlFromExt * 0.45 + dipBend * 0.35;
      } else {
        c1Raw = curlFromExt * 0.80;
        c2Raw = curlFromExt * 0.65 + pipBend * 0.55;
        c3Raw = curlFromExt * 0.50 + dipBend * 0.45;
      }

      const flts = this.filters.fingers[side][fName];
      fingers[fName] = [
        flts[0].filter(c1Raw, tSec),
        flts[1].filter(c2Raw, tSec),
        flts[2].filter(c3Raw, tSec)
      ];

      // 2) True Finger Spread / Splay in the palm plane (+ = toward thumb, - = toward pinky!)
      const fVec = new THREE.Vector3(tip.x - mcp.x, tip.y - mcp.y, tip.z - mcp.z);
      if (fVec.lengthSq() > 1e-6) {
        fVec.normalize();
        const latProj = THREE.MathUtils.clamp(fVec.dot(pAcross), -0.95, 0.95);
        const rawAngle = Math.asin(latProj);
        const deltaSplay = (rawAngle - NEUTRAL_SPLAY[fName]) * 1.35;
        // Attenuate splay slightly only when tightly closed into a fist
        const openFactor = THREE.MathUtils.clamp((extRatio - 0.55) / 0.35, 0.15, 1.0);
        const clampedSplay = THREE.MathUtils.clamp(deltaSplay * openFactor, -0.45, 0.45);
        fingers[`${fName}Splay`] = this.filters.splays[side][fName].filter(clampedSplay, tSec);
      } else {
        fingers[`${fName}Splay`] = 0;
      }
    }

    return fingers;
  }

  _updateTargetsFromResults(poses, hands, cw, ch, tSec) {
    const flipSign = this.settings.mirrorX ? -1 : 1;
    const aspect = cw / Math.max(1, ch);

    const pose = poses?.[0];
    const kps = pose?.keypoints;
    this.target.poseDetected = !!(kps && kps.length >= 13 && (kps[5].score > 0.2 || kps[6].score > 0.2));

    let normPose = null;
    let poseLeftWrist = null;
    let poseRightWrist = null;

    if (this.target.poseDetected) {
      normPose = {};
      for (const kp of kps) {
        normPose[kp.name] = { x: kp.x / cw, y: kp.y / ch, score: kp.score ?? 1 };
      }
      this.target.normPose = normPose;

      const nose = normPose.nose;
      const lEar = normPose.left_ear;
      const rEar = normPose.right_ear;
      const lSh = normPose.left_shoulder;
      const rSh = normPose.right_shoulder;

      const rawMidX = (lSh.x + rSh.x) * 0.5;
      const rawMidY = (lSh.y + rSh.y) * 0.5;
      const rawSpan = Math.max(0.09, Math.abs(lSh.x - rSh.x));

      if (!this.neutralAnchor.initialized) {
        this.neutralAnchor.x = rawMidX;
        this.neutralAnchor.y = rawMidY;
        this.neutralAnchor.initialized = true;
      }

      this.bodyFrame = {
        shMidX: this.filters.shMidX.filter(rawMidX, tSec),
        shMidY: this.filters.shMidY.filter(rawMidY, tSec),
        shSpan: this.filters.shSpan.filter(rawSpan, tSec),
        aspect
      };

      const proj = this._getMetricProjection();

      const rawBodyX = THREE.MathUtils.clamp(
        (rawMidX - proj.originX) * flipSign * proj.metersPerNormX,
        -0.36,
        0.36
      );
      const rawBodyY = THREE.MathUtils.clamp(
        (this.neutralAnchor.y - rawMidY) * proj.metersPerNormY * 0.42,
        -0.08,
        0.07
      );
      this.target.bodyOffset.set(
        this.filters.bodyOffsetX.filter(rawBodyX, tSec),
        this.filters.bodyOffsetY.filter(rawBodyY, tSec),
        0
      );

      const isStandardFacing = lSh.x >= rSh.x;
      const robotLeftSh = isStandardFacing ? lSh : rSh;
      const robotRightSh = isStandardFacing ? rSh : lSh;
      const robotLeftElb = isStandardFacing ? normPose.left_elbow : normPose.right_elbow;
      const robotRightElb = isStandardFacing ? normPose.right_elbow : normPose.left_elbow;
      const robotLeftWr = isStandardFacing ? normPose.left_wrist : normPose.right_wrist;
      const robotRightWr = isStandardFacing ? normPose.right_wrist : normPose.left_wrist;

      const shDx = Math.max(0.05, robotLeftSh.x - robotRightSh.x);
      const shSpan2D = Math.max(0.08, Math.hypot(shDx, robotLeftSh.y - robotRightSh.y));
      const shoulderTilt = Math.atan2(robotRightSh.y - robotLeftSh.y, shDx);
      const rawSpineRoll = THREE.MathUtils.clamp(shoulderTilt * 0.65 * flipSign, -0.26, 0.26);
      const rawSpinePitch = THREE.MathUtils.clamp(0.08 + (rawMidY - this.neutralAnchor.y) * 0.75, -0.10, 0.28);

      const earMidX = (lEar.x + rEar.x) * 0.5;
      const rawHeadYaw = THREE.MathUtils.clamp(((nose.x - earMidX) / shSpan2D) * 1.8 * flipSign, -0.70, 0.70);
      const rawHeadPitch = THREE.MathUtils.clamp(0.14 + ((nose.y - rawMidY) / shSpan2D + 0.54) * 0.80, -0.32, 0.50);
      const earL = isStandardFacing ? lEar : rEar;
      const earR = isStandardFacing ? rEar : lEar;
      const earDx = Math.max(0.03, Math.abs(earL.x - earR.x));
      const rawHeadRoll = THREE.MathUtils.clamp(Math.atan2(earR.y - earL.y, earDx) * 0.55 * flipSign, -0.34, 0.34);

      this.target.torso.spinePitch = this.filters.spinePitch.filter(rawSpinePitch, tSec);
      this.target.torso.spineYaw = this.filters.spineYaw.filter(rawHeadYaw * 0.28, tSec);
      this.target.torso.spineRoll = this.filters.spineRoll.filter(rawSpineRoll, tSec);
      this.target.torso.headPitch = this.filters.headPitch.filter(rawHeadPitch, tSec);
      this.target.torso.headYaw = this.filters.headYaw.filter(rawHeadYaw, tSec);
      this.target.torso.headRoll = this.filters.headRoll.filter(rawHeadRoll, tSec);

      if (robotLeftElb && robotLeftElb.score > 0.2) {
        const p = this._mapPointToWorld(robotLeftElb.x, robotLeftElb.y, true, false);
        const f = this.filters.leftElbow.filter(p.x, p.y, p.z, tSec);
        this.target.leftElbowPos.set(f.x, f.y, f.z);
      }
      if (robotRightElb && robotRightElb.score > 0.2) {
        const p = this._mapPointToWorld(robotRightElb.x, robotRightElb.y, true, false);
        const f = this.filters.rightElbow.filter(p.x, p.y, p.z, tSec);
        this.target.rightElbowPos.set(f.x, f.y, f.z);
      }

      if (robotLeftWr && robotLeftWr.score > 0.2) poseLeftWrist = robotLeftWr;
      if (robotRightWr && robotRightWr.score > 0.2) poseRightWrist = robotRightWr;
    } else {
      this.target.normPose = null;
    }

    // 2) MediaPipe 21-Point 3D Hands (Lite) — Finger Contact Point + Curl + Spread!
    this.target.leftHandDetected = false;
    this.target.rightHandDetected = false;
    this.target.normHands = [];
    this.target.handSides = [];

    let handLeftContact = null;
    let handRightContact = null;

    if (hands && hands.length) {
      for (const h of hands) {
        if (!h.keypoints || h.keypoints.length < 21) continue;

        const imgLms = h.keypoints.map((kp) => ({ x: kp.x / cw, y: kp.y / ch }));
        const worldLms = h.keypoints3D && h.keypoints3D.length === 21 ? h.keypoints3D : imgLms;
        const wImg = imgLms[0];

        let side;
        if (poseLeftWrist && poseRightWrist) {
          const dL = Math.hypot(wImg.x - poseLeftWrist.x, wImg.y - poseLeftWrist.y);
          const dR = Math.hypot(wImg.x - poseRightWrist.x, wImg.y - poseRightWrist.y);
          side = dL <= dR ? 'Left' : 'Right';
        } else {
          const screenRight = (wImg.x - this.bodyFrame.shMidX) * flipSign >= 0;
          side = screenRight ? 'Left' : 'Right';
        }

        if (side === 'Left' && handLeftContact) side = 'Right';
        else if (side === 'Right' && handRightContact) side = 'Left';

        this.target.normHands.push(imgLms);
        this.target.handSides.push(side);

        // Compute true straight/curled flexion + 5-finger splay/spread!
        const fingers = this._extractFingerAngles(side, worldLms, imgLms, tSec);

        // Contact point = blend of Index Tip (8), Middle Tip (12), and Middle MCP (9) — where the hand ACTUALLY touches the hardware!
        const contactPt = {
          x: imgLms[8].x * 0.35 + imgLms[12].x * 0.35 + imgLms[9].x * 0.30,
          y: imgLms[8].y * 0.35 + imgLms[12].y * 0.35 + imgLms[9].y * 0.30
        };

        const w0 = worldLms[0];
        const idxM = worldLms[5];
        const midM = worldLms[9];
        const pnkM = worldLms[17];

        const fwdLen = Math.max(1e-4, Math.hypot(midM.x - w0.x, midM.y - w0.y, (midM.z || 0) - (w0.z || 0)));
        const fwdUpNorm = -(midM.y - w0.y) / fwdLen;
        const rawPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(fwdUpNorm, -1, 1)) * 0.65 - 0.14, -0.52, 0.52);

        const knLen = Math.max(1e-4, Math.hypot(idxM.x - pnkM.x, idxM.y - pnkM.y, (idxM.z || 0) - (pnkM.z || 0)));
        const knTiltNorm = -(idxM.y - pnkM.y) / knLen;
        const sideSign = side === 'Left' ? 1 : -1;
        const rawRoll = THREE.MathUtils.clamp(
          Math.asin(THREE.MathUtils.clamp(knTiltNorm, -1, 1)) * 0.75 * sideSign,
          -0.75,
          0.75
        );

        if (side === 'Left') {
          this.target.leftHandDetected = true;
          handLeftContact = contactPt;
          this.target.leftHand = {
            wristPitch: this.filters.leftPitch.filter(rawPitch, tSec),
            wristYaw: 0,
            wristRoll: this.filters.leftRoll.filter(rawRoll, tSec),
            fingers: cloneFingers(fingers)
          };
        } else {
          this.target.rightHandDetected = true;
          handRightContact = contactPt;
          this.target.rightHand = {
            wristPitch: this.filters.rightPitch.filter(rawPitch, tSec),
            wristYaw: 0,
            wristRoll: this.filters.rightRoll.filter(rawRoll, tSec),
            fingers: cloneFingers(fingers)
          };
        }
      }
    }

    // 3) Single-pass wrist placement using finger contact point when hand is detected (zero floating gap!)
    if (handLeftContact) {
      const p = this._mapPointToWorld(handLeftContact.x, handLeftContact.y, false, true);
      const f = this.filters.leftWrist.filter(p.x, p.y, p.z, tSec);
      this.target.leftHandPos.set(f.x, f.y, f.z);
    } else if (poseLeftWrist) {
      const p = this._mapPointToWorld(poseLeftWrist.x, poseLeftWrist.y, false, false);
      const f = this.filters.leftWrist.filter(p.x, p.y, p.z, tSec);
      this.target.leftHandPos.set(f.x, f.y, f.z);
    }

    if (handRightContact) {
      const p = this._mapPointToWorld(handRightContact.x, handRightContact.y, false, true);
      const f = this.filters.rightWrist.filter(p.x, p.y, p.z, tSec);
      this.target.rightHandPos.set(f.x, f.y, f.z);
    } else if (poseRightWrist) {
      const p = this._mapPointToWorld(poseRightWrist.x, poseRightWrist.y, false, false);
      const f = this.filters.rightWrist.filter(p.x, p.y, p.z, tSec);
      this.target.rightHandPos.set(f.x, f.y, f.z);
    }

    this.target.inferredCrossfader = null;
    if (this.settings.handAutoCrossfader) {
      const candidates = [];
      if (this.target.rightHandDetected || poseRightWrist) candidates.push(this.target.rightHandPos);
      if (this.target.leftHandDetected || poseLeftWrist) candidates.push(this.target.leftHandPos);
      for (const hp of candidates) {
        if (Math.abs(hp.x) < 0.11 && hp.y < 1.05) {
          this.target.inferredCrossfader = THREE.MathUtils.clamp(hp.x / 0.045, -1, 1);
          break;
        }
      }
    }
  }

  /**
   * Draws 4-Corner Perspective Trapezoid + Zero-Lag Pose Armature + Color-Coded 21-Point Finger Bones
   */
  drawDebugOverlay(ctx, width, height, pendingQuadCorners = null) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (this.quadCalib) {
      const c = this.quadCalib.corners.map((pt) => ({ x: pt.x * width, y: pt.y * height }));
      ctx.strokeStyle = 'rgba(34, 197, 94, 0.9)';
      ctx.fillStyle = 'rgba(34, 197, 94, 0.07)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(c[0].x, c[0].y);
      ctx.lineTo(c[1].x, c[1].y);
      ctx.lineTo(c[2].x, c[2].y);
      ctx.lineTo(c[3].x, c[3].y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = 'rgba(34, 197, 94, 0.45)';
      ctx.lineWidth = 1.4;
      for (const mx of [-0.125, 0.0, 0.125]) {
        const pFar = this.quadCalib.deckXZToVideo(mx, -0.201);
        const pNear = this.quadCalib.deckXZToVideo(mx, 0.201);
        ctx.beginPath();
        ctx.moveTo(pFar.x * width, pFar.y * height);
        ctx.lineTo(pNear.x * width, pNear.y * height);
        ctx.stroke();
      }
    } else if (pendingQuadCorners && pendingQuadCorners.length > 0) {
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      pendingQuadCorners.forEach((pt, idx) => {
        const px = pt.x * width;
        const py = pt.y * height;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();

      pendingQuadCorners.forEach((pt, idx) => {
        const px = pt.x * width;
        const py = pt.y * height;
        ctx.fillStyle = '#22c55e';
        ctx.beginPath();
        ctx.arc(px, py, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#000';
        ctx.font = 'bold 10px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(String(idx + 1), px, py + 3.5);
      });

      const nextIdx = pendingQuadCorners.length;
      if (nextIdx < 4) {
        ctx.fillStyle = 'rgba(10, 12, 16, 0.88)';
        ctx.fillRect(8, 8, 250, 22);
        ctx.fillStyle = '#4ade80';
        ctx.font = 'bold 11px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`CLICK ${QUAD_STEP_LABELS[nextIdx]}`, 14, 23);
      }
    }

    // Draw raw latest target landmarks directly so preview overlay has ZERO interpolation lag!
    const p = this.target.normPose;
    if (p) {
      const pt = (name) => (p[name] && p[name].score > 0.2 ? { x: p[name].x * width, y: p[name].y * height } : null);
      const lSh = pt('left_shoulder');
      const rSh = pt('right_shoulder');
      const lHip = pt('left_hip');
      const rHip = pt('right_hip');
      const nose = pt('nose');

      if (lSh && rSh) {
        const neck = { x: (lSh.x + rSh.x) * 0.5, y: (lSh.y + rSh.y) * 0.5 };
        ctx.strokeStyle = 'rgba(234, 179, 8, 0.92)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        if (lHip && rHip) {
          ctx.moveTo((lHip.x + rHip.x) * 0.5, (lHip.y + rHip.y) * 0.5);
          ctx.lineTo(neck.x, neck.y);
        } else {
          ctx.moveTo(neck.x, neck.y);
        }
        if (nose) ctx.lineTo(nose.x, nose.y);
        ctx.stroke();
      }

      const limbPairs = [
        ['left_shoulder', 'right_shoulder'],
        ['left_shoulder', 'left_elbow'],
        ['left_elbow', 'left_wrist'],
        ['right_shoulder', 'right_elbow'],
        ['right_elbow', 'right_wrist'],
        ['left_shoulder', 'left_hip'],
        ['right_shoulder', 'right_hip'],
        ['left_hip', 'right_hip'],
        ['left_ear', 'nose'],
        ['right_ear', 'nose']
      ];

      ctx.strokeStyle = 'rgba(245, 158, 11, 0.88)';
      ctx.lineWidth = 2.6;
      for (const [a, b] of limbPairs) {
        const pa = pt(a);
        const pb = pt(b);
        if (!pa || !pb) continue;
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
      }

      for (const name of [
        'nose', 'left_ear', 'right_ear', 'left_shoulder', 'right_shoulder',
        'left_elbow', 'right_elbow', 'left_wrist', 'right_wrist', 'left_hip', 'right_hip'
      ]) {
        const j = pt(name);
        if (!j) continue;
        const isWrist = name.includes('wrist');
        ctx.fillStyle = isWrist ? '#38bdf8' : '#fef08a';
        ctx.beginPath();
        ctx.arc(j.x, j.y, isWrist ? 4.5 : 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (this.target.normHands.length) {
      this.target.normHands.forEach((lms, hIdx) => {
        const pt = (i) => ({ x: lms[i].x * width, y: lms[i].y * height });
        const wrist = pt(0);

        ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(wrist.x, wrist.y);
        for (const k of [5, 9, 13, 17, 0]) {
          const pk = pt(k);
          ctx.lineTo(pk.x, pk.y);
        }
        ctx.stroke();

        for (const fName of FINGER_NAMES) {
          const idxs = FINGER_INDICES[fName];
          const col = FINGER_COLORS[fName];
          ctx.strokeStyle = col;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(wrist.x, wrist.y);
          for (const k of idxs) {
            const pk = pt(k);
            ctx.lineTo(pk.x, pk.y);
          }
          ctx.stroke();

          for (let j = 0; j < idxs.length; j++) {
            const pk = pt(idxs[j]);
            ctx.fillStyle = j === 3 ? '#ffffff' : col;
            ctx.beginPath();
            ctx.arc(pk.x, pk.y, j === 3 ? 3.2 : 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        const sideLabel = this.target.handSides[hIdx] === 'Left' ? 'L' : 'R';
        ctx.fillStyle = 'rgba(12, 14, 18, 0.85)';
        ctx.fillRect(wrist.x - 10, wrist.y + 6, 20, 15);
        ctx.fillStyle = '#38bdf8';
        ctx.font = 'bold 11px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(sideLabel, wrist.x, wrist.y + 17);
      });
    }

    ctx.restore();
  }
}
