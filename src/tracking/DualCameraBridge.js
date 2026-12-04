import Peer from 'peerjs';
import QRCode from 'qrcode';

/**
 * Checks if this browser tab was opened on a phone via QR code (?cam=front&room=XXXX or ?cam=overhead&room=XXXX).
 */
export function getPhoneSenderParams() {
  try {
    const params = new URLSearchParams(window.location.search);
    const cam = params.get('cam');
    const room = params.get('room');
    if ((cam === 'front' || cam === 'overhead') && room) {
      return { role: cam, room: room.toUpperCase().replace(/[^A-Z0-9]/g, '') };
    }
  } catch {
    // Ignore restricted iframe URLs
  }
  return null;
}

/**
 * Lightweight, battery-friendly full-screen Phone Camera Sender UI (runs on Galaxy J3 Orbit / J7 Crown in Chrome —
 * ZERO third-party apps, ZERO Three.js/ML loaded on the phone, streams peer-to-peer over local Wi-Fi!).
 */
export async function launchPhoneSenderUI({ role, room }) {
  const label = role === 'overhead' ? 'OVERHEAD DECK CAM' : 'FRONT BODY CAM';
  document.title = `DJ Virtualizer — ${label}`;
  document.body.innerHTML = `
    <div style="position:fixed;inset:0;background:#090b0f;color:#f1f5f9;font-family:system-ui,sans-serif;display:flex;flex-direction:column;">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;background:#11141b;border-bottom:1px solid #232936;">
        <div>
          <div style="font-size:11px;letter-spacing:0.12em;color:#f59e0b;font-weight:700;">DJ VIRTUALIZER &middot; ${label}</div>
          <div id="phone-status" style="font-size:13px;color:#94a3b8;margin-top:2px;">Starting rear camera...</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <span style="font-family:monospace;font-size:12px;background:#1c212c;padding:4px 8px;border-radius:4px;border:1px solid #2e3646;">ROOM ${room}</span>
          <button id="btn-flip-cam" style="background:#1e2430;color:#e2e8f0;border:1px solid #334155;border-radius:6px;padding:8px 12px;font-size:12px;font-weight:600;">Flip Lens</button>
        </div>
      </div>
      <div style="position:relative;flex:1;overflow:hidden;background:#000;display:flex;align-items:center;justify-content:center;">
        <video id="phone-video" autoplay playsinline muted style="width:100%;height:100%;object-fit:contain;"></video>
        <div style="position:absolute;inset:12% 10%;border:2px dashed rgba(245,158,11,0.55);border-radius:8px;pointer-events:none;"></div>
        <div id="phone-hint" style="position:absolute;bottom:16px;left:50%;transform:translateX(-50%);background:rgba(10,12,16,0.82);padding:6px 14px;border-radius:20px;font-size:12px;color:#e2e8f0;white-space:nowrap;">
          ${role === 'overhead' ? 'Frame all 4 corners of the Rane Performer inside the box' : 'Frame your head, shoulders, and Rane Performer inside the box'}
        </div>
      </div>
    </div>
  `;

  const videoEl = document.getElementById('phone-video');
  const statusEl = document.getElementById('phone-status');
  const flipBtn = document.getElementById('btn-flip-cam');

  let facingMode = 'environment';
  let currentStream = null;
  let peer = null;
  let activeCall = null;

  // Keep phone screen awake during long sets
  if (navigator.wakeLock?.request) {
    navigator.wakeLock.request('screen').catch(() => {});
  }

  async function startCamera() {
    if (currentStream) {
      currentStream.getTracks().forEach((t) => t.stop());
    }
    statusEl.textContent = `Opening ${facingMode === 'environment' ? 'rear' : 'front'} camera...`;
    currentStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 }
      },
      audio: false
    });
    videoEl.srcObject = currentStream;
    await videoEl.play().catch(() => {});
  }

  function connectToDesktop() {
    if (peer) peer.destroy();
    const hostId = `djvirt-${room.toLowerCase()}`;
    statusEl.textContent = `Connecting to studio (${room})...`;
    peer = new Peer({ debug: 1 });

    peer.on('open', () => {
      if (!currentStream) return;
      statusEl.textContent = `Calling studio (${room})...`;
      activeCall = peer.call(hostId, currentStream, { metadata: { role } });
      activeCall.on('close', () => {
        statusEl.textContent = 'Disconnected — retrying in 3s...';
        statusEl.style.color = '#f87171';
        setTimeout(connectToDesktop, 3000);
      });
      activeCall.on('error', (err) => {
        statusEl.textContent = `Stream error: ${err.message || err}`;
        statusEl.style.color = '#f87171';
      });
      // Once ICE connects, display live streaming status
      const pc = activeCall.peerConnection;
      if (pc) {
        pc.addEventListener('iceconnectionstatechange', () => {
          if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
            statusEl.textContent = `LIVE STREAMING (${role.toUpperCase()})`;
            statusEl.style.color = '#22c55e';
          }
        });
      }
      setTimeout(() => {
        if (statusEl.textContent.startsWith('Calling')) {
          statusEl.textContent = `STREAM SENT (${role.toUpperCase()}) — check desktop`;
          statusEl.style.color = '#22c55e';
        }
      }, 2200);
    });

    peer.on('error', (err) => {
      statusEl.textContent = `Room ${room}: ${err.type || err.message} (retrying...)`;
      statusEl.style.color = '#fbbf24';
      setTimeout(connectToDesktop, 3500);
    });
  }

  flipBtn.addEventListener('click', async () => {
    facingMode = facingMode === 'environment' ? 'user' : 'environment';
    try {
      await startCamera();
      connectToDesktop();
    } catch (e) {
      statusEl.textContent = `Camera error: ${e.message}`;
    }
  });

  try {
    await startCamera();
    connectToDesktop();
  } catch (err) {
    statusEl.textContent = `Camera permission error: ${err.message}`;
    statusEl.style.color = '#f87171';
  }
}

