import type { ParsedQrResult, ThreatFlag } from '../types/flipscan';

const MAX_QR_LENGTH = 4096;
const MAX_STANDARD_UPI_AMOUNT = 100000;
const HIGH_AMOUNT_THRESHOLD = 5000;

// BiDi controls, zero-width chars, BOM, and ASCII control chars (C0 + DEL + C1)
const INVISIBLE_OR_BIDI_RE =
  /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

// Strict NPCI-safe ASCII VPA format: local@handle (no spaces, no non-ASCII homoglyphs)
const ASCII_VPA_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}@[A-Za-z0-9][A-Za-z0-9.-]{1,63}$/;
const NON_ASCII_RE = /[^\x20-\x7E]/;
const AMOUNT_RE = /^\d+(?:\.\d{1,2})?$/;

const SENSITIVE_UNIQUE_KEYS = new Set([
  'pa',
  'am',
  'cu',
  'mc',
  'tr',
  'sign',
  'orgid',
  'mode',
  'purpose',
  'mam',
]);

const KNOWN_SAFE_PSP_HANDLES = new Set([
  '@okicici',
  '@okaxis',
  '@oksbi',
  '@okhdfcbank',
  '@ybl',
  '@ibl',
  '@axl',
  '@paytm',
  '@ptyes',
  '@ptaxis',
  '@pthdfc',
  '@ptsbi',
  '@upi',
  '@apl',
  '@yapl',
  '@rapl',
  '@sbi',
  '@icici',
  '@hdfcbank',
  '@axisbank',
  '@kotak',
  '@barodampay',
  '@cnrb',
  '@indus',
  '@jupiteraxis',
  '@sliceaxis',
  '@cred',
  '@freecharge',
  '@airtel',
  '@jio',
  '@fbl',
  '@pnb',
  '@unionbankofindia',
  '@boi',
  '@indianbank',
  '@postbank',
  '@waaxis',
  '@wahdfcbank',
  '@waicici',
  '@wasbi',
]);

export function sanitizeDisplayText(input: string): { text: string; hadHiddenChars: boolean } {
  const cleaned = input.replace(INVISIBLE_OR_BIDI_RE, '');
  return {
    text: cleaned.trim(),
    hadHiddenChars: cleaned !== input,
  };
}

function safeDecodeQueryComponent(raw: string, plusAsSpace = true): string {
  const prepared = plusAsSpace ? raw.replace(/\+/g, ' ') : raw;
  try {
    return decodeURIComponent(prepared);
  } catch {
    // Fallback for malformed percent-encoding (e.g., stray "%" in merchant note)
    return prepared.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) => {
      try {
        return decodeURIComponent(`%${hex}`);
      } catch {
        return `%${hex}`;
      }
    });
  }
}

