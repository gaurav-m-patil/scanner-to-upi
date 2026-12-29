# STATE.md — FlipScan (`scanner-to-upi`)

## Architecture
- Zero-backend, offline-first, zero-history PWA deployed on GitHub Pages (`/scanner-to-upi/`).
- Default lens: front/selfie (`facingMode: "user"`), since rear camera is broken; supports pinning any `deviceId` and marking broken sensors (guards against blocking the last usable camera).
- Hybrid decoder: native `BarcodeDetector` fast path → self-hosted `zxing-wasm/reader` inside a dedicated ES Web Worker (auto-respawns on fatal error, 5s per-frame timeout, zero CDN calls).
- Eyes-free UX: white-ring screen fill-light rendered above `<video>`, distinct audio/haptic/TTS cues for `safe` / `warn` / `blocked` / `multi`, auto-freeze on lock, RAM-only duplicate-scan cooldown (normalized `50` == `50.00`).
- 3-tier handoff waterfall: (1) OS `upi://pay` chooser / strict allowlisted Android `intent://` / iOS custom schemes, (2) Copy clean VPA + Copy & Open app (iOS sync gesture-safe), (3) Pre-rendered quiet-zone QR PNG Share / Download (auto un-mirrors & un-inverts, ₹2,000 gallery caveat).
- Security: strict `<meta>` CSP (`worker-src 'self'`, `connect-src 'self' blob:`, zero inline scripts), clickjacking frame blocker, `no-referrer`, verbatim `rawUri` preservation, duplicate-key & hidden-char HPP block, `;pa=` smuggling block, BiDi/homoglyph/mixed-script defense, UTF-8 EMVCo/BharatQR CRC-16 + duplicate TLV tag block, `upi://mandate` Android-only gated alert, zero persistent VPAs/history (`localStorage["flipscan.prefs.v1"]` holds non-PII UI/lens prefs only).
- Accessibility: `aria-modal="true"`, `Escape` handlers, `aria-live` status announcements, `>=44–48px` touch targets, `prefers-reduced-motion` safe scan line.

## Measured Bundle (production build under `/scanner-to-upi/`)
- `dist/index.html`: 1.61 kB (0.73 kB gzip)
- `dist/assets/index-*.js`: 329.30 kB (99.60 kB gzip)
- `dist/assets/index-*.css`: 48.63 kB (8.69 kB gzip)
- `dist/assets/decodeWorker-*.js`: 34.53 kB raw
- `dist/assets/zxing_reader-*.wasm`: 940.93 kB (402.52 kB gzip, SW precached)
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilities

## Key Commands
- `npm run typecheck` — strict TypeScript check
- `npm test` — 9 Vitest suites (55 tests)
- `npm run build` — production Vite + PWA build
- `npm run test:e2e` — 9 Playwright mobile Chromium E2E tests under `/scanner-to-upi/`

## Manual Real-Device Release Checklist (cannot be emulated)
1. Android Chrome + Samsung Internet + Firefox: front-cam fixed-focus scan (25–40 cm), Screen Light at night, eyes-free chime & haptic, real `upi://pay` + app buttons on GPay / PhonePe / Paytm / BHIM / CRED (both personal P2P & merchant QR).
2. iPhone Safari (tab + Home Screen standalone PWA): camera boot, `zxing-wasm` decode speed, `Copy & Open` + pre-rendered `Share QR` sheet.
3. WhatsApp/Instagram in-app browser: verify escape banner + manual URL copy.
4. Multi-lens Android: pin working lens, mark broken rear sensor skipped, verify persistence after reload.
5. GitHub Pages setup: push `main` → Repo `Settings → Pages → Build and deployment → Source: GitHub Actions`.
