import type { ParsedQrResult, ThreatFlag } from '../types/flipscan';

const MAX_QR_LENGTH = 4096;
const MAX_STANDARD_UPI_AMOUNT = 100000;
const HIGH_AMOUNT_THRESHOLD = 5000;

// Extended invisible, format, BiDi override/isolate, Arabic letter mark, line/paragraph sep, filler, and control chars
const INVISIBLE_OR_BIDI_RE =
  /[\u0000-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFEFF\uFFA0]/g;

// Strict NPCI-safe ASCII VPA format: local@handle (no spaces, no non-ASCII homoglyphs)
const ASCII_VPA_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}@[A-Za-z0-9][A-Za-z0-9.-]{1,63}$/;
const NON_ASCII_RE = /[^\x20-\x7E]/;
const AMOUNT_RE = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;
const SEMICOLON_SMUGGLE_RE = /;\s*(?:pa|am|cu|pn|mc|tr|sign|amrule|recur)\s*=/i;

const SENSITIVE_UNIQUE_KEYS = new Set([
  'pa',
  'pn',
  'tn',
  'am',
  'amrule',
  'cu',
  'mc',
  'tr',
  'tid',
  'mid',
  'url',
  'sign',
  'orgid',
  'mode',
  'purpose',
  'mam',
  'recur',
  'recurtype',
  'recurvalue',
  'validitystart',
  'validityend',
  'rev',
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

const TEXT_ENCODER = new TextEncoder();

export function sanitizeDisplayText(input: string): { text: string; hadHiddenChars: boolean } {
  const cleaned = input.replace(INVISIBLE_OR_BIDI_RE, '');
  return {
    text: cleaned.trim(),
    hadHiddenChars: cleaned !== input,
  };
}

function hasMixedLatinAndConfusableScript(input: string): boolean {
  const hasLatin = /[A-Za-z]/.test(input);
  const hasCyrillicOrGreek = /[\u0370-\u03FF\u0400-\u04FF]/.test(input);
  return hasLatin && hasCyrillicOrGreek;
}

function safeDecodeQueryComponent(raw: string, plusAsSpace = true): string {
  const prepared = plusAsSpace ? raw.replace(/\+/g, ' ') : raw;
  try {
    return decodeURIComponent(prepared);
  } catch {
    // Decode maximal valid percent-encoded runs so valid multi-byte UTF-8 (e.g. %E2%80%AE)
    // is still decoded and caught by INVISIBLE_OR_BIDI_RE even when a stray '%' appears nearby.
    return prepared.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        // Walk chunks to decode any valid UTF-8 sequences inside a partially corrupt run
        let out = '';
        let i = 0;
        while (i < run.length) {
          let decoded: string | null = null;
          for (const byteCount of [4, 3, 2, 1]) {
            const sliceLen = byteCount * 3;
            if (i + sliceLen <= run.length) {
              try {
                decoded = decodeURIComponent(run.slice(i, i + sliceLen));
                out += decoded;
                i += sliceLen;
                break;
              } catch {
                // try shorter sequence
              }
            }
          }
          if (decoded === null) {
            out += run.slice(i, i + 3);
            i += 3;
          }
        }
        return out;
      }
    });
  }
}

