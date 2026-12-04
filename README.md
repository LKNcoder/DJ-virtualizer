# DJ Virtualizer

Browser-based 3D virtual DJ & turntablism studio built for the **Rane Performer**—with custom Mixamo `.GLB` avatar retargeting, dual-camera (Front + Overhead) 3D triangulation, zero-app phone WebRTC camera streaming, native USB Web MIDI hardware-driven IK contact pinning, physics-grounded platter tracking, and 60 FPS video/Blender export.

## Live App (GitHub Pages)
Open in Chrome or Edge on desktop for full native **USB Web MIDI**, **WebAssembly GPU MediaPipe**, and **Dual Phone WebRTC Streaming**:
- `https://lkncoder.github.io/DJ-virtualizer/`

## Key Features
- **Accurate 3D Rane Performer (`783 × 402 × 110 mm`)**: Motorized 7" platters with strobe dot rims, bidirectional backspin-accurate Serato vertical waveforms on 3.5" circular LCDs, recessed aluminum FX paddles, EQ-band channel & master LED VU meters, 16 RGB pads, and plugged-in rear IEC/USB/XLR/TRS cabling.
- **Auto-Upgrading Tracking Engine**: Uses fast native **WebAssembly + GPU MediaPipe** (`~6–10 ms`) when running on GitHub Pages or localhost, with automatic **FP16 WebGL TFJS** fallback inside restricted sandboxes.
- **Built-In Dual Phone Capture (Zero Third-Party Apps)**: Scan QR codes on your Android/iOS phones to stream Front + Overhead rear cameras peer-to-peer over local Wi-Fi straight into the studio—plus support for dual `.mp4` files with 1-click **Auto Audio-Clap Sync** and local USB webcams.
- **Hardware-Driven MIDI Contact Pinning**: Connect your Rane Performer over USB in Chrome/Edge to drive exact crossfader, faders, EQ/filter knobs, FX paddles, and RGB pad flashes while magnetically pinning the avatar's fingers onto active controls.
- **100% Local & Private**: Your `.GLB` models, `.MP4` videos, live cameras, and MIDI streams stay entirely inside your browser.

## Local Development
```bash
npm install
npm run dev
```
