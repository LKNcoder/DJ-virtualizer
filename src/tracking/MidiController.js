/**
 * MidiController
 * Supports:
 * 1) Pre-recorded Standard MIDI File (.mid) playback synced to video timeline (works in any iframe!)
 * 2) Live Web MIDI API (for standalone Chrome outside sandboxed preview iframes)
 * 3) Built-in Test MIDI Routine generator (verify cue-pad flashes, filter sweeps & FX paddles instantly)
 * 4) Downloadable companion Python script (record_rane_midi.py) to capture real Rane Performer USB MIDI
 */
export class MidiController {
  constructor() {
    this.access = null;
    this.connectedDevice = null;
    this.lastEventText = 'No MIDI loaded (use .MID file or Test MIDI)';
    this.onPadTrigger = null;
    this.onButtonTrigger = null;

    this.hasMidiOverride = false;
    this.state = {
      crossfader: 0,
      channelFaders: [0.85, 0.92, 0.90, 0.80],
      filterKnobs: [0.5, 0.5, 0.5, 0.5], // 0..1 (0.5 = 12 o'clock neutral)
      fxLeft: 0,
      fxRight: 0
    };

    this.midiEvents = [];
    this.midiFileName = null;
    this.lastPlaybackTime = -1;
    this.loopDurationSec = 0;

    // Hardware activity timestamps for real-time MIDI IK Contact Pinning
    this.activity = {
      crossfaderMs: 0,
      padIdx: -1,
      padMs: 0,
      filterIdx: -1,
      filterMs: 0,
      fxSide: null,
      fxMs: 0
    };

    // Persisted Rane Performer MIDI Learn Map + Live Raw MIDI Log
    this.learnedMap = this._loadLearnedMap();
    this.rawLog = [];
    this.learnSteps = [
      { key: 'crossfader', kind: 'cc', prompt: '1/7: Slide the MAG FOUR Crossfader left ↔ right' },
      { key: 'ch1Fader', kind: 'cc', prompt: '2/7: Move Channel 1 Volume Fader up ↕ down' },
      { key: 'ch2Fader', kind: 'cc', prompt: '3/7: Move Channel 2 Volume Fader up ↕ down' },
      { key: 'pad1Base', kind: 'note', prompt: '4/7: Tap Deck 1 Top-Left RGB Pad (#1)' },
      { key: 'pad2Base', kind: 'note', prompt: '5/7: Tap Deck 2 Top-Left RGB Pad (#1)' },
      { key: 'fxLeft', kind: 'any', prompt: '6/7: Flip the Left FX Paddle' },
      { key: 'fxRight', kind: 'any', prompt: '7/7: Flip the Right FX Paddle' }
    ];
    this.learnIdx = -1;
    this.onLearnStep = null;
    this.onRawLogUpdate = null;
  }

