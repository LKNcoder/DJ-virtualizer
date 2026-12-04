import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const CAMERA_SHOTS = [
  { id: 'main', key: '1', label: 'Main Booth', dynamic: false },
  { id: 'wide', key: '2', label: 'Wide Stage', dynamic: true },
  { id: 'overhead', key: '3', label: 'Overhead Zoom', dynamic: true },
  { id: 'crane', key: '4', label: 'Crane Sweep', dynamic: true },
  { id: 'dolly', key: '5', label: 'Dolly Orbit', dynamic: true },
  { id: 'crossfader', key: '6', label: 'Fader Macro', dynamic: true },
  { id: 'deckL', key: '7', label: 'Deck 1 Detail', dynamic: true },
  { id: 'hero', key: '8', label: 'Hero Low', dynamic: true },
  { id: 'free', key: '9', label: 'Free Cam', dynamic: false }
];

/**
 * Virtual Camera Director
 * Includes Wide Stage (full booth + studio monitors), Overhead Top-Down breathing zoom,
 * Crane Sweep, Dolly Orbit, Crossfader Macro, Deck Detail, Hero Low, Auto-Director, and Free Cam.
 */
export class CameraDirector {
  constructor(camera, domElement) {
    this.camera = camera;
    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.target.set(0, 1.18, -0.1);
    this.controls.minDistance = 0.28;
    this.controls.maxDistance = 5.5;
    this.controls.maxPolarAngle = Math.PI * 0.49;

    this.activeShot = 'main';
    this.transitionMode = 'cut'; // 'cut' | 'glide'
    this.autoDirector = false;
    this.autoIntervalSec = 5.0;
    this.lastAutoCutTime = 0;
    this.autoCycleOrder = ['wide', 'main', 'overhead', 'crossfader', 'crane', 'deckL', 'dolly', 'hero'];
    this.autoCycleIdx = 0;

    this.onShotChange = null;
    this.setShot('main', true);
  }

  setShot(shotId, immediate = false) {
    this.activeShot = shotId;
    this.controls.enabled = shotId === 'free';
    this.onShotChange?.(shotId);

    if (shotId !== 'free' && (immediate || this.transitionMode === 'cut')) {
      const { pos, target, fov } = this._computeShotPose(shotId, performance.now() / 1000);
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
      this.camera.lookAt(target);
    }
  }

  _computeShotPose(shotId, t) {
    const pos = new THREE.Vector3();
    const target = new THREE.Vector3();
    let fov = 40;

    switch (shotId) {
      case 'wide': {
        const driftX = Math.sin(t * 0.22) * 0.26;
        pos.set(driftX, 1.48, 2.45);
        target.set(0, 1.06, -0.08);
        fov = 44;
        break;
      }
      case 'overhead': {
        const zoomWave = 0.5 + 0.5 * Math.sin(t * 0.42);
        const yHeight = 1.65 + zoomWave * 0.54;
        pos.set(Math.sin(t * 0.18) * 0.03, yHeight, 0.03);
        target.set(0, 1.00, 0.00);
        fov = 40;
        break;
      }
      case 'crane': {
        const s = Math.sin(t * 0.34);
        pos.set(s * 1.48, 1.82 + Math.cos(t * 0.34) * 0.34, 1.75 - Math.abs(s) * 0.25);
        target.set(0, 1.14, -0.06);
        fov = 40;
        break;
      }
      case 'dolly': {
        const ang = Math.sin(t * 0.25) * 0.82;
        const r = 1.98;
        pos.set(Math.sin(ang) * r, 1.44, Math.cos(ang) * r);
        target.set(0, 1.18, -0.08);
        fov = 40;
        break;
      }
      case 'crossfader': {
        const drift = Math.sin(t * 0.65) * 0.035;
        pos.set(-0.16 + drift, 1.23, 0.32);
        target.set(0.0, 1.00, -0.11);
        fov = 32;
        break;
      }
      case 'deckL': {
        const drift = Math.sin(t * 0.5) * 0.04;
        pos.set(0.56 + drift, 1.34, 0.42);
        target.set(0.264, 1.015, 0.044);
        fov = 33;
        break;
      }
      case 'hero': {
        pos.set(Math.sin(t * 0.28) * 0.38, 1.10, 1.26);
        target.set(0, 1.28, -0.18);
        fov = 44;
        break;
      }
      case 'main':
      default: {
        // Real-world matched camera: 63 in (1.60m) high, 40 in (1.016m -> z=1.22m) from front of Performer, ~39 deg lens
        pos.set(0, 1.60, 1.22);
        target.set(0, 1.31, -0.06);
        fov = this.mainFov ?? 39;
        break;
      }
    }
    return { pos, target, fov };
  }

  update(timeSec, dt) {
    if (this.autoDirector && this.activeShot !== 'free') {
      if (timeSec - this.lastAutoCutTime >= this.autoIntervalSec) {
        this.lastAutoCutTime = timeSec;
        this.autoCycleIdx = (this.autoCycleIdx + 1) % this.autoCycleOrder.length;
        this.setShot(this.autoCycleOrder[this.autoCycleIdx], this.transitionMode === 'cut');
      }
    }

    if (this.activeShot === 'free') {
      this.controls.update();
      return;
    }

    const { pos, target, fov } = this._computeShotPose(this.activeShot, timeSec);
    const lerpSpeed = this.transitionMode === 'glide' ? Math.min(1, dt * 3.8) : Math.min(1, dt * 10);

    this.camera.position.lerp(pos, lerpSpeed);
    this.controls.target.lerp(target, lerpSpeed);

    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, fov, lerpSpeed);
      this.camera.updateProjectionMatrix();
    }
    this.camera.lookAt(this.controls.target);
  }
}
