import { describe, expect, it } from 'vitest';
import { computeCrc16CcittFalse, parseQrPayload, sanitizeDisplayText } from '../src/lib/upiParser';

function buildEmvWithCrc(bodyWithoutCrcValue: string): string {
  const payload = `${bodyWithoutCrcValue}6304`;
  return `${payload}${computeCrc16CcittFalse(payload)}`;
}

describe('upiParser', () => {
  it('parses a standard P2P upi://pay QR as safe and allows editing amount when unsigned & empty', () => {
    const raw = 'upi://pay?pa=sharma.chai@okicici&pn=Sharma%20Chai&cu=INR';
    const res = parseQrPayload(raw);

    expect(res.status).toBe('safe');
    if (res.status !== 'safe') return;
    expect(res.kind).toBe('upi_pay');
    expect(res.rawUri).toBe(raw);
    expect(res.vpa).toBe('sharma.chai@okicici');
    expect(res.pspHandle).toBe('@okicici');
    expect(res.payeeName).toBe('Sharma Chai');
    expect(res.amount).toBeNull();
    expect(res.currency).toBe('INR');
    expect(res.isMerchant).toBe(false);
    expect(res.isSigned).toBe(false);
    expect(res.canEditAmount).toBe(true);
    expect(res.warnings).toHaveLength(0);
  });

  it('preserves exact signed merchant parameters verbatim and disables amount editing', () => {
    const raw =
      'upi://pay?pa=merchant@ybl&pn=Fresh%20Mart&mc=5411&tr=TXN123&mode=02&purpose=00&orgid=159002&am=249.50&cu=INR&sign=MEQCIGabc+123/456=';
    const res = parseQrPayload(raw);

    expect(res.status).toBe('safe');
    if (res.status !== 'safe') return;
    expect(res.rawUri).toBe(raw);
    expect(res.isMerchant).toBe(true);
    expect(res.isSigned).toBe(true);
    expect(res.merchantCode).toBe('5411');
    expect(res.amount).toBe('249.50');
    expect(res.canEditAmount).toBe(false);
    expect(res.params.find(([k]) => k === 'orgid')?.[1]).toBe('159002');
    expect(res.params.find(([k]) => k === 'sign')?.[1]).toBe('MEQCIGabc+123/456=');
  });

  it('flags merchant QR with mc present but no sign and locks fixed amount', () => {
    const raw = 'upi://pay?pa=cafe@axl&pn=Cafe%20Rio&mc=5812&am=120.00&cu=INR';
    const res = parseQrPayload(raw);

    expect(res.status).toBe('warn');
    if (res.status !== 'warn') return;
    expect(res.isMerchant).toBe(true);
    expect(res.isSigned).toBe(false);
    expect(res.canEditAmount).toBe(false);
    expect(res.warnings.some((w) => w.code === 'unsigned_merchant')).toBe(true);
  });

  it('warns on high pre-filled amount >= 5000', () => {
    const raw = 'upi://pay?pa=store@ibl&pn=Big%20Store&am=12500.00&cu=INR';
    const res = parseQrPayload(raw);

    expect(res.status).toBe('warn');
    if (res.status !== 'warn') return;
    expect(res.warnings.some((w) => w.code === 'high_amount')).toBe(true);
  });

  it('handles + as space in query values and trims raw whitespace around scanned string', () => {
    const raw = '  upi://pay?pa=tea.stall@paytm&pn=Raju+Tea+Stall&tn=2+cups&cu=INR  ';
    const res = parseQrPayload(raw);

    expect(res.status).toBe('safe');
    if (res.status !== 'safe') return;
    expect(res.payeeName).toBe('Raju Tea Stall');
    expect(res.note).toBe('2 cups');
  });

  it('accepts uppercase UPI://PAY scheme while preserving original payload', () => {
    const raw = 'UPI://PAY?pa=shop@upi&pn=Local%20Shop';
    const res = parseQrPayload(raw);
    expect(res.status).toBe('safe');
    if (res.status !== 'safe') return;
    expect(res.vpa).toBe('shop@upi');
    expect(res.currency).toBe('INR');
  });

  it('routes upi://mandate to warn_mandate danger gate with details', () => {
    const raw = 'upi://mandate?pa=sub@okhdfcbank&pn=SneakyApp&am=999.00&recur=MONTHLY';
    const res = parseQrPayload(raw);

    expect(res.status).toBe('warn_mandate');
    if (res.status !== 'warn_mandate') return;
    expect(res.vpa).toBe('sub@okhdfcbank');
    expect(res.payeeName).toBe('SneakyApp');
    expect(res.amount).toBe('999.00');
    expect(res.frequency).toBe('MONTHLY');
    expect(res.warnings.some((w) => w.code === 'mandate_autopay')).toBe(true);
  });

  it('hard-blocks HTTP Parameter Pollution with duplicate pa, am, cu, mc, tr, or sign', () => {
    const dupes = [
      'upi://pay?pa=real@okaxis&pa=evil@okaxis&pn=Shop',
      'upi://pay?pa=real@okaxis&%70%61=evil@okaxis&pn=Shop',
      'upi://pay?pa=real@okaxis&am=10&am=9999',
      'upi://pay?pa=real@okaxis&cu=INR&cu=USD',
      'upi://pay?pa=real@okaxis&mc=5411&mc=0000',
      'upi://pay?pa=real@okaxis&tr=1&tr=2',
      'upi://pay?pa=real@okaxis&sign=a&sign=b',
      'upi://pay?pa=real@okaxis&PA=evil@okaxis',
    ];
    for (const raw of dupes) {
      const res = parseQrPayload(raw);
      expect(res.status, raw).toBe('blocked');
      if (res.status !== 'blocked') continue;
      expect(res.kind, raw).toBe('hpp_attack');
      expect(res.reasons.some((r) => r.code === 'hpp_duplicate'), raw).toBe(true);
    }
  });

  it('strips and flags BiDi override and zero-width characters in payee name', () => {
    const raw = 'upi://pay?pa=test@okicici&pn=Safe\u202EgnihsihP\u200B';
    const res = parseQrPayload(raw);

    expect(res.status).toBe('warn');
    if (res.status !== 'warn') return;
    expect(res.payeeName).not.toContain('\u202E');
    expect(res.payeeName).not.toContain('\u200B');
    expect(res.warnings.some((w) => w.code === 'bidi_or_invisible')).toBe(true);
  });

  it('hard-blocks non-ASCII / homoglyph characters inside VPA', () => {
    const raw = 'upi://pay?pa=аdmin@okicici&pn=Bank'; // Cyrillic 'а'
    const res = parseQrPayload(raw);

    expect(res.status).toBe('blocked');
    if (res.status !== 'blocked') return;
    expect(res.reasons.some((r) => r.code === 'non_ascii_vpa')).toBe(true);
  });

  it('hard-blocks malicious schemes and non-UPI URLs', () => {
    const cases: Array<[string, 'malicious_scheme' | 'non_upi_url' | 'invalid']> = [
      ['javascript:alert(1)', 'malicious_scheme'],
      ['data:text/html,<script>alert(1)</script>', 'malicious_scheme'],
      ['file:///etc/passwd', 'malicious_scheme'],
      ['intent://pay?pa=x@y#Intent;scheme=upi;package=com.evil.app;end;', 'malicious_scheme'],
      ['https://evil-phish.example/pay', 'non_upi_url'],
      ['http://example.com', 'non_upi_url'],
      ['WIFI:T:WPA;S:Guest;P:pass;;', 'non_upi_url'],
      ['upi://collect?pa=evil@okaxis', 'invalid'],
      ['', 'invalid'],
      ['upi://pay?pn=NoVpaHere', 'invalid'],
      ['upi://pay?pa=not-a-valid-vpa', 'invalid'],
    ];

    for (const [raw, expectedKind] of cases) {
      const res = parseQrPayload(raw);
      expect(res.status, raw).toBe('blocked');
      if (res.status !== 'blocked') continue;
      expect(res.kind, raw).toBe(expectedKind);
    }
  });

  it('warns on foreign currency != INR and flags invalid amounts', () => {
    const foreign = parseQrPayload('upi://pay?pa=x@okaxis&pn=Shop&cu=USD&am=10.00');
    expect(foreign.status).toBe('warn');
    if (foreign.status === 'warn') {
      expect(foreign.warnings.some((w) => w.code === 'foreign_currency')).toBe(true);
    }

    const badAmounts = [
      'upi://pay?pa=x@okaxis&am=0',
      'upi://pay?pa=x@okaxis&am=-5',
      'upi://pay?pa=x@okaxis&am=10.555',
      'upi://pay?pa=x@okaxis&am=abc',
      'upi://pay?pa=x@okaxis&am=100001',
    ];
    for (const raw of badAmounts) {
      const res = parseQrPayload(raw);
      expect(res.status, raw).toBe('warn');
      if (res.status === 'warn') {
        expect(res.warnings.some((w) => w.code === 'invalid_amount'), raw).toBe(true);
      }
    }
  });

  it('rejects oversized QR payloads (> 4096 chars) without throwing', () => {
    const huge = `upi://pay?pa=x@okaxis&tn=${'A'.repeat(5000)}`;
    const res = parseQrPayload(huge);
    expect(res.status).toBe('blocked');
    if (res.status === 'blocked') {
      expect(res.reasons.some((r) => r.code === 'excessive_length')).toBe(true);
    }
  });

  it('survives malformed percent-encoding and random fuzz inputs without throwing', () => {
    const weird = [
      'upi://pay?pa=a@b&pn=%E0%A4%A',
      'upi://pay?pa=a@b&pn=%%%ZZZ',
      'upi://pay?&&===&&pa=a@b',
      '00020101021226',
      '0002019999ZZZZ',
    ];
    for (const w of weird) {
      expect(() => parseQrPayload(w)).not.toThrow();
    }
    for (let i = 0; i < 100; i++) {
      const s = Array.from({ length: i % 80 }, (_, j) => String.fromCharCode((i * 31 + j * 17) % 128)).join('');
      expect(() => parseQrPayload(s)).not.toThrow();
    }
  });

  it('decodes valid BharatQR / EMVCo TLV payload with verified CRC-16 and constructs upi://pay URI', () => {
    // Sub-tag 00=A000000524, 01=merchant@sbi inside tag 26
    const t26 = '0010A0000005240112merchant@sbi';
    const body = `00020101021126${t26.length.toString().padStart(2, '0')}${t26}520454115303356540550.005802IN5910BharatShop`;
    const emv = buildEmvWithCrc(body);
    const res = parseQrPayload(emv);

    expect(res.status).toBe('warn');
    if (res.status !== 'warn') return;
    expect(res.kind).toBe('bharat_qr');
    expect(res.warnings.some((w) => w.code === 'unsigned_merchant')).toBe(true);
    expect(res.vpa).toBe('merchant@sbi');
    expect(res.payeeName).toBe('BharatShop');
    expect(res.merchantCode).toBe('5411');
    expect(res.amount).toBe('50.00');
    expect(res.currency).toBe('INR');
    expect(res.rawUri).toContain('upi://pay?');
  });

  it('blocks BharatQR / EMVCo TLV payload with corrupted CRC-16 checksum', () => {
    const t26 = '0010A0000005240112merchant@sbi';
    const body = `00020101021126${t26.length.toString().padStart(2, '0')}${t26}53033565802IN5910BharatShop`;
    const good = buildEmvWithCrc(body);
    const bad = `${good.slice(0, -1)}${good.endsWith('0') ? '1' : '0'}`;
    const res = parseQrPayload(bad);

    expect(res.status).toBe('blocked');
    if (res.status === 'blocked') {
      expect(res.reasons.some((r) => r.code === 'emv_bad_crc')).toBe(true);
    }
  });

  it('verifies UTF-8 Hindi BharatQR CRC-16, emits unsigned_merchant, keeps literal @, and blocks duplicate tags', () => {
    const hindiName = 'शर्मा चाय';
    const t26 = '0010A0000005240112merchant@sbi';
    const body = `00020101021126${t26.length.toString().padStart(2, '0')}${t26}5204541153033565802IN59${hindiName.length.toString().padStart(2, '0')}${hindiName}`;
    const emv = buildEmvWithCrc(body);
    const res = parseQrPayload(emv);
    expect(res.status).toBe('warn');
    if (res.status === 'warn') {
      expect(res.payeeName).toBe(hindiName);
      expect(res.rawUri).toContain('pa=merchant@sbi');
      expect(res.rawUri).not.toContain('%40');
      expect(res.warnings.some((w) => w.code === 'unsigned_merchant')).toBe(true);
    }

    // Duplicate tag 54 (amount) must be blocked
    const dupBody = `00020101021126${t26.length.toString().padStart(2, '0')}${t26}5303356540510.00540599.005802IN5904Shop`;
    expect(parseQrPayload(buildEmvWithCrc(dupBody)).status).toBe('blocked');
  });

  it('blocks hidden-char parameter keys, duplicate pn/amrule, semicolon smuggling, and mixed-script payee names', () => {
    const attacks = [
      'upi://pay?pa=real@okaxis&p%00a=evil@okaxis',
      'upi://pay?pa=real@okaxis&p%E2%80%8Ba=evil@okaxis',
      'upi://pay?pa=real@okaxis&pn=Real&pn=Fake',
      'upi://mandate?pa=real@okaxis&amrule=MAX&amrule=EXACT',
      'upi://pay?pa=real@okaxis&tn=hello;pa=evil@okaxis',
    ];
    for (const a of attacks) {
      expect(parseQrPayload(a).status, a).toBe('blocked');
    }

    // Stray % next to encoded BiDi control must still decode & flag BiDi!
    const strayPct = parseQrPayload('upi://pay?pa=shop@okaxis&pn=50%OFF%E2%80%AEBank');
    expect(strayPct.status).toBe('warn');
    if (strayPct.status === 'warn') {
      expect(strayPct.warnings.some((w) => w.code === 'bidi_or_invisible')).toBe(true);
      expect(strayPct.payeeName).not.toContain('\u202E');
    }

    // Mixed Latin + Cyrillic payee name warning
    const mixed = parseQrPayload('upi://pay?pa=shop@okaxis&pn=StаteBank'); // Cyrillic а
    expect(mixed.status).toBe('warn');
    if (mixed.status === 'warn') {
      expect(mixed.warnings.some((w) => w.code === 'bidi_or_invisible')).toBe(true);
    }
  });

  it('sanitizes and validates upi://mandate fields and strips #fragment', () => {
    const m = parseQrPayload('upi://mandate?pa=sub@okicici&pn=App\u061C&am=999.00&recur=MONTHLY#evil');
    expect(m.status).toBe('warn_mandate');
    if (m.status === 'warn_mandate') {
      expect(m.rawUri).not.toContain('#evil');
      expect(m.payeeName).toBe('App');
      expect(m.warnings.some((w) => w.code === 'bidi_or_invisible')).toBe(true);
    }
    expect(parseQrPayload('upi://mandate?pa=аdmin@okicici&am=999').status).toBe('blocked');
  });

  it('sanitizes control chars from display text', () => {
    const out = sanitizeDisplayText('Hello\u0000\u202E\u200DWorld');
    expect(out.text).toBe('HelloWorld');
    expect(out.hadHiddenChars).toBe(true);
  });
});
