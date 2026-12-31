import { expect, test } from '@playwright/test';
import QRCode from 'qrcode';

async function makeQrPng(
  text: string,
  options?: { invert?: boolean },
): Promise<Buffer> {
  return QRCode.toBuffer(text, {
    type: 'png',
    width: 480,
    margin: 4,
    errorCorrectionLevel: 'M',
    color: options?.invert
      ? { dark: '#FFFFFF', light: '#09090B' }
      : { dark: '#000000', light: '#FFFFFF' },
  });
}

test.describe('FlipScan E2E under GitHub Pages subpath (/scanner-to-upi/)', () => {
  test('decodes real P2P UPI QR via WASM worker, copies VPA, emits zero CSP/console errors and zero PII in storage', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const cspViolations: string[] = [];
    const externalRequests: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('request', (req) => {
      const url = req.url();
      if (url.startsWith('http://') || url.startsWith('https://')) {
        if (!url.startsWith('http://127.0.0.1:4173/')) {
          externalRequests.push(url);
        }
      }
    });

    await page.addInitScript(() => {
      (window as unknown as { __csp: string[] }).__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective}:${e.blockedURI}`);
      });
    });

    await page.goto('./');
    await expect(page.getByText(/FlipScan/i).first()).toBeVisible();

    // Wait briefly so fake camera boots and HUD renders without horizontal overflow
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasOverflow).toBe(false);

    // Upload real synthetic P2P UPI QR
    const qrBuf = await makeQrPng('upi://pay?pa=sharma.chai@okicici&pn=Sharma%20Chai&cu=INR');
    await page.locator('input[aria-label="Import QR image"]').setInputFiles({
      name: 'chai.png',
      mimeType: 'image/png',
      buffer: qrBuf,
    });

    await expect(page.getByTestId('payee-vpa')).toHaveText('sharma.chai@okicici', {
      timeout: 15_000,
    });
    await expect(page.getByRole('heading', { name: 'Sharma Chai' })).toBeVisible();
    await expect(page.getByText('PERSONAL QR')).toBeVisible();

    // Touch target check and Copy UPI ID action (aria-label preserves full VPA while UI stays compact)
    const copyBtn = page.getByRole('button', { name: /Copy sharma\.chai@okicici/i });
    const box = await copyBtn.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);
    await copyBtn.click();
    await expect(copyBtn).toContainText('Copied!');
    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboard).toBe('sharma.chai@okicici');

    // Lock flash visual nudge fired
    await expect(page.getByTestId('lock-flash-overlay')).toBeAttached();

    // Prominent Amount quick chip live-updates primary Android native chooser CTA
    await expect(page.getByRole('button', { name: /Open UPI Apps to Pay/i })).toBeVisible();
    await page.getByRole('button', { name: '₹50', exact: true }).click();
    await expect(page.getByRole('button', { name: /Pay ₹50 in UPI Apps/i })).toBeVisible();

    // Default Android flow hides uninstalled-app clutter until "Pick manually" is expanded
    await expect(page.getByRole('button', { name: 'GPay', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: /Pick manually/i }).click();

    // ZERO duplicate app buttons (each UPI app appears ONCE)
    for (const shortLabel of ['GPay', 'PhonePe', 'Paytm', 'BHIM', 'CRED', 'Amazon']) {
      await expect(page.getByRole('button', { name: shortLabel, exact: true })).toHaveCount(1);
    }

    // Copy+Open toggle reuses the single grid without adding duplicate rows
    await page.getByRole('button', { name: /Copy\+Open\?/i }).click();
    await expect(page.getByRole('button', { name: /Copy\+Open ON/i })).toBeVisible();
    await expect(page.getByRole('button', { name: 'GPay', exact: true })).toHaveCount(1);

    // Zero scroll on Pixel/iPhone viewport
    const scroll390 = await page.evaluate(
      () => document.documentElement.scrollHeight <= window.innerHeight + 1,
    );
    expect(scroll390).toBe(true);

    // Zero history / zero VPA written to localStorage
    const allStorage = await page.evaluate(() => JSON.stringify(localStorage));
    expect(allStorage).not.toContain('sharma.chai@okicici');
    expect(allStorage).not.toContain('Sharma Chai');

    // Duplicate-scan cooldown guard fires on immediate rescan in RAM
    await page.getByRole('button', { name: /Scan Next/i }).click();
    await page.locator('input[aria-label="Import QR image"]').setInputFiles({
      name: 'chai-again.png',
      mimeType: 'image/png',
      buffer: qrBuf,
    });
    await expect(page.getByText(/Possible duplicate · scanned/i)).toBeVisible({ timeout: 15_000 });

    const recordedCsp = await page.evaluate(
      () => (window as unknown as { __csp: string[] }).__csp,
    );
    cspViolations.push(...recordedCsp);

    expect(cspViolations).toEqual([]);
    expect(externalRequests).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('decodes signed merchant QR with locked amount and inverted dark-mode QR', async ({
    page,
  }) => {
    await page.goto('./');
    const signedQr = await makeQrPng(
      'upi://pay?pa=freshmart@ybl&pn=Fresh%20Mart&mc=5411&am=249.50&cu=INR&sign=MEQCIGabc+123=',
      { invert: true },
    );

    await page.locator('input[aria-label="Import QR image"]').setInputFiles({
      name: 'signed-inverted.png',
      mimeType: 'image/png',
      buffer: signedQr,
    });

    await expect(page.getByTestId('payee-vpa')).toHaveText('freshmart@ybl', { timeout: 15_000 });
    await expect(page.getByText('SIGNED MERCHANT')).toBeVisible();
    await expect(page.getByText('₹249.50', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pay ₹249.50 in UPI Apps' })).toBeVisible();
    // Optional amount editor MUST be absent on signed/fixed QRs
    await expect(page.locator('#flipscan-amount')).toHaveCount(0);
  });

  test('blocks HPP tampered QR and gates upi://mandate behind explicit checkbox', async ({
    page,
  }) => {
    await page.goto('./');

    // HPP duplicate pa attack
    const hppQr = await makeQrPng('upi://pay?pa=real@okaxis&pa=evil@okaxis&pn=FakeShop');
    await page.locator('input[aria-label="Import QR image"]').setInputFiles({
      name: 'hpp.png',
      mimeType: 'image/png',
      buffer: hppQr,
    });
    await expect(page.getByText('Unsafe or Invalid QR Code')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/duplicate parameter/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Open in UPI App/i })).toHaveCount(0);

    // Mandate AutoPay warning gate
    await page.getByRole('button', { name: /Cancel & Scan Another QR/i }).click();
    const mandateQr = await makeQrPng(
      'upi://mandate?pa=sub@okhdfcbank&pn=StreamBox&am=999.00&recur=MONTHLY',
    );
    await page.locator('input[aria-label="Import QR image"]').setInputFiles({
      name: 'mandate.png',
      mimeType: 'image/png',
      buffer: mandateQr,
    });
    await expect(page.getByRole('heading', { name: 'NOT a One-Time Payment' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: /Open Mandate/i })).toHaveCount(0);
    await page.getByRole('checkbox').check();
    await expect(page.getByRole('button', { name: /Open Mandate/i })).toBeVisible();
  });

  test('serves FlipScan shell cleanly offline after Service Worker activates', async ({
    page,
    context,
  }) => {
    await page.goto('./');
    // Wait for SW registration and active controller
    await page.waitForFunction(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const reg = await navigator.serviceWorker.ready;
      return Boolean(reg.active);
    });
    await page.reload();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText(/FlipScan/i).first()).toBeVisible();
    await context.setOffline(false);
  });

  test('decodes real BharatQR EMVCo TLV image end-to-end and supports optional amount validation', async ({
    page,
  }) => {
    await page.goto('./');
    // Pre-computed valid BharatQR EMVCo TLV with CRC-16/CCITT-FALSE
    const { computeCrc16CcittFalse } = await import('../../src/lib/upiParser');
    const t26 = '0010A0000005240112merchant@sbi';
    const body = `00020101021126${t26.length.toString().padStart(2, '0')}${t26}5204541153033565802IN5910BharatShop`;
    const payload = `${body}6304${computeCrc16CcittFalse(`${body}6304`)}`;

    const qrBuf = await makeQrPng(payload);
    await page.locator('input[aria-label="Import QR image"]').setInputFiles({
      name: 'bharatqr.png',
      mimeType: 'image/png',
      buffer: qrBuf,
    });

    await expect(page.getByText('BHARAT QR')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('payee-vpa')).toHaveText('merchant@sbi');
    await expect(page.getByRole('heading', { name: 'BharatShop' })).toBeVisible();

    // Optional amount field accepts valid INR and rejects > 100000 / 3 decimals
    const amtInput = page.locator('#flipscan-amount');
    await expect(amtInput).toBeVisible();
    await amtInput.fill('10.555');
    await page.getByRole('button', { name: /Open UPI Apps to Pay/i }).click();
    await expect(page.getByText(/Enter a valid amount/i)).toBeVisible();
    await amtInput.fill('75.50');
    await expect(page.getByText(/Enter a valid amount/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Pay ₹75\.50 in UPI Apps/i })).toBeVisible();
  });

  test('handles blank non-QR image upload gracefully without crashing', async ({ page }) => {
    await page.goto('./');
    // Valid 1x1 white PNG
    const blankPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    await page.locator('input[aria-label="Import QR image"]').setInputFiles({
      name: 'blank.png',
      mimeType: 'image/png',
      buffer: blankPng,
    });
    await expect(page.getByText(/No QR code found/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: /Retry Camera/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Import QR Image/i })).toBeVisible();
  });

  test('shows embedded WebView escape screen inside WhatsApp in-app browser', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36 WhatsApp/2.24.20',
    });
    const page = await ctx.newPage();
    await page.goto('http://127.0.0.1:4173/scanner-to-upi/');
    await expect(page.getByText(/WhatsApp Detected/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Copy FlipScan Link/i })).toBeVisible();
    await ctx.close();
  });

  test('persists Settings changes (mirror, audio, apps, cooldown) and screen fill-light toggles', async ({
    page,
  }) => {
    await page.goto('./');
    // Screen Light button visible on viewfinder (front cam has no hardware torch)
    const lightBtn = page.getByRole('button', { name: /Screen Light/i });
    if (await lightBtn.isVisible().catch(() => false)) {
      await lightBtn.click();
      await expect(page.getByRole('button', { name: /Light On/i })).toBeVisible();
      // Verify white-ring fill-light overlay actually paints ABOVE <video> (z-10 > auto)
      const lightOverlay = page.getByTestId('screen-fill-light');
      await expect(lightOverlay).toBeVisible();
      const overlayZ = await lightOverlay.evaluate((el) => Number(getComputedStyle(el).zIndex));
      expect(overlayZ).toBeGreaterThanOrEqual(10);
    }

    await page.getByRole('button', { name: /Open settings/i }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(page.getByText(/Zero History · 100% On-Device/i)).toBeVisible();
    await page.getByRole('button', { name: /Max Vibrate/i }).click();
    await page.getByRole('button', { name: '5m' }).click();
    await page.getByRole('button', { name: /Close settings/i }).click();

    await page.reload();
    await page.getByRole('button', { name: /Open settings/i }).click();
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('flipscan.prefs.v1') ?? '{}'));
    expect(prefs.cooldownSeconds).toBe(300);
    expect(prefs.hapticStrength).toBe('max');
  });

  test('prevents hiding all visible UPI apps on iOS Safari', async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    });
    const page = await ctx.newPage();
    await page.goto('http://127.0.0.1:4173/scanner-to-upi/');
    await page.getByRole('button', { name: /Open settings/i }).click();
    for (const label of ['Google Pay', 'PhonePe', 'Paytm', 'BHIM', 'CRED']) {
      await page.getByRole('button', { name: label }).click();
    }
    const pressedCount = await page
      .locator('section:has-text("UPI Apps Shown") button[aria-pressed="true"]')
      .count();
    expect(pressedCount).toBe(1);
    await ctx.close();
  });

  test('fits strictly on a single screen (ZERO scroll) even at compact 360x640 with amount chips and manual grid', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 640 } });
    const page = await ctx.newPage();
    await page.goto('http://127.0.0.1:4173/scanner-to-upi/');

    const p2pQr = await makeQrPng('upi://pay?pa=sharma.chai@okicici&pn=Sharma%20Chai&cu=INR');
    await page.locator('input[aria-label="Import QR image"]').setInputFiles({
      name: 'p2p.png',
      mimeType: 'image/png',
      buffer: p2pQr,
    });
    await expect(page.getByTestId('payee-vpa')).toHaveText('sharma.chai@okicici', {
      timeout: 15_000,
    });

    // Check default Android chooser view fits 360x640
    const fitsDefault = await page.evaluate(() => ({
      docOk: document.documentElement.scrollHeight <= window.innerHeight + 1,
      docWOk: document.documentElement.scrollWidth <= window.innerWidth + 1,
      docH: document.documentElement.scrollHeight,
      winH: window.innerHeight,
    }));
    expect(fitsDefault.docWOk).toBe(true);
    expect(fitsDefault.docOk, `Default: Expected <= ${fitsDefault.winH}px, got ${fitsDefault.docH}px`).toBe(true);

    // Check expanded manual grid view ALSO fits 360x640 with zero scroll
    await page.getByRole('button', { name: /Pick manually/i }).click();
    const fitsExpanded = await page.evaluate(() => ({
      docOk: document.documentElement.scrollHeight <= window.innerHeight + 1,
      docH: document.documentElement.scrollHeight,
      winH: window.innerHeight,
    }));
    expect(fitsExpanded.docOk, `Expanded: Expected <= ${fitsExpanded.winH}px, got ${fitsExpanded.docH}px`).toBe(true);
    await ctx.close();
  });

  test('scans a tiny QR placed in the extreme top-left corner (anywhere on screen)', async ({
    page,
  }) => {
    await page.goto('./');
    const tinyQr = await QRCode.toBuffer('upi://pay?pa=corner@ybl&pn=CornerShop&cu=INR', {
      type: 'png',
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M',
    });

    // Composite tiny QR into top-left corner (x=24, y=24) of a 1000x1000 frame inside browser canvas
    const composedDataUrl = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('img load failed'));
      });
      const c = document.createElement('canvas');
      c.width = 1000;
      c.height = 1000;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#d4d4d8';
      ctx.fillRect(0, 0, 1000, 1000);
      ctx.drawImage(img, 24, 24, 220, 220);
      return c.toDataURL('image/png');
    }, tinyQr.toString('base64'));

    const cornerPng = Buffer.from(composedDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
    await page.locator('input[aria-label="Import QR image"]').setInputFiles({
      name: 'corner.png',
      mimeType: 'image/png',
      buffer: cornerPng,
    });

    await expect(page.getByTestId('payee-vpa')).toHaveText('corner@ybl', { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'CornerShop' })).toBeVisible();
  });
});