  _loadLearnedMap() {
    try {
      const raw = window?.localStorage?.getItem('djvirt_midi_map_v1');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  _saveLearnedMap() {
    try {
      window?.localStorage?.setItem('djvirt_midi_map_v1', JSON.stringify(this.learnedMap));
    } catch {
      // ignore storage restrictions
    }
  }

  startLearnWizard(onStep = null) {
    this.learnIdx = 0;
    this.onLearnStep = onStep;
    this.onLearnStep?.(this.learnSteps[0].prompt, false);
  }

  cancelLearnWizard() {
    this.learnIdx = -1;
    this.onLearnStep?.(null, true);
  }

  resetLearnedMap() {
    this.learnedMap = {};
    this._saveLearnedMap();
  }

  getMidiReportText() {
    return JSON.stringify(
      {
        device: this.connectedDevice,
        learnedMap: this.learnedMap,
        recentMessages: this.rawLog
      },
      null,
      2
    );
  }

  async connectLiveWebMIDI() {
    if (!navigator.requestMIDIAccess) {
      throw new Error('Web MIDI API is not supported in this browser (use Chrome or Edge).');
    }
    this.access = await navigator.requestMIDIAccess();
    const names = [];
    for (const input of this.access.inputs.values()) {
      names.push(input.name || 'MIDI Device');
      input.onmidimessage = (e) => this._handleMessage(e.data[0], e.data[1], e.data[2]);
    }
    this.connectedDevice = names.length ? names.join(', ') : 'No MIDI inputs found';
    return this.connectedDevice;
  }

  _handleMessage(status, d1, d2) {
    const type = status & 0xf0;
    const ch = (status & 0x0f) + 1;
    const nowMs = performance.now();

    const kindStr = type === 0xb0 ? 'CC' : type === 0x90 ? 'NOTE_ON' : type === 0x80 ? 'NOTE_OFF' : `0x${type.toString(16)}`;
    const entry = `CH${ch} ${kindStr} #${d1} val=${d2}`;
    this.rawLog.unshift(entry);
    if (this.rawLog.length > 14) this.rawLog.length = 14;
    this.onRawLogUpdate?.(this.rawLog);

    // Guided MIDI Learn capture!
    if (this.learnIdx >= 0 && this.learnIdx < this.learnSteps.length) {
      const step = this.learnSteps[this.learnIdx];
      const isCC = type === 0xb0;
      const isNoteOn = type === 0x90 && d2 > 0;
      const matches =
        (step.kind === 'cc' && isCC) ||
        (step.kind === 'note' && isNoteOn) ||
        (step.kind === 'any' && (isCC || isNoteOn));

      if (matches) {
        this.learnedMap[step.key] = { ch, type: isCC ? 'cc' : 'note', id: d1 };
        this._saveLearnedMap();
        this.learnIdx++;
        if (this.learnIdx >= this.learnSteps.length) {
          this.learnIdx = -1;
          this.onLearnStep?.('Rane Performer MIDI Calibrated & Saved!', true);
        } else {
          this.onLearnStep?.(this.learnSteps[this.learnIdx].prompt, false);
        }
        return;
      }
    }

    const matchLearned = (key, expectType) => {
      const m = this.learnedMap[key];
      return m && m.ch === ch && m.type === expectType && m.id === d1;
    };

    if (type === 0xb0) {
      const norm = d2 / 127;
      this.hasMidiOverride = true;
      this.lastEventText = entry;

      if (matchLearned('crossfader', 'cc') || (!this.learnedMap.crossfader && (d1 === 8 || d1 === 15 || d1 === 6))) {
        this.state.crossfader = norm * 2 - 1;
        this.activity.crossfaderMs = nowMs;
      } else if (matchLearned('ch1Fader', 'cc')) {
        this.state.channelFaders[1] = norm;
      } else if (matchLearned('ch2Fader', 'cc')) {
        this.state.channelFaders[2] = norm;
      } else if (matchLearned('fxLeft', 'cc') || (!this.learnedMap.fxLeft && d1 === 64)) {
        this.state.fxLeft = norm > 0.5 ? 1 : 0;
        if (norm > 0.5) {
          this.activity.fxSide = 'left';
          this.activity.fxMs = nowMs;
          this.onButtonTrigger?.('fxL');
        }
      } else if (matchLearned('fxRight', 'cc') || (!this.learnedMap.fxRight && d1 === 65)) {
        this.state.fxRight = norm > 0.5 ? 1 : 0;
        if (norm > 0.5) {
          this.activity.fxSide = 'right';
          this.activity.fxMs = nowMs;
          this.onButtonTrigger?.('fxR');
        }
      } else if (d1 === 19 || d1 === 7) {
        this.state.channelFaders[Math.min(3, ch - 1)] = norm;
      } else if (d1 === 20) {
        this.state.channelFaders[1] = norm;
      } else if (d1 === 21) {
        this.state.channelFaders[2] = norm;
      } else if (d1 === 22) {
        this.state.channelFaders[3] = norm;
      } else if (d1 >= 23 && d1 <= 26) {
        this.state.filterKnobs[d1 - 23] = norm;
        this.activity.filterIdx = d1 - 23;
        this.activity.filterMs = nowMs;
      }
    } else if (type === 0x90 && d2 > 0) {
      this.hasMidiOverride = true;
      this.lastEventText = entry;

      const p1 = this.learnedMap.pad1Base;
      const p2 = this.learnedMap.pad2Base;
      if (matchLearned('fxLeft', 'note')) {
        this.state.fxLeft = 1;
        this.activity.fxSide = 'left';
        this.activity.fxMs = nowMs;
        this.onButtonTrigger?.('fxL');
      } else if (matchLearned('fxRight', 'note')) {
        this.state.fxRight = 1;
        this.activity.fxSide = 'right';
        this.activity.fxMs = nowMs;
        this.onButtonTrigger?.('fxR');
      } else if (p1 && p1.ch === ch && d1 >= p1.id && d1 < p1.id + 8) {
        const idx = d1 - p1.id;
        this.activity.padIdx = idx;
        this.activity.padMs = nowMs;
        this.onPadTrigger?.(idx, d2 / 127);
      } else if (p2 && p2.ch === ch && d1 >= p2.id && d1 < p2.id + 8) {
        const idx = 8 + (d1 - p2.id);
        this.activity.padIdx = idx;
        this.activity.padMs = nowMs;
        this.onPadTrigger?.(idx, d2 / 127);
      } else if (d1 >= 36 && d1 <= 51) {
        const idx = d1 - 36;
        this.activity.padIdx = idx;
        this.activity.padMs = nowMs;
        this.onPadTrigger?.(idx, d2 / 127);
      } else if (d1 === 60) {
        this.onButtonTrigger?.('cueL');
      } else if (d1 === 61) {
        this.onButtonTrigger?.('cueR');
      } else if (d1 === 62) {
        this.onButtonTrigger?.('syncL');
      } else if (d1 === 63) {
        this.onButtonTrigger?.('syncR');
      } else {
        const idx = d1 % 16;
        this.activity.padIdx = idx;
        this.activity.padMs = nowMs;
        this.onPadTrigger?.(idx, d2 / 127);
      }
    } else if (type === 0x80 || (type === 0x90 && d2 === 0)) {
      if (matchLearned('fxLeft', 'note') || d1 === 64) this.state.fxLeft = 0;
      if (matchLearned('fxRight', 'note') || d1 === 65) this.state.fxRight = 0;
    }
  }

  /**
   * Generates a looping 8-second turntablism MIDI performance (cue-pad drumming,
   * crossfader cuts, filter sweeps, and FX paddle hits) so users can test full MIDI
   * hardware lighting right inside the preview!
   */
  loadDemoMidiRoutine() {
    const events = [];
    const bpm = 94;
    const step = 60 / bpm / 4; // 16th note (~0.159s)
    const totalSteps = 64; // 4 bars

    for (let i = 0; i < totalSteps; i++) {
      const t = i * step;

      // Cue-pad finger-drumming hits on Deck 1 (notes 36..43) & Deck 2 (notes 44..51)
      if (i % 4 === 0) events.push({ timeSec: t, status: 0x90, d1: 36 + (i / 4) % 8, d2: 120 });
      if (i % 8 === 6) events.push({ timeSec: t, status: 0x90, d1: 44 + (i % 8), d2: 115 });
      if (i === 14 || i === 30 || i === 46) {
        events.push({ timeSec: t, status: 0x90, d1: 60, d2: 127 }); // CUE L flash
      }

      // Smooth blue Filter knob sweep on Channel 1 (CC 24) & Channel 2 (CC 25)
      const sweep = Math.round((0.5 + 0.42 * Math.sin((i / totalSteps) * Math.PI * 4)) * 127);
      events.push({ timeSec: t, status: 0xb0, d1: 24, d2: sweep });

      // Crossfader scratch cuts (CC 8)
      const xfVal = i % 2 === 0 ? 118 : 12;
      events.push({ timeSec: t, status: 0xb0, d1: 8, d2: xfVal });

      // FX Paddle throw on bar 4!
      if (i === 48) events.push({ timeSec: t, status: 0xb0, d1: 64, d2: 127 });
      if (i === 56) events.push({ timeSec: t, status: 0xb0, d1: 64, d2: 0 });
    }

    this.midiEvents = events;
    this.loopDurationSec = totalSteps * step;
    this.midiFileName = 'Demo Turntablism MIDI (4 Bars)';
    this.lastPlaybackTime = -1;
    this.hasMidiOverride = true;
    this.lastEventText = `Active: ${this.midiFileName} (${events.length} events)`;
    return events.length;
  }

  clearMidiOverride() {
    this.midiEvents = [];
    this.midiFileName = null;
    this.hasMidiOverride = false;
    this.loopDurationSec = 0;
    this.state.filterKnobs = [0.5, 0.5, 0.5, 0.5];
    this.state.fxLeft = 0;
    this.state.fxRight = 0;
    this.lastEventText = 'MIDI cleared (Auto/Hand mode)';
  }

  /**
   * Standard MIDI File (SMF Format 0 & 1) parser
   */
  async loadMidiFile(file) {
    const buf = await file.arrayBuffer();
    const view = new DataView(buf);
    let offset = 0;

    const readStr = (len) => {
      let s = '';
      for (let i = 0; i < len; i++) s += String.fromCharCode(view.getUint8(offset + i));
      offset += len;
      return s;
    };
    const readU32 = () => { const v = view.getUint32(offset); offset += 4; return v; };
    const readU16 = () => { const v = view.getUint16(offset); offset += 2; return v; };
    const readVLQ = () => {
      let val = 0;
      let b;
      do {
        b = view.getUint8(offset++);
        val = (val << 7) | (b & 0x7f);
      } while (b & 0x80 && offset < view.byteLength);
      return val;
    };

    if (readStr(4) !== 'MThd') {
      throw new Error('Invalid MIDI file header');
    }
    const headerLen = readU32();
    readU16();
    const numTracks = readU16();
    const division = readU16();
    offset += Math.max(0, headerLen - 6);

    const ticksPerBeat = division & 0x7fff || 480;
    let microsPerBeat = 500000;
    const rawEvents = [];

    for (let t = 0; t < numTracks && offset < view.byteLength; t++) {
      if (readStr(4) !== 'MTrk') break;
      const trackLen = readU32();
      const trackEnd = Math.min(view.byteLength, offset + trackLen);
      let tick = 0;
      let runningStatus = 0;

      while (offset < trackEnd) {
        tick += readVLQ();
        if (offset >= trackEnd) break;
        let status = view.getUint8(offset);
        if (status < 0x80) {
          status = runningStatus;
        } else {
          offset++;
          if (status < 0xf0) runningStatus = status;
        }

        if (status === 0xff) {
          const metaType = view.getUint8(offset++);
          const metaLen = readVLQ();
          if (metaType === 0x51 && metaLen === 3) {
            microsPerBeat =
              (view.getUint8(offset) << 16) |
              (view.getUint8(offset + 1) << 8) |
              view.getUint8(offset + 2);
          }
          offset += metaLen;
        } else if (status === 0xf0 || status === 0xf7) {
          const sysLen = readVLQ();
          offset += sysLen;
        } else {
          const msgType = status & 0xf0;
          const d1 = view.getUint8(offset++);
          const d2 = msgType === 0xc0 || msgType === 0xd0 ? 0 : view.getUint8(offset++);
          rawEvents.push({ tick, status, d1, d2 });
        }
      }
      offset = trackEnd;
    }

    rawEvents.sort((a, b) => a.tick - b.tick);
    const secPerTick = microsPerBeat / 1_000_000 / ticksPerBeat;
    this.midiEvents = rawEvents.map((e) => ({
      timeSec: e.tick * secPerTick,
      status: e.status,
      d1: e.d1,
      d2: e.d2
    }));

    this.midiFileName = file.name;
    this.loopDurationSec = 0;
    this.lastPlaybackTime = -1;
    this.hasMidiOverride = true;
    this.lastEventText = `Loaded ${file.name} (${this.midiEvents.length} events)`;
    return this.midiEvents.length;
  }

  syncToTime(timeSec) {
    if (!this.midiEvents.length) return;
    const t = this.loopDurationSec > 0 ? timeSec % this.loopDurationSec : timeSec;
    if (t < this.lastPlaybackTime) {
      this.lastPlaybackTime = -1;
    }
    for (let i = 0; i < this.midiEvents.length; i++) {
      const ev = this.midiEvents[i];
      if (ev.timeSec > this.lastPlaybackTime && ev.timeSec <= t) {
        this._handleMessage(ev.status, ev.d1, ev.d2);
      }
    }
    this.lastPlaybackTime = t;
  }

  /**
   * Downloads a lightweight local Python recorder script to capture real USB MIDI
   * from a Rane Performer directly into a .mid file alongside your pre-recorded set!
   */
  downloadMidiRecorderScript() {
    const script = `"""
RANE PERFORMER -> Standard MIDI File Recorder (for ROBO-DJ STUDIO)
Captures every crossfader cut, channel fader, filter/EQ knob, FX paddle, and RGB pad hit
directly from your Rane Performer over USB into a .mid file you can drop into ROBO-DJ STUDIO!

Setup (once):
    pip install mido python-rtmidi

Usage:
    python record_rane_midi.py
    (Press Ctrl+C when your DJ set finishes — saves 'rane_performer_set.mid')
"""
import time
import mido

def main():
    ports = mido.get_input_names()
    if not ports:
        print("No USB MIDI devices detected. Plug in your Rane Performer and retry.")
        return

    print("Available MIDI inputs:")
    for i, name in enumerate(ports):
        print(f"  [{i}] {name}")

    # Auto-pick Rane Performer if present, else ask user
    chosen = next((p for p in ports if "rane" in p.lower() or "performer" in p.lower()), None)
    if not chosen:
        idx = int(input("Select input index: "))
        chosen = ports[idx]

    print(f"\\nRecording MIDI from: {chosen}")
    print("Start your video recording now, then press Ctrl+C when done...\\n")

    mid = mido.MidiFile(ticks_per_beat=480)
    track = mido.MidiTrack()
    mid.tracks.append(track)
    track.append(mido.MetaMessage('set_tempo', tempo=500000, time=0)) # 120 BPM timebase -> 960 ticks/sec

    last_t = time.perf_counter()
    count = 0
    try:
        with mido.open_input(chosen) as inport:
            for msg in inport:
                now = time.perf_counter()
                dt_ticks = int(round((now - last_t) * 960))
                last_t = now
                if not msg.is_meta and msg.type in ('control_change', 'note_on', 'note_off'):
                    track.append(msg.copy(time=max(0, dt_ticks)))
                    count += 1
                    if count % 25 == 0:
                        print(f"  Captured {count} MIDI events... ({msg})")
    except KeyboardInterrupt:
        pass

    out_name = f"rane_performer_{int(time.time())}.mid"
    mid.save(out_name)
    print(f"\\nSaved {count} MIDI events to {out_name} — drag & drop into ROBO-DJ STUDIO!")

if __name__ == "__main__":
    main()
`;
    const blob = new Blob([script], { type: 'text/x-python' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'record_rane_midi.py';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}
