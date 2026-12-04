/**
 * Exporter
 * 1) Records the 3D WebGL stage at 60fps with synced Web Audio into a downloadable .webm video
 * 2) Captures frame-by-frame skeleton + platter + crossfader keyframes into JSON for Blender
 * 3) Generates a ready-to-run Blender Python import script (blender_import_robodj.py)
 */
export class Exporter {
  constructor(canvasEl, audioEngine) {
    this.canvasEl = canvasEl;
    this.audioEngine = audioEngine;

    this.mediaRecorder = null;
    this.recordedChunks = [];
    this.isRecordingVideo = false;
    this.recordStartTime = 0;

    this.isCapturingMotion = false;
    this.motionFrames = [];
    this.motionStartTime = 0;
  }

  startVideoRecording(onStop) {
    if (this.isRecordingVideo) return;

    const videoStream = this.canvasEl.captureStream(60);
    const combinedTracks = [...videoStream.getVideoTracks()];

    try {
      const audioStream = this.audioEngine.getRecordAudioStream();
      for (const t of audioStream.getAudioTracks()) {
        combinedTracks.push(t);
      }
    } catch {
      // Proceed video-only if audio context unavailable
    }

    const stream = new MediaStream(combinedTracks);
    const mimeCandidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm'
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    this.recordedChunks = [];
    this.mediaRecorder = new MediaRecorder(stream, {
      mimeType: mimeType || undefined,
      videoBitsPerSecond: 10_000_000
    });

    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.recordedChunks.push(e.data);
    };

    this.mediaRecorder.onstop = () => {
      const blob = new Blob(this.recordedChunks, { type: mimeType || 'video/webm' });
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      this._triggerDownload(blob, `robodj-set-${ts}.webm`);
      this.isRecordingVideo = false;
      onStop?.();
    };

    this.mediaRecorder.start(250);
    this.isRecordingVideo = true;
    this.recordStartTime = performance.now();
  }

  stopVideoRecording() {
    if (this.mediaRecorder && this.isRecordingVideo) {
      this.mediaRecorder.stop();
    }
  }

  getRecordingElapsedSec() {
    if (!this.isRecordingVideo) return 0;
    return (performance.now() - this.recordStartTime) / 1000;
  }

  startMotionCapture() {
    this.motionFrames = [];
    this.motionStartTime = performance.now();
    this.isCapturingMotion = true;
  }

  recordMotionFrame(retargeter, raneState) {
    if (!this.isCapturingMotion || !retargeter) return;
    this.motionFrames.push({
      t: Number(((performance.now() - this.motionStartTime) / 1000).toFixed(4)),
      bones: retargeter.capturePoseFrame(),
      hardware: {
        leftPlatterRad: Number(raneState.leftAngle.toFixed(4)),
        rightPlatterRad: Number(raneState.rightAngle.toFixed(4)),
        crossfader: Number(raneState.crossfader.toFixed(4))
      }
    });
  }

  stopAndDownloadMotionJSON() {
    this.isCapturingMotion = false;
    const payload = {
      format: 'robodj-mocap-v1',
      fps: 60,
      frameCount: this.motionFrames.length,
      frames: this.motionFrames
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    this._triggerDownload(blob, `robodj-mocap-${ts}.json`);
    return this.motionFrames.length;
  }

  downloadBlenderImportScript() {
    const pyScript = `"""
ROBO-DJ STUDIO -> Blender Mixamo Animation Importer
Usage:
  1. Import your Mixamo-rigged robot .GLB into Blender and select its Armature object.
  2. Open this script in Blender's Scripting tab.
  3. Set JSON_PATH below to your exported 'robodj-mocap-*.json' file and click Run Script!
"""
import bpy
import json
from mathutils import Quaternion

JSON_PATH = "/path/to/robodj-mocap.json"
FPS = 60

def find_pose_bone(armature, canonical_key):
    target = canonical_key.lower()
    for pb in armature.pose.bones:
        cleaned = pb.name.split(":")[-1].replace("mixamorig", "").replace("_", "").replace(".", "").lower()
        if cleaned == target:
            return pb
    return None

def import_robodj():
    arm = bpy.context.active_object
    if not arm or arm.type != 'ARMATURE':
        raise RuntimeError("Please select your robot Armature object first.")

    with open(JSON_PATH, "r") as f:
        data = json.load(f)

    scene = bpy.context.scene
    scene.render.fps = FPS
    frames = data.get("frames", [])

    bone_cache = {}
    for frame_data in frames:
        frame_num = int(round(frame_data["t"] * FPS)) + 1
        for key, q in frame_data["bones"].items():
            if key not in bone_cache:
                bone_cache[key] = find_pose_bone(arm, key)
            pb = bone_cache[key]
            if not pb:
                continue
            pb.rotation_mode = 'QUATERNION'
            # Three.js [x, y, z, w] -> Blender Quaternion(w, x, y, z)
            pb.rotation_quaternion = Quaternion((q[3], q[0], q[1], q[2]))
            pb.keyframe_insert(data_path="rotation_quaternion", frame=frame_num)

    print(f"Imported {len(frames)} Robo-DJ frames onto '{arm.name}'!")

import_robodj()
`;
    const blob = new Blob([pyScript], { type: 'text/x-python' });
    this._triggerDownload(blob, 'blender_import_robodj.py');
  }

  _triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}
