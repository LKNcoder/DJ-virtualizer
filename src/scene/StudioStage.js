import * as THREE from 'three';

/**
 * StudioStage
 * Matte industrial DJ booth that naturally occludes the robot from the waist down,
 * paired with studio monitors and switchable pro-lighting rigs.
 */
export class StudioStage {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.lights = {};
    this.accentBars = [];
    this.speakerCones = [];
    this.lightingMood = 'warm-club';

    this._buildFloorAndBackdrop();
    this._buildDJBooth();
    this._buildMonitors();
    this._buildLighting();
    this.setLightingMood('warm-club');
  }

  _buildFloorAndBackdrop() {
    // Matte studio floor
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14),
      new THREE.MeshStandardMaterial({
        color: 0x0d0e11,
        roughness: 0.72,
        metalness: 0.18
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.group.add(floor);

    // Curved dark studio cyclorama backdrop behind the DJ
    const backWall = new THREE.Mesh(
      new THREE.CylinderGeometry(4.8, 4.8, 4.2, 32, 1, true, Math.PI * 0.65, Math.PI * 0.7),
      new THREE.MeshStandardMaterial({
        color: 0x101216,
        roughness: 0.92,
        metalness: 0.05,
        side: THREE.BackSide
      })
    );
    backWall.position.set(0, 2.1, 0.2);
    this.group.add(backWall);

    // Architectural vertical acoustic slats behind the booth
    const slatMat = new THREE.MeshStandardMaterial({
      color: 0x17191f,
      roughness: 0.78,
      metalness: 0.2
    });
    const slatGeo = new THREE.BoxGeometry(0.055, 2.8, 0.04);
    for (let i = -8; i <= 8; i++) {
      const slat = new THREE.Mesh(slatGeo, slatMat);
      slat.position.set(i * 0.22, 1.4, -1.75);
      slat.receiveShadow = true;
      this.group.add(slat);
    }

    // Subtle vertical architectural light strips behind slats (amber/warm studio wash)
    const barGeo = new THREE.BoxGeometry(0.018, 2.1, 0.018);
    for (const x of [-1.25, -0.45, 0.45, 1.25]) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x2a241a,
        emissive: 0xd97706,
        emissiveIntensity: 1.2
      });
      const bar = new THREE.Mesh(barGeo, mat);
      bar.position.set(x, 1.45, -1.68);
      this.group.add(bar);
      this.accentBars.push(mat);
    }
  }

  _buildDJBooth() {
    // Solid industrial DJ table (0 -> 0.92m high) to cleanly occlude the robot from waist down
    const boothGroup = new THREE.Group();

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x14161a,
      roughness: 0.52,
      metalness: 0.68
    });
    const frontFacadeMat = new THREE.MeshStandardMaterial({
      color: 0x111317,
      roughness: 0.64,
      metalness: 0.42
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x3b3f4a,
      roughness: 0.32,
      metalness: 0.85
    });

    // Heavy tabletop slab: exact 3-foot (0.914m) table height, 3-inch (0.076m) DJ-side setback (-0.277m -> +0.320m)
    const tabletop = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.045, 0.597), steelMat);
    tabletop.position.set(0, 0.8915, 0.0215);
    tabletop.castShadow = true;
    tabletop.receiveShadow = true;
    boothGroup.add(tabletop);

    // Solid waist-down front acoustic facade (recessed slightly under DJ lip for natural leg/stance room)
    const frontPanel = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.869, 0.52), frontFacadeMat);
    frontPanel.position.set(0, 0.4345, 0.035);
    frontPanel.castShadow = true;
    frontPanel.receiveShadow = true;
    boothGroup.add(frontPanel);

    // Machined brushed trim rails on front of booth
    for (const y of [0.864, 0.08]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.014, 0.014), trimMat);
      rail.position.set(0, y, 0.30);
      boothGroup.add(rail);
    }

    // Subtle recessed amber floor-wash LED strip under front lip
    const lipMat = new THREE.MeshStandardMaterial({
      color: 0x1a1510,
      emissive: 0xeab308,
      emissiveIntensity: 0.9
    });
    const lipStrip = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.008, 0.008), lipMat);
    lipStrip.position.set(0, 0.852, 0.298);
    boothGroup.add(lipStrip);
    this.accentBars.push(lipMat);

    this.group.add(boothGroup);
  }

  _buildMonitors() {
    // Left & right studio booth monitors on heavy stands
    const cabMat = new THREE.MeshStandardMaterial({
      color: 0x15171b,
      roughness: 0.6,
      metalness: 0.35
    });
    const coneMat = new THREE.MeshStandardMaterial({
      color: 0xd99b1e,
      roughness: 0.45,
      metalness: 0.3
    });
    const standMat = new THREE.MeshStandardMaterial({
      color: 0x1e2127,
      roughness: 0.4,
      metalness: 0.78
    });

    for (const side of [-1, 1]) {
      const monGroup = new THREE.Group();
      monGroup.position.set(side * 0.95, 0, -0.05);
      monGroup.rotation.y = -side * 0.34;

      // Stand base + pole
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.025, 24), standMat);
      base.position.y = 0.0125;
      monGroup.add(base);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.04, 16), standMat);
      pole.position.y = 0.53;
      monGroup.add(pole);

      // Monitor cabinet
      const cab = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.36, 0.25), cabMat);
      cab.position.y = 1.22;
      cab.castShadow = true;
      monGroup.add(cab);

      // Woofer cone (pulses with low-end bass!)
      const woofer = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.055, 0.018, 28), coneMat);
      woofer.rotation.x = Math.PI / 2;
      woofer.position.set(0, 1.15, 0.125);
      monGroup.add(woofer);
      this.speakerCones.push(woofer);

      // Tweeter dome
      const tweeter = new THREE.Mesh(new THREE.SphereGeometry(0.024, 16, 12), standMat);
      tweeter.position.set(0, 1.31, 0.125);
      monGroup.add(tweeter);

      this.group.add(monGroup);
    }
  }

  _buildLighting() {
    this.lights.hemi = new THREE.HemisphereLight(0xdbeafe, 0x1c1917, 0.65);
    this.scene.add(this.lights.hemi);

    // Overhead key softbox illuminating hands & Rane Performer cleanly
    this.lights.key = new THREE.SpotLight(0xfff7ed, 3.8, 10, Math.PI * 0.32, 0.55, 1.2);
    this.lights.key.position.set(0.15, 2.95, 1.25);
    this.lights.key.target.position.set(0, 1.0, -0.05);
    this.lights.key.castShadow = true;
    this.lights.key.shadow.mapSize.set(1024, 1024);
    this.lights.key.shadow.bias = -0.0005;
    this.scene.add(this.lights.key);
    this.scene.add(this.lights.key.target);

    // Warm amber rim light from rear-left
    this.lights.rimA = new THREE.PointLight(0xf59e0b, 2.8, 6.5, 1.5);
    this.lights.rimA.position.set(-1.35, 2.0, -1.1);
    this.scene.add(this.lights.rimA);

    // Cool steel-cyan rim light from rear-right for crisp metallic silhouette
    this.lights.rimB = new THREE.PointLight(0x38bdf8, 2.2, 6.5, 1.5);
    this.lights.rimB.position.set(1.35, 1.95, -1.05);
    this.scene.add(this.lights.rimB);

    // Subtle deck bounce fill so robot face & hands stay legible
    this.lights.fill = new THREE.PointLight(0xe2e8f0, 0.9, 3.2, 1.8);
    this.lights.fill.position.set(0, 1.22, 0.65);
    this.scene.add(this.lights.fill);
  }

  setLightingMood(mood) {
    this.lightingMood = mood;
    if (mood === 'daylight') {
      this.scene.background = new THREE.Color(0x1b1e24);
      this.scene.fog = new THREE.FogExp2(0x1b1e24, 0.08);
      this.lights.hemi.intensity = 1.25;
      this.lights.key.intensity = 4.6;
      this.lights.key.color.setHex(0xffffff);
      this.lights.rimA.color.setHex(0xe2e8f0);
      this.lights.rimA.intensity = 2.0;
      this.lights.rimB.color.setHex(0xbae6fd);
      this.lights.rimB.intensity = 1.8;
      this.accentBars.forEach((m) => m.emissive.setHex(0x94a3b8));
    } else if (mood === 'dark-amber') {
      this.scene.background = new THREE.Color(0x09090b);
      this.scene.fog = new THREE.FogExp2(0x09090b, 0.14);
      this.lights.hemi.intensity = 0.35;
      this.lights.key.intensity = 3.2;
      this.lights.key.color.setHex(0xfef3c7);
      this.lights.rimA.color.setHex(0xf59e0b);
      this.lights.rimA.intensity = 3.8;
      this.lights.rimB.color.setHex(0xd97706);
      this.lights.rimB.intensity = 2.4;
      this.accentBars.forEach((m) => m.emissive.setHex(0xf59e0b));
    } else {
      // 'warm-club' default
      this.scene.background = new THREE.Color(0x0c0d10);
      this.scene.fog = new THREE.FogExp2(0x0c0d10, 0.11);
      this.lights.hemi.intensity = 0.65;
      this.lights.key.intensity = 3.9;
      this.lights.key.color.setHex(0xfff7ed);
      this.lights.rimA.color.setHex(0xf59e0b);
      this.lights.rimA.intensity = 2.9;
      this.lights.rimB.color.setHex(0x38bdf8);
      this.lights.rimB.intensity = 2.3;
      this.accentBars.forEach((m) => m.emissive.setHex(0xeab308));
    }
  }

  update(audioMetrics) {
    // Subtle bass pulse on rear light bars & monitor woofers
    const bass = audioMetrics.low || 0;
    const barGlow = 0.75 + bass * 1.45;
    for (const mat of this.accentBars) {
      mat.emissiveIntensity = barGlow;
    }
    for (const cone of this.speakerCones) {
      cone.position.z = 0.125 + bass * 0.008;
    }
  }
}