export function computeCrc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function parseRawQuery(query: string): {
  pairs: Array<readonly [string, string]>;
  duplicates: string[];
} {
  const pairs: Array<readonly [string, string]> = [];
  const counts = new Map<string, number>();

  for (const part of query.split('&')) {
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    const rawKey = eqIdx === -1 ? part : part.slice(0, eqIdx);
    const rawVal = eqIdx === -1 ? '' : part.slice(eqIdx + 1);
    const key = safeDecodeQueryComponent(rawKey, false).trim().toLowerCase();
    if (!key) continue;
    // Preserve literal '+' inside base64 signatures and cryptographic tokens
    const val = safeDecodeQueryComponent(rawVal, key !== 'sign' && key !== 'orgid');
    pairs.push([key, val] as const);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const duplicates: string[] = [];
  for (const [k, c] of counts) {
    if (c > 1 && SENSITIVE_UNIQUE_KEYS.has(k)) {
      duplicates.push(k);
    }
  }
  return { pairs, duplicates };
}

function validateAmount(
  amountRaw: string,
  warnings: ThreatFlag[],
): { display: string; num: number | null } {
  const trimmed = amountRaw.trim();
  if (!AMOUNT_RE.test(trimmed)) {
    warnings.push({
      code: 'invalid_amount',
      severity: 'warn',
      message: `Unusual amount format ("${sanitizeDisplayText(trimmed).text}"). Verify carefully in your UPI app.`,
    });
    return { display: trimmed, num: null };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) {
    warnings.push({
      code: 'invalid_amount',
      severity: 'warn',
      message: 'QR contains a zero or invalid payment amount.',
    });
    return { display: trimmed, num: null };
  }
  if (num > MAX_STANDARD_UPI_AMOUNT) {
    warnings.push({
      code: 'invalid_amount',
      severity: 'warn',
      message: `Amount ₹${num.toLocaleString('en-IN')} exceeds the standard ₹1,00,000 UPI cap (special merchant categories only).`,
    });
  } else if (num >= HIGH_AMOUNT_THRESHOLD) {
    warnings.push({
      code: 'high_amount',
      severity: 'warn',
      message: `Pre-filled high amount: ₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}. Double-check before paying.`,
    });
  }
  return { display: trimmed, num };
}

function parseEmvTlv(payload: string): Map<string, string> | null {
  const tags = new Map<string, string>();
  let idx = 0;
  while (idx + 4 <= payload.length) {
    const tag = payload.slice(idx, idx + 2);
    const lenStr = payload.slice(idx + 2, idx + 4);
    if (!/^\d{2}$/.test(lenStr)) return null;
    const len = Number(lenStr);
    const valStart = idx + 4;
    const valEnd = valStart + len;
    if (valEnd > payload.length) return null;
    tags.set(tag, payload.slice(valStart, valEnd));
    idx = valEnd;
  }
  return idx === payload.length ? tags : null;
}

function parseBharatQr(trimmed: string): ParsedQrResult {
  const preview = sanitizeDisplayText(trimmed.slice(0, 120)).text;
  const crcIdx = trimmed.lastIndexOf('6304');
  if (crcIdx === -1 || crcIdx + 8 !== trimmed.length) {
    return {
      status: 'blocked',
      kind: 'invalid',
      rawPreview: preview,
      reasons: [
        {
          code: 'emv_incomplete',
          severity: 'block',
          message: 'Incomplete BharatQR / EMVCo payload (missing CRC checksum).',
        },
      ],
    };
  }

  const providedCrc = trimmed.slice(crcIdx + 4).toUpperCase();
  const computedCrc = computeCrc16CcittFalse(trimmed.slice(0, crcIdx + 4));
  if (providedCrc !== computedCrc) {
    return {
      status: 'blocked',
      kind: 'invalid',
      rawPreview: preview,
      reasons: [
        {
          code: 'emv_bad_crc',
          severity: 'block',
          message: 'BharatQR checksum failed — QR may be corrupted or tampered with.',
        },
      ],
    };
  }

  const rootTags = parseEmvTlv(trimmed);
  if (!rootTags) {
    return {
      status: 'blocked',
      kind: 'invalid',
      rawPreview: preview,
      reasons: [
        {
          code: 'emv_incomplete',
          severity: 'block',
          message: 'Could not decode BharatQR TLV structure.',
        },
      ],
    };
  }

  // UPI Merchant Account Information typically sits in tags 26, 27, or 28
  let vpa: string | null = null;
  for (const tagId of ['26', '27', '28']) {
    const val = rootTags.get(tagId);
    if (!val) continue;
    const sub = parseEmvTlv(val);
    if (!sub) continue;
    const aid = (sub.get('00') ?? '').toUpperCase();
    const candidate = sub.get('01') ?? '';
    if ((aid === 'A000000524' || aid.includes('UPI') || candidate.includes('@')) && candidate.includes('@')) {
      vpa = candidate.trim();
      break;
    }
  }

  if (!vpa) {
    return {
      status: 'blocked',
      kind: 'invalid',
      rawPreview: preview,
      reasons: [
        {
          code: 'emv_incomplete',
          severity: 'block',
          message: 'BharatQR contains no UPI ID (card-only standee).',
        },
      ],
    };
  }

  const warnings: ThreatFlag[] = [];
  if (NON_ASCII_RE.test(vpa) || !ASCII_VPA_RE.test(vpa)) {
    return {
      status: 'blocked',
      kind: 'invalid',
      rawPreview: preview,
      reasons: [
        {
          code: 'non_ascii_vpa',
          severity: 'block',
          message: 'BharatQR contains a non-ASCII or malformed UPI ID.',
        },
      ],
    };
  }

  const rawName = rootTags.get('59') ?? null;
  let payeeName: string | null = null;
  if (rawName !== null) {
    const cleaned = sanitizeDisplayText(rawName);
    payeeName = cleaned.text || null;
    if (cleaned.hadHiddenChars) {
      warnings.push({
        code: 'bidi_or_invisible',
        severity: 'warn',
        message: 'Hidden Unicode/control characters were stripped from the payee name.',
      });
    }
  }

  const mc = rootTags.get('52')?.trim() || null;
  const currencyCode = rootTags.get('53')?.trim() ?? '356';
  const currency = currencyCode === '356' ? 'INR' : currencyCode;
  if (currency !== 'INR') {
    warnings.push({
      code: 'foreign_currency',
      severity: 'warn',
      message: `Unexpected currency code (${currency}) — expected INR (356).`,
    });
  }

  const rawAmount = rootTags.get('54')?.trim() || null;
  let amount: string | null = null;
  if (rawAmount) {
    amount = validateAmount(rawAmount, warnings).display;
  }

  // Synthesize standard upi://pay URI cleanly from verified EMV fields
  const queryParts: string[] = [`pa=${encodeURIComponent(vpa)}`];
  if (payeeName) queryParts.push(`pn=${encodeURIComponent(payeeName)}`);
  if (mc) queryParts.push(`mc=${encodeURIComponent(mc)}`);
  if (amount) queryParts.push(`am=${encodeURIComponent(amount)}`);
  queryParts.push(`cu=${encodeURIComponent(currency)}`);

  const synthesizedUri = `upi://pay?${queryParts.join('&')}`;
  const atIdx = vpa.lastIndexOf('@');
  const pspHandle = atIdx === -1 ? '' : vpa.slice(atIdx).toLowerCase();
  if (pspHandle && !KNOWN_SAFE_PSP_HANDLES.has(pspHandle)) {
    warnings.push({
      code: 'vpa_suspicious',
      severity: 'info',
      message: `Less common UPI handle (${pspHandle}). Confirm payee name inside your UPI app.`,
    });
  }

  const hasWarn = warnings.some((w) => w.severity === 'warn');
  return {
    status: hasWarn ? 'warn' : 'safe',
    kind: 'bharat_qr',
    rawUri: synthesizedUri,
    vpa,
    pspHandle,
    payeeName,
    amount,
    currency,
    note: null,
    merchantCode: mc,
    isMerchant: Boolean(mc && mc !== '0000'),
    isSigned: false,
    canEditAmount: amount === null,
    warnings,
    params: queryParts.map((part) => {
      const i = part.indexOf('=');
      return [part.slice(0, i), safeDecodeQueryComponent(part.slice(i + 1))] as const;
    }),
  };
}

export function parseQrPayload(raw: string): ParsedQrResult {
  const trimmed = raw.trim();
  const preview = sanitizeDisplayText(trimmed.slice(0, 140)).text;

  if (!trimmed) {
    return {
      status: 'blocked',
      kind: 'invalid',
      rawPreview: '',
      reasons: [{ code: 'invalid_uri', severity: 'block', message: 'Empty QR code payload.' }],
    };
  }

  if (trimmed.length > MAX_QR_LENGTH) {
    return {
      status: 'blocked',
      kind: 'invalid',
      rawPreview: preview,
      reasons: [
        {
          code: 'excessive_length',
          severity: 'block',
          message: `QR payload is unusually large (${trimmed.length} chars) and was blocked.`,
        },
      ],
    };
  }

  // EMVCo / BharatQR starts with payload format indicator "000201"
  if (trimmed.startsWith('000201')) {
    return parseBharatQr(trimmed);
  }

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(trimmed);
  const rawColonScheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed)?.[1]?.toLowerCase() ?? null;

  if (
    rawColonScheme === 'javascript' ||
    rawColonScheme === 'data' ||
    rawColonScheme === 'file' ||
    rawColonScheme === 'vbscript' ||
    rawColonScheme === 'intent'
  ) {
    return {
      status: 'blocked',
      kind: 'malicious_scheme',
      rawPreview: preview,
      reasons: [
        {
          code: 'malicious_scheme',
          severity: 'block',
          message: `Blocked unsafe "${rawColonScheme}:" link inside QR code.`,
        },
      ],
    };
  }

  if (!schemeMatch) {
    return {
      status: 'blocked',
      kind: 'non_upi_url',
      rawPreview: preview,
      reasons: [
        {
          code: 'non_upi_url',
          severity: 'block',
          message: 'This QR code does not contain a UPI payment link.',
        },
      ],
    };
  }

  const scheme = schemeMatch[1]!.toLowerCase();
  if (scheme !== 'upi') {
    return {
      status: 'blocked',
      kind: 'non_upi_url',
      rawPreview: preview,
      reasons: [
        {
          code: 'non_upi_url',
          severity: 'block',
          message: `This QR opens "${scheme}://", not a UPI payment. Not launched for your safety.`,
        },
      ],
    };
  }

  const afterScheme = trimmed.slice(schemeMatch[0].length);
  const qIdx = afterScheme.indexOf('?');
  const hostPath = (qIdx === -1 ? afterScheme : afterScheme.slice(0, qIdx))
    .replace(/\/+$/, '')
    .toLowerCase();
  const queryWithMaybeHash = qIdx === -1 ? '' : afterScheme.slice(qIdx + 1);
  const hashIdx = queryWithMaybeHash.indexOf('#');
  const query = hashIdx === -1 ? queryWithMaybeHash : queryWithMaybeHash.slice(0, hashIdx);

  if (hostPath === 'collect') {
    return {
      status: 'blocked',
      kind: 'invalid',
      rawPreview: preview,
      reasons: [
        {
          code: 'collect_request',
          severity: 'block',
          message: 'Blocked suspicious UPI collect request QR. Only direct pay QRs are supported.',
        },
      ],
    };
  }

  if (hostPath !== 'pay' && hostPath !== 'mandate') {
    return {
      status: 'blocked',
      kind: 'invalid',
      rawPreview: preview,
      reasons: [
        {
          code: 'invalid_uri',
          severity: 'block',
          message: `Unsupported UPI action "upi://${sanitizeDisplayText(hostPath).text}".`,
        },
      ],
    };
  }

  const { pairs, duplicates } = parseRawQuery(query);
  if (duplicates.length > 0) {
    return {
      status: 'blocked',
      kind: 'hpp_attack',
      rawPreview: preview,
      reasons: [
        {
          code: 'hpp_duplicate',
          severity: 'block',
          message: `Tampered QR detected: duplicate parameter(s) [${duplicates.join(', ')}]. Blocked to prevent payee/amount spoofing.`,
        },
      ],
    };
  }

  const map = new Map<string, string>();
  for (const [k, v] of pairs) {
    map.set(k, v);
  }

  if (hostPath === 'mandate') {
    const rawPa = map.get('pa')?.trim() || null;
    const rawPn = map.get('pn') ?? null;
    const cleanPn = rawPn ? sanitizeDisplayText(rawPn).text || null : null;
    const cleanPa = rawPa ? sanitizeDisplayText(rawPa).text || null : null;
    const amount = map.get('am')?.trim() || null;
    const frequency = map.get('recur')?.trim() || map.get('recurtype')?.trim() || null;
    return {
      status: 'warn_mandate',
      kind: 'upi_mandate',
      rawUri: trimmed,
      vpa: cleanPa,
      payeeName: cleanPn,
      amount,
      frequency,
      warnings: [
        {
          code: 'mandate_autopay',
          severity: 'warn',
          message:
            'This QR sets up a RECURRING AUTOPAY MANDATE — NOT a one-time payment. Do NOT approve unless you intentionally started a subscription.',
        },
      ],
    };
  }

  const rawVpa = (map.get('pa') ?? '').trim();
  if (!rawVpa) {
    return {
      status: 'blocked',
      kind: 'invalid',
      rawPreview: preview,
      reasons: [
        {
          code: 'invalid_uri',
          severity: 'block',
          message: 'UPI QR is missing the payee UPI ID ("pa").',
        },
      ],
    };
  }

  if (NON_ASCII_RE.test(rawVpa)) {
    return {
      status: 'blocked',
      kind: 'invalid',
      rawPreview: preview,
      reasons: [
        {
          code: 'non_ascii_vpa',
          severity: 'block',
          message: 'Blocked spoofed UPI ID containing non-ASCII / lookalike characters.',
        },
      ],
    };
  }

  if (!ASCII_VPA_RE.test(rawVpa)) {
    return {
      status: 'blocked',
      kind: 'invalid',
      rawPreview: preview,
      reasons: [
        {
          code: 'invalid_uri',
          severity: 'block',
          message: 'UPI ID format looks invalid or malformed.',
        },
      ],
    };
  }

  const warnings: ThreatFlag[] = [];
  const rawName = map.get('pn');
  let payeeName: string | null = null;
  if (rawName !== undefined) {
    const cleaned = sanitizeDisplayText(rawName);
    payeeName = cleaned.text || null;
    if (cleaned.hadHiddenChars) {
      warnings.push({
        code: 'bidi_or_invisible',
        severity: 'warn',
        message: 'Hidden Unicode / direction-override characters were stripped from the payee name.',
      });
    }
  }

  const rawNote = map.get('tn');
  let note: string | null = null;
  if (rawNote !== undefined) {
    const cleaned = sanitizeDisplayText(rawNote);
    note = cleaned.text || null;
    if (cleaned.hadHiddenChars) {
      warnings.push({
        code: 'bidi_or_invisible',
        severity: 'warn',
        message: 'Hidden Unicode / control characters were stripped from the payment note.',
      });
    }
  }

  const rawCu = (map.get('cu') ?? 'INR').trim().toUpperCase();
  const currency = sanitizeDisplayText(rawCu || 'INR').text || 'INR';
  if (currency !== 'INR') {
    warnings.push({
      code: 'foreign_currency',
      severity: 'warn',
      message: `Unexpected currency "${currency}" (expected INR). Verify carefully before paying.`,
    });
  }

  const rawAmount = map.get('am')?.trim() || null;
  let amount: string | null = null;
  if (rawAmount) {
    amount = validateAmount(rawAmount, warnings).display;
  }

  const mcRaw = map.get('mc')?.trim() || null;
  const merchantCode = mcRaw ? sanitizeDisplayText(mcRaw).text || null : null;
  const isMerchant = Boolean(merchantCode && merchantCode !== '0000');
  const signRaw = map.get('sign')?.trim() || '';
  const isSigned = signRaw.length > 0;

  if (isMerchant && !isSigned) {
    warnings.push({
      code: 'unsigned_merchant',
      severity: 'warn',
      message:
        'Merchant code present without a digital signature. Some UPI apps may flag web-launched intents — use Copy ID or Share QR if blocked.',
    });
  }

  const atIdx = rawVpa.lastIndexOf('@');
  const pspHandle = atIdx === -1 ? '' : rawVpa.slice(atIdx).toLowerCase();
  if (pspHandle && !KNOWN_SAFE_PSP_HANDLES.has(pspHandle)) {
    warnings.push({
      code: 'vpa_suspicious',
      severity: 'info',
      message: `Less common UPI handle (${pspHandle}). Verify the recipient name inside your UPI app.`,
    });
  }

  const hasWarn = warnings.some((w) => w.severity === 'warn');

  return {
    status: hasWarn ? 'warn' : 'safe',
    kind: 'upi_pay',
    rawUri: trimmed,
    vpa: rawVpa,
    pspHandle,
    payeeName,
    amount,
    currency,
    note,
    merchantCode,
    isMerchant,
    isSigned,
    canEditAmount: !isSigned && amount === null,
    warnings,
    params: pairs,
  };
}