/**
 * Desktop-side Dual-Camera WebRTC Receiver + Audio-Clap Auto-Sync for Dual .MP4 files!
 */
export class DualCameraBridge {
  constructor() {
    this.roomCode = this._makeRoomCode();
    this.peer = null;
    this.isHosting = false;
    this.calls = { front: null, overhead: null };
    this.streams = { front: null, overhead: null };
    this.onStream = null; // (role, MediaStream) => void
    this.onStatus = null; // (msg) => void
  }

  _makeRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  getPhoneUrl(role) {
    try {
      const url = new URL(window.location.href);
      url.search = `?cam=${role}&room=${this.roomCode}`;
      url.hash = '';
      return url.toString();
    } catch {
      return `https://lkncoder.github.io/DJ-virtualizer/?cam=${role}&room=${this.roomCode}`;
    }
  }

  async renderQRCode(canvasEl, role) {
    const url = this.getPhoneUrl(role);
    await QRCode.toCanvas(canvasEl, url, {
      width: 148,
      margin: 1,
      color: { dark: '#0f172a', light: '#f8fafc' }
    });
    return url;
  }

  startHost() {
    if (this.isHosting && this.peer && !this.peer.destroyed) return;
    this.isHosting = true;
    const hostId = `djvirt-${this.roomCode.toLowerCase()}`;
    this.onStatus?.(`Starting phone receiver (Room ${this.roomCode})...`);

    this.peer = new Peer(hostId, { debug: 1 });

    this.peer.on('open', () => {
      this.onStatus?.(`Ready for Phones — Room ${this.roomCode}`);
    });

    this.peer.on('call', (call) => {
      const role = call.metadata?.role === 'overhead' ? 'overhead' : 'front';
      this.onStatus?.(`Incoming ${role} phone stream...`);
      call.answer(); // Receive-only on desktop!
      if (this.calls[role]) {
        try {
          this.calls[role].close();
        } catch {
          // ignore
        }
      }
      this.calls[role] = call;

      call.on('stream', (remoteStream) => {
        this.streams[role] = remoteStream;
        this.onStream?.(role, remoteStream);
        this.onStatus?.(`Connected: ${role.toUpperCase()} phone live!`);
      });

      call.on('close', () => {
        this.onStatus?.(`${role.toUpperCase()} phone disconnected`);
      });
    });

    this.peer.on('error', (err) => {
      if (err.type === 'unavailable-id') {
        this.roomCode = this._makeRoomCode();
        this.stopHost();
        this.startHost();
        return;
      }
      this.onStatus?.(`Phone bridge: ${err.type || err.message}`);
    });
  }

  stopHost() {
    this.isHosting = false;
    for (const k of ['front', 'overhead']) {
      if (this.calls[k]) {
        try {
          this.calls[k].close();
        } catch {
          // ignore
        }
        this.calls[k] = null;
      }
    }
    if (this.peer) {
      this.peer.destroy();
      this.peer = null;
    }
  }

  /**
   * Computes exact time offset (seconds) between Front .mp4 and Overhead .mp4 using Web Audio envelope
   * cross-correlation on the first 14 seconds (e.g., an audio clap or kick transient!).
   * Returns offsetSec such that overheadVideo.currentTime = frontVideo.currentTime + offsetSec.
   */
  async computeAudioSyncOffsetSec(fileFront, fileOverhead) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      const [bufA, bufB] = await Promise.all([
        fileFront.arrayBuffer().then((ab) => ctx.decodeAudioData(ab)),
        fileOverhead.arrayBuffer().then((ab) => ctx.decodeAudioData(ab))
      ]);

      const envRate = 250; // 4ms resolution!
      const maxSec = Math.min(14, bufA.duration, bufB.duration);
      const makeEnvelope = (audioBuf) => {
        const sr = audioBuf.sampleRate;
        const ch0 = audioBuf.getChannelData(0);
        const totalSamples = Math.min(ch0.length, Math.floor(maxSec * sr));
        const step = Math.max(1, Math.floor(sr / envRate));
        const len = Math.floor(totalSamples / step);
        const env = new Float32Array(len);
        let mean = 0;
        for (let i = 0; i < len; i++) {
          let sum = 0;
          const base = i * step;
          for (let j = 0; j < step; j++) {
            const v = ch0[base + j];
            sum += v * v;
          }
          env[i] = Math.sqrt(sum / step);
          mean += env[i];
        }
        mean /= Math.max(1, len);
        for (let i = 0; i < len; i++) env[i] -= mean;
        return env;
      };

      const envA = makeEnvelope(bufA);
      const envB = makeEnvelope(bufB);
      const maxLag = Math.min(envRate * 5, Math.floor(Math.min(envA.length, envB.length) * 0.45));

      let bestLag = 0;
      let bestScore = -Infinity;
      for (let lag = -maxLag; lag <= maxLag; lag++) {
        let dot = 0;
        let n = 0;
        const startA = Math.max(0, -lag);
        const endA = Math.min(envA.length, envB.length - lag);
        for (let i = startA; i < endA; i++) {
          dot += envA[i] * envB[i + lag];
          n++;
        }
        if (n > 50) {
          const score = dot / n;
          if (score > bestScore) {
            bestScore = score;
            bestLag = lag;
          }
        }
      }

      return bestLag / envRate;
    } finally {
      ctx.close().catch(() => {});
    }
  }
}
