# STATE.md — FlipScan (`scanner-to-upi`)

## Architecture
- Zero-backend, offline-first, zero-history PWA deployed on GitHub Pages (`/scanner-to-upi/`).
- Default lens: front/selfie (`facingMode: "user"`), since rear camera is broken; supports pinning any `deviceId` and marking broken lenses.
- Hybrid decoder: native `BarcodeDetector` fast path → self-hosted `zxing-wasm/reader` inside a dedicated ES Web Worker (zero CDN calls).
- 3-tier handoff waterfall: (1) OS `upi://pay` chooser / Android `intent://` / iOS custom schemes, (2) Copy clean VPA + Copy & Open app, (3) Quiet-zone QR PNG Share / Download (₹2,000 gallery caveat).
- Security: strict `<meta>` CSP, `no-referrer`, verbatim `rawUri` preservation, duplicate-key HPP block, BiDi/homoglyph defense, `upi://mandate` red warning gate, zero persistent VPAs/history (`localStorage["flipscan.prefs.v1"]` stores UI/lens prefs only; duplicate cooldown lives in RAM only).

## Key Paths
- `src/lib/` — `upiParser.ts`, `upiApps.ts`, `handoff.ts`, `capabilities.ts`, `preferences.ts`, `cooldown.ts`, `feedback.ts`, `cameraPolicy.ts`
- `src/scanner/` — `decodeWorker.ts`, `hybridDecoder.ts`, `cameraController.ts`
- `src/state/scannerMachine.ts`
- `src/components/` — Viewfinder, PayeeSheet, ThreatGate, MultiQrPicker, RecoveryPrompt, FallbackScreen, SettingsSheet, SwUpdateToast
- `.github/workflows/deploy.yml` — GitHub Pages deploy (`VITE_BASE_PATH=/scanner-to-upi/`)
- `.agents/skills/` — promoted: `progressive-web-app`, `mobile-design`, `security-and-hardening`, `performance-optimization`, `ui-ux-pro-max`

## Status
- Initialized toolchain, icons, and config (Task 1 in progress).