export function computeCrc16CcittFalse(input: string): string {
  const bytes = TEXT_ENCODER.encode(input);
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= (bytes[i] ?? 0) << 8;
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
  hiddenKeyAttack: boolean;
  semicolonSmuggle: boolean;
} {
  const pairs: Array<readonly [string, string]> = [];
  const counts = new Map<string, number>();
  let hiddenKeyAttack = false;
  let semicolonSmuggle = false;

  for (const part of query.split('&')) {
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    const rawKey = eqIdx === -1 ? part : part.slice(0, eqIdx);
    const rawVal = eqIdx === -1 ? '' : part.slice(eqIdx + 1);
    const decodedKey = safeDecodeQueryComponent(rawKey, false);
    const { text: cleanKey, hadHiddenChars } = sanitizeDisplayText(decodedKey);
    if (hadHiddenChars) {
      hiddenKeyAttack = true;
    }
    const key = cleanKey.toLowerCase();
    if (!key) continue;

    // Preserve literal '+' inside base64 signatures and cryptographic tokens
    const val = safeDecodeQueryComponent(rawVal, key !== 'sign' && key !== 'orgid');
    if (SEMICOLON_SMUGGLE_RE.test(val)) {
      semicolonSmuggle = true;
    }
    pairs.push([key, val] as const);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const duplicates: string[] = [];
  for (const [k, c] of counts) {
    if (c > 1 && SENSITIVE_UNIQUE_KEYS.has(k)) {
      duplicates.push(k);
    }
  }
  return { pairs, duplicates, hiddenKeyAttack, semicolonSmuggle };
}

function validateAmount(
  amountRaw: string,
  currency: string,
  warnings: ThreatFlag[],
): { display: string; num: number | null } {
  const trimmed = sanitizeDisplayText(amountRaw).text;
  if (!AMOUNT_RE.test(trimmed)) {
    warnings.push({
      code: 'invalid_amount',
      severity: 'warn',
      message: `Unusual amount format ("${trimmed}"). Verify carefully in your UPI app.`,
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
  if (currency === 'INR') {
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
  }
  return { display: trimmed, num };
}

function parseEmvTlv(payload: string): { tags: Map<string, string>; lastTag: string | null } | null {
  const tags = new Map<string, string>();
  let lastTag: string | null = null;
  let idx = 0;
  while (idx + 4 <= payload.length) {
    const tag = payload.slice(idx, idx + 2);
    const lenStr = payload.slice(idx + 2, idx + 4);
    if (!/^\d{2}$/.test(lenStr)) return null;
    const len = Number(lenStr);
    const valStart = idx + 4;
    const valEnd = valStart + len;
    if (valEnd > payload.length) return null;
    // Reject duplicate tags to block EMVCo parameter pollution
    if (tags.has(tag)) return null;
    tags.set(tag, payload.slice(valStart, valEnd));
    lastTag = tag;
    idx = valEnd;
  }
  return idx === payload.length ? { tags, lastTag } : null;
}

function parseBharatQr(trimmed: string): ParsedQrResult {
  const preview = sanitizeDisplayText(trimmed.slice(0, 120)).text;
  const crcIdx = trimmed.length - 8;
  if (crcIdx < 6 || trimmed.slice(crcIdx, crcIdx + 4) !== '6304') {
    return {
      status: 'blocked',
      kind: 'invalid',
      rawPreview: preview,
      reasons: [
        {
          code: 'emv_incomplete',
          severity: 'block',
          message: 'Incomplete BharatQR / EMVCo payload (missing trailing CRC checksum).',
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

  const parsedRoot = parseEmvTlv(trimmed);
  if (!parsedRoot || parsedRoot.lastTag !== '63') {
    return {
      status: 'blocked',
      kind: 'hpp_attack',
      rawPreview: preview,
      reasons: [
        {
          code: 'hpp_duplicate',
          severity: 'block',
          message: 'Invalid or duplicate BharatQR TLV fields detected. Blocked for safety.',
        },
      ],
    };
  }
  const rootTags = parsedRoot.tags;

  // EMVCo Merchant Account Information spans tags 26 through 51
  let vpa: string | null = null;
  for (let tagNum = 26; tagNum <= 51; tagNum++) {
    const val = rootTags.get(String(tagNum));
    if (!val) continue;
    const subParsed = parseEmvTlv(val);
    if (!subParsed) continue;
    const aid = (subParsed.tags.get('00') ?? '').toUpperCase();
    const candidate = subParsed.tags.get('01') ?? '';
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
    if (cleaned.hadHiddenChars || (payeeName && hasMixedLatinAndConfusableScript(payeeName))) {
      warnings.push({
        code: 'bidi_or_invisible',
        severity: 'warn',
        message: 'Suspicious hidden or mixed-script characters detected in merchant name.',
      });
    }
  }

  // Extract optional reference/note from EMVCo tag 62 (Additional Data Field)
  let note: string | null = null;
  let tr: string | null = null;
  const tag62 = rootTags.get('62');
  if (tag62) {
    const sub62 = parseEmvTlv(tag62);
    if (sub62) {
      const refId = sub62.tags.get('01') ?? sub62.tags.get('05');
      if (refId) tr = sanitizeDisplayText(refId).text || null;
      const purpose = sub62.tags.get('08');
      if (purpose) {
        const cleanNote = sanitizeDisplayText(purpose);
        note = cleanNote.text || null;
        if (cleanNote.hadHiddenChars) {
          warnings.push({
            code: 'bidi_or_invisible',
            severity: 'warn',
            message: 'Hidden Unicode/control characters were stripped from the payment note.',
          });
        }
      }
    }
  }

  const mcRaw = rootTags.get('52')?.trim() || null;
  const mc = mcRaw ? sanitizeDisplayText(mcRaw).text || null : null;
  const isMerchant = Boolean(mc && mc !== '0000');

  const currencyCode = sanitizeDisplayText(rootTags.get('53') ?? '356').text || '356';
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
    amount = validateAmount(rawAmount, currency, warnings).display;
  }

  if (isMerchant) {
    warnings.push({
      code: 'unsigned_merchant',
      severity: 'warn',
      message:
        'BharatQR merchant standee has no web intent signature. If a UPI app blocks launch, use Copy ID or Share QR.',
    });
  }

  // Keep literal '@' in pa= for maximum compatibility with older UPI intent handlers
  const queryParts: string[] = [`pa=${vpa}`];
  if (payeeName) queryParts.push(`pn=${encodeURIComponent(payeeName)}`);
  if (mc) queryParts.push(`mc=${encodeURIComponent(mc)}`);
  if (tr) queryParts.push(`tr=${encodeURIComponent(tr)}`);
  if (note) queryParts.push(`tn=${encodeURIComponent(note)}`);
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
    note,
    merchantCode: mc,
    isMerchant,
    isSigned: false,
    canEditAmount: amount === null && currency === 'INR',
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
  const hashIdx = afterScheme.indexOf('#');
  const withoutHash = hashIdx === -1 ? afterScheme : afterScheme.slice(0, hashIdx);
  const qIdx = withoutHash.indexOf('?');
  const hostPath = (qIdx === -1 ? withoutHash : withoutHash.slice(0, qIdx))
    .replace(/\/+$/, '')
    .toLowerCase();
  const query = qIdx === -1 ? '' : withoutHash.slice(qIdx + 1);
  // Safe URI without fragment and control chars for downstream handoff
  const sanitizedRawUri = `${schemeMatch[0]}${withoutHash}`.replace(/[\r\n\u0000-\u001F\u007F]/g, '');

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

  const { pairs, duplicates, hiddenKeyAttack, semicolonSmuggle } = parseRawQuery(query);
  if (duplicates.length > 0 || hiddenKeyAttack || semicolonSmuggle) {
    const detail = hiddenKeyAttack
      ? 'hidden/control characters inside parameter name'
      : semicolonSmuggle
        ? 'smuggled parameter syntax inside value'
        : `duplicate parameter(s) [${duplicates.join(', ')}]`;
    return {
      status: 'blocked',
      kind: 'hpp_attack',
      rawPreview: preview,
      reasons: [
        {
          code: 'hpp_duplicate',
          severity: 'block',
          message: `Tampered QR detected: ${detail}. Blocked to prevent payee/amount spoofing.`,
        },
      ],
    };
  }

  const map = new Map<string, string>();
  for (const [k, v] of pairs) {
    map.set(k, v);
  }

  if (hostPath === 'mandate') {
    const warnings: ThreatFlag[] = [
      {
        code: 'mandate_autopay',
        severity: 'warn',
        message:
          'This QR sets up a RECURRING AUTOPAY MANDATE — NOT a one-time payment. Do NOT approve unless you intentionally started a subscription.',
      },
    ];

    const rawPa = (map.get('pa') ?? '').trim();
    if (rawPa && (NON_ASCII_RE.test(rawPa) || !ASCII_VPA_RE.test(rawPa))) {
      return {
        status: 'blocked',
        kind: 'invalid',
        rawPreview: preview,
        reasons: [
          {
            code: 'non_ascii_vpa',
            severity: 'block',
            message: 'Blocked mandate QR containing a malformed or spoofed UPI ID.',
          },
        ],
      };
    }

    const rawPn = map.get('pn');
    let cleanPn: string | null = null;
    if (rawPn !== undefined) {
      const cleaned = sanitizeDisplayText(rawPn);
      cleanPn = cleaned.text || null;
      if (cleaned.hadHiddenChars || (cleanPn && hasMixedLatinAndConfusableScript(cleanPn))) {
        warnings.push({
          code: 'bidi_or_invisible',
          severity: 'warn',
          message: 'Hidden Unicode or mixed-script characters were stripped from mandate payee name.',
        });
      }
    }

    const rawCu = (map.get('cu') ?? 'INR').trim().toUpperCase();
    const currency = sanitizeDisplayText(rawCu || 'INR').text || 'INR';
    if (currency !== 'INR') {
      warnings.push({
        code: 'foreign_currency',
        severity: 'warn',
        message: `Unexpected mandate currency "${currency}" (expected INR).`,
      });
    }

    const rawAmt = map.get('am')?.trim() || null;
    const amount = rawAmt ? validateAmount(rawAmt, currency, warnings).display : null;
    const rawFreq = map.get('recur')?.trim() || map.get('recurtype')?.trim() || null;
    const frequency = rawFreq ? sanitizeDisplayText(rawFreq).text || null : null;

    return {
      status: 'warn_mandate',
      kind: 'upi_mandate',
      rawUri: sanitizedRawUri,
      vpa: rawPa || null,
      payeeName: cleanPn,
      amount,
      frequency,
      warnings,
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
    } else if (payeeName && hasMixedLatinAndConfusableScript(payeeName)) {
      warnings.push({
        code: 'bidi_or_invisible',
        severity: 'warn',
        message: 'Payee name mixes Latin and Cyrillic/Greek lookalike letters. Verify carefully.',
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
    amount = validateAmount(rawAmount, currency, warnings).display;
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
    rawUri: sanitizedRawUri,
    vpa: rawVpa,
    pspHandle,
    payeeName,
    amount,
    currency,
    note,
    merchantCode,
    isMerchant,
    isSigned,
    canEditAmount: !isSigned && amount === null && currency === 'INR',
    warnings,
    params: pairs,
  };
}
