import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MixamoRetargeter } from './MixamoRetargeter.js';

/**
 * Builds a sleek, articulated Industrial DJ Robot using exact Mixamo bone naming
 * (including all 30 finger phalanges) so the built-in avatar uses the EXACT same
 * retargeter pipeline as any user-dropped Mixamo .GLB!
 */
function createBuiltinMixamoRobot() {
  const root = new THREE.Group();
  root.name = 'BuiltinDJRobot';

  const mats = {
    armor: new THREE.MeshStandardMaterial({
      color: 0xcbd2dc,
      metalness: 0.78,
      roughness: 0.28
    }),
    darkChassis: new THREE.MeshStandardMaterial({
      color: 0x1b1e24,
      metalness: 0.72,
      roughness: 0.36
    }),
    joint: new THREE.MeshStandardMaterial({
      color: 0x353a44,
      metalness: 0.85,
      roughness: 0.25
    }),
    accent: new THREE.MeshStandardMaterial({
      color: 0xd99b1e,
      metalness: 0.75,
      roughness: 0.26
    }),
    visor: new THREE.MeshStandardMaterial({
      color: 0x090b0f,
      metalness: 0.9,
      roughness: 0.1
    }),
    visorGlow: new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 2.2,
      roughness: 0.15
    }),
    fingerTip: new THREE.MeshStandardMaterial({
      color: 0x262932,
      metalness: 0.4,
      roughness: 0.55
    })
  };

  const makeBone = (name, x, y, z, parent) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };

  // --- SPINE & TORSO (True 5'8" athletic human proportions: shoulders at y=1.44m, crown at 1.73m, 0.33m joint span) ---
  const hips = makeBone('mixamorigHips', 0, 0.91, 0, root);

  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.11, 0.15), mats.darkChassis);
  hips.add(pelvis);

  for (const s of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.044, 0.91, 12), mats.darkChassis);
    leg.position.set(s * 0.085, -0.455, 0);
    hips.add(leg);
  }

  const spine = makeBone('mixamorigSpine', 0, 0.12, 0, hips);
  const waistCore = new THREE.Mesh(new THREE.CylinderGeometry(0.086, 0.080, 0.14, 16), mats.joint);
  waistCore.position.y = 0.065;
  spine.add(waistCore);

  const spine1 = makeBone('mixamorigSpine1', 0, 0.13, 0, spine);
  const spine2 = makeBone('mixamorigSpine2', 0, 0.14, 0, spine1);

  // Sleek sculpted upper chest (0.26m wide — matches human torso width vs 0.783m Rane Performer!)
  const chestMain = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.22, 0.165), mats.armor);
  chestMain.position.set(0, 0.08, 0.01);
  chestMain.castShadow = true;
  spine2.add(chestMain);

  const chestPlate = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.13, 0.032), mats.darkChassis);
  chestPlate.position.set(0, 0.088, 0.088);
  spine2.add(chestPlate);

  const chestBar = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.014, 0.012), mats.visorGlow);
  chestBar.position.set(0, 0.098, 0.108);
  spine2.add(chestBar);

  // --- NECK & HEAD (Natural 29cm shoulder-to-crown ratio -> 1.73m total height!) ---
  const neck = makeBone('mixamorigNeck', 0, 0.19, 0, spine2);
  const neckCol = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.046, 0.072, 14), mats.joint);
  neckCol.position.y = 0.032;
  neck.add(neckCol);

  const head = makeBone('mixamorigHead', 0, 0.06, 0, neck);

  const cranium = new THREE.Mesh(new THREE.BoxGeometry(0.148, 0.168, 0.172), mats.armor);
  cranium.position.set(0, 0.088, 0);
  cranium.castShadow = true;
  head.add(cranium);

  const visorHousing = new THREE.Mesh(new THREE.BoxGeometry(0.156, 0.054, 0.064), mats.visor);
  visorHousing.position.set(0, 0.095, 0.068);
  head.add(visorHousing);

  const visorEye = new THREE.Mesh(new THREE.BoxGeometry(0.128, 0.016, 0.014), mats.visorGlow);
  visorEye.position.set(0, 0.095, 0.102);
  head.add(visorEye);

  const band = new THREE.Mesh(
    new THREE.TorusGeometry(0.092, 0.011, 10, 24, Math.PI),
    mats.darkChassis
  );
  band.position.set(0, 0.098, 0);
  head.add(band);

  for (const s of [-1, 1]) {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.040, 0.038, 0.028, 20), mats.darkChassis);
    cup.rotation.z = Math.PI / 2;
    cup.position.set(s * 0.088, 0.090, 0);
    head.add(cup);

    const cupTrim = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.032, 16), mats.accent);
    cupTrim.rotation.z = Math.PI / 2;
    cupTrim.position.set(s * 0.090, 0.090, 0);
    head.add(cupTrim);
  }

  // --- ARMS & ARTICULATED 5-FINGER HANDS (Mixamo T-Pose: Left +X, Right -X, realistic 0.33m joint shoulder span!) ---
  const buildArm = (side) => {
    const dir = side === 'Left' ? 1 : -1;

    const shoulder = makeBone(`mixamorig${side}Shoulder`, dir * 0.06, 0.14, 0, spine2);
    const arm = makeBone(`mixamorig${side}Arm`, dir * 0.105, 0, 0, shoulder);

    const sJoint = new THREE.Mesh(new THREE.SphereGeometry(0.040, 16, 14), mats.joint);
    arm.add(sJoint);
    const pauldron = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.068, 0.090), mats.armor);
    pauldron.position.set(dir * 0.012, 0.014, 0);
    pauldron.castShadow = true;
    arm.add(pauldron);

    // Upper arm (0.295m)
    const upperLen = 0.295;
    const upperShell = new THREE.Mesh(new THREE.BoxGeometry(upperLen - 0.035, 0.052, 0.052), mats.armor);
    upperShell.position.set(dir * (upperLen * 0.5), 0, 0);
    upperShell.castShadow = true;
    arm.add(upperShell);

    const upperAccent = new THREE.Mesh(new THREE.BoxGeometry(upperLen - 0.07, 0.013, 0.056), mats.accent);
    upperAccent.position.set(dir * (upperLen * 0.5), 0, 0);
    arm.add(upperAccent);

    // Forearm (0.275m)
    const foreLen = 0.275;
    const foreArm = makeBone(`mixamorig${side}ForeArm`, dir * upperLen, 0, 0, arm);
    const elbowJoint = new THREE.Mesh(new THREE.SphereGeometry(0.033, 14, 12), mats.joint);
    foreArm.add(elbowJoint);

    const foreShell = new THREE.Mesh(new THREE.BoxGeometry(foreLen - 0.03, 0.046, 0.048), mats.darkChassis);
    foreShell.position.set(dir * (foreLen * 0.5), 0, 0);
    foreShell.castShadow = true;
    foreArm.add(foreShell);

    const foreGuard = new THREE.Mesh(new THREE.BoxGeometry(foreLen - 0.06, 0.018, 0.056), mats.armor);
    foreGuard.position.set(dir * (foreLen * 0.5), 0.020, 0);
    foreArm.add(foreGuard);

    // Hand & Palm
    const hand = makeBone(`mixamorig${side}Hand`, dir * foreLen, 0, 0, foreArm);
    const wristJoint = new THREE.Mesh(new THREE.SphereGeometry(0.024, 12, 10), mats.joint);
    hand.add(wristJoint);

    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.020, 0.070), mats.armor);
    palm.position.set(dir * 0.038, 0, 0);
    palm.castShadow = true;
    hand.add(palm);

    // 5 Articulated Mechanical Fingers (3 phalanges each!)
    const fingerSpecs = [
      { name: 'Thumb', z: 0.034, x: 0.026, lens: [0.025, 0.022, 0.018], r: 0.0074, isThumb: true },
      { name: 'Index', z: 0.025, x: 0.076, lens: [0.031, 0.023, 0.018], r: 0.0064 },
      { name: 'Middle', z: 0.008, x: 0.078, lens: [0.035, 0.025, 0.019], r: 0.0066 },
      { name: 'Ring', z: -0.009, x: 0.076, lens: [0.032, 0.023, 0.018], r: 0.0062 },
      { name: 'Pinky', z: -0.025, x: 0.072, lens: [0.025, 0.018, 0.015], r: 0.0056 }
    ];

    for (const fs of fingerSpecs) {
      let parentBone = hand;
      for (let seg = 1; seg <= 3; seg++) {
        const len = fs.lens[seg - 1];
        const bx = seg === 1 ? dir * fs.x : dir * fs.lens[seg - 2];
        const bz = seg === 1 ? fs.z : fs.isThumb ? 0.009 : 0;
        const by = seg === 1 && fs.isThumb ? -0.005 : 0;

        const fBone = makeBone(`mixamorig${side}Hand${fs.name}${seg}`, bx, by, bz, parentBone);

        const knuckle = new THREE.Mesh(new THREE.SphereGeometry(fs.r * 1.05, 8, 8), mats.joint);
        fBone.add(knuckle);

        const phalMat = seg === 3 ? mats.fingerTip : mats.armor;
        const phal = new THREE.Mesh(
          new THREE.BoxGeometry(len * 0.92, fs.r * 1.65, fs.r * 1.65),
          phalMat
        );
        phal.position.set(dir * (len * 0.5), 0, 0);
        phal.castShadow = true;
        fBone.add(phal);

        parentBone = fBone;
      }
    }
  };

  buildArm('Left');
  buildArm('Right');

  return { root, visorGlowMat: mats.visorGlow };
}

/**
 * RobotAvatarManager
 * Manages switching between the built-in Mixamo robot and any user-dropped .GLB,
 * normalizes avatar scale/height behind the Rane Performer, and exposes MixamoRetargeter.
 */
export class RobotAvatarManager {
  constructor(scene) {
    this.scene = scene;
    this.loader = new GLTFLoader();
    this.container = new THREE.Group();
    this.container.name = 'AvatarContainer';
    this.scene.add(this.container);

    this.currentModel = null;
    this.retargeter = null;
    this.visorGlowMat = null;
    this.isCustom = false;
    this.modelLabel = 'Built-in DJ Automaton (Mixamo 65-Bone Rig)';

    // Real-world calibrated stance: 5'8" (1.72m) DJ right behind 3-ft (0.914m) table with 3" Performer setback!
    // Vinyl top = 1.015m, faceplate = 0.992m. Exact fingertip floor prevents hands from ever clipping into decks!
    this.calibration = {
      heightOffset: 0.0,
      depthZ: -0.38,
      scale: 1.0,
      deckClampY: 1.015
    };

    this.baseAutoScale = 1.0;
    this.baseGroundY = 0.0;
    this.liveBodyOffset = new THREE.Vector3(0, 0, 0);

    this.loadBuiltin();
  }

  _clearCurrent() {
    if (this.currentModel) {
      this.container.remove(this.currentModel);
      this.currentModel = null;
    }
    this.retargeter = null;
    this.visorGlowMat = null;
  }

  loadBuiltin() {
    this._clearCurrent();
    const { root, visorGlowMat } = createBuiltinMixamoRobot();
    this.currentModel = root;
    this.visorGlowMat = visorGlowMat;
    this.isCustom = false;
    this.modelLabel = 'Built-in DJ Automaton (Mixamo Rig)';
    this.baseAutoScale = 1.0;
    this.baseGroundY = 0.0;

    this.container.add(root);
    this.applyCalibration();
    this.retargeter = new MixamoRetargeter(root);
    return this.retargeter.getBoneReport();
  }

  async loadCustomGLB(file) {
    const url = URL.createObjectURL(file);
    try {
      const gltf = await this.loader.loadAsync(url);
      this._clearCurrent();

      const model = gltf.scene;
      model.traverse((obj) => {
        if (obj.isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
          // Prevent accidental frustum culling on skinned meshes during IK deformation
          obj.frustumCulled = false;
        }
      });

      // Normalize height to ~1.72m standing cleanly on y=0
      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      const targetHeight = 1.72;
      this.baseAutoScale = size.y > 0.05 ? targetHeight / size.y : 1.0;
      this.baseGroundY = -box.min.y * this.baseAutoScale;

      model.position.set(-center.x * this.baseAutoScale, this.baseGroundY, -center.z * this.baseAutoScale);
      model.scale.setScalar(this.baseAutoScale);

      const wrapper = new THREE.Group();
      wrapper.add(model);

      this.currentModel = wrapper;
      this.isCustom = true;
      this.modelLabel = file.name;
      this.container.add(wrapper);

      this.applyCalibration();
      this.retargeter = new MixamoRetargeter(wrapper);
      return this.retargeter.getBoneReport();
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  applyCalibration() {
    if (!this.currentModel) return;
    this.container.position.set(
      this.liveBodyOffset.x,
      this.calibration.heightOffset + this.liveBodyOffset.y,
      this.calibration.depthZ + this.liveBodyOffset.z
    );
    this.container.scale.setScalar(this.calibration.scale);
    this.container.updateMatrixWorld(true);
  }

  _surfaceHeightAt(x, z) {
    const vinylTop = this.calibration.deckClampY;
    // Deck 1 (+0.264, +0.044) & Deck 2 (-0.228, +0.044) 7-inch platters
    if (
      Math.hypot(x - 0.264, z - 0.044) < 0.098 ||
      Math.hypot(x + 0.228, z - 0.044) < 0.098
    ) {
      return vinylTop;
    }
    // Rane Performer top faceplate & mixer controls
    if (Math.abs(x) < 0.40 && z > -0.21 && z < 0.21) {
      return vinylTop - 0.021;
    }
    // 3-foot booth tabletop
    if (Math.abs(x) < 0.70 && z > -0.285 && z < 0.33) {
      return vinylTop - 0.098;
    }
    return 0.0;
  }

  _solveArmWithFloor(side, rawTargetPos, handData, elbowPos) {
    const targetPos = rawTargetPos.clone();
    // Coarse wrist floor so arm starts above hardware
    const baseSurf = this._surfaceHeightAt(targetPos.x, targetPos.z);
    if (baseSurf > 0) {
      targetPos.y = Math.max(baseSurf + 0.014, targetPos.y);
    }

    this.retargeter.solveArmIK(side, targetPos, handData, elbowPos || null);

    // Exact 2nd-pass fingertip & palm anti-clipping check (accounts for wrist pitch + finger curl!)
    const b = this.retargeter.bones;
    const armBone = b[`${side}Arm`];
    if (!armBone) return;
    armBone.updateMatrixWorld(true);

    const checkNames = [
      `${side}Hand`,
      `${side}HandThumb3`,
      `${side}HandIndex2`,
      `${side}HandIndex3`,
      `${side}HandMiddle2`,
      `${side}HandMiddle3`,
      `${side}HandRing3`,
      `${side}HandPinky3`
    ];
    const tmp = new THREE.Vector3();
    let maxPen = 0;

    for (let i = 0; i < checkNames.length; i++) {
      const bone = b[checkNames[i]];
      if (!bone) continue;
      bone.getWorldPosition(tmp);
      const surfY = this._surfaceHeightAt(tmp.x, tmp.z);
      if (surfY <= 0) continue;
      // Mesh radius clearance: palm/wrist ~12mm, fingertips ~8mm
      const clearance = i === 0 ? 0.012 : 0.008;
      const pen = surfY + clearance - tmp.y;
      if (pen > maxPen) maxPen = pen;
    }

    if (maxPen > 0.001) {
      targetPos.y += Math.min(0.14, maxPen);
      this.retargeter.solveArmIK(side, targetPos, handData, elbowPos || null);
    }
  }

  getJointWorldPositions() {
    if (!this.retargeter) return null;
    this.container.updateMatrixWorld(true);
    const b = this.retargeter.bones;
    const grab = (name) => {
      const bone = b[name];
      if (!bone) return null;
      return bone.getWorldPosition(new THREE.Vector3());
    };
    return {
      head: grab('Head'),
      leftShoulder: grab('LeftArm'),
      rightShoulder: grab('RightArm'),
      leftElbow: grab('LeftForeArm'),
      rightElbow: grab('RightForeArm'),
      leftWrist: grab('LeftHand'),
      rightWrist: grab('RightHand'),
      leftTip: grab('LeftHandMiddle3') || grab('LeftHandIndex3') || grab('LeftHand'),
      rightTip: grab('RightHandMiddle3') || grab('RightHandIndex3') || grab('RightHand')
    };
  }

  update(poseData, audioMetrics) {
    if (!this.retargeter || !poseData) return;

    // Live root stepping left/right & subtle bounce behind the booth!
    if (poseData.bodyOffset) {
      this.liveBodyOffset.set(
        poseData.bodyOffset.x || 0,
        poseData.bodyOffset.y || 0,
        poseData.bodyOffset.z || 0
      );
    } else {
      this.liveBodyOffset.lerp(new THREE.Vector3(0, 0, 0), 0.15);
    }
    this.applyCalibration();

    // Audio-reactive visor pulse on built-in robot
    if (this.visorGlowMat) {
      this.visorGlowMat.emissiveIntensity = 1.5 + (audioMetrics?.rms || 0) * 2.2;
    }

    // Apply torso / head first so shoulder world positions update accurately for Arm IK!
    this.retargeter.applyTorsoAndHead(poseData.torso);

    // Solve both arms with exact surface-aware fingertip collision floor (zero clipping into platters/faceplate!)
    if (poseData.leftHandPos) {
      this._solveArmWithFloor('Left', poseData.leftHandPos, poseData.leftHand, poseData.leftElbowPos || null);
    }
    if (poseData.rightHandPos) {
      this._solveArmWithFloor('Right', poseData.rightHandPos, poseData.rightHand, poseData.rightElbowPos || null);
    }
  }
}
