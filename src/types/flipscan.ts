export type PlatformKind = 'android' | 'ios' | 'desktop';

export type UpiAppId =
  | 'chooser'
  | 'gpay'
  | 'phonepe'
  | 'paytm'
  | 'bhim'
  | 'cred'
  | 'amazonpay';

export interface UpiAppMeta {
  id: UpiAppId;
  label: string;
  shortLabel: string;
  accentClass: string;
  androidPackage: string | null;
  iosSchemePrefix: string | null;
  platforms: readonly PlatformKind[];
  supportsOpenHome: boolean;
  homeUrlAndroid?: string;
  homeUrlIos?: string;
}

export type ThreatFlagCode =
  | 'hpp_duplicate'
  | 'malicious_scheme'
  | 'invalid_uri'
  | 'non_upi_url'
  | 'mandate_autopay'
  | 'collect_request'
  | 'bidi_or_invisible'
  | 'non_ascii_vpa'
  | 'foreign_currency'
  | 'invalid_amount'
  | 'high_amount'
  | 'unsigned_merchant'
  | 'emv_bad_crc'
  | 'emv_incomplete'
  | 'vpa_suspicious'
  | 'excessive_length';

export interface ThreatFlag {
  code: ThreatFlagCode;
  severity: 'block' | 'warn' | 'info';
  message: string;
}

export interface ParsedUpiPay {
  status: 'safe' | 'warn';
  kind: 'upi_pay' | 'bharat_qr';
  rawUri: string;
  vpa: string;
  pspHandle: string;
  payeeName: string | null;
  amount: string | null;
  currency: string;
  note: string | null;
  merchantCode: string | null;
  isMerchant: boolean;
  isSigned: boolean;
  canEditAmount: boolean;
  warnings: ThreatFlag[];
  params: ReadonlyArray<readonly [string, string]>;
}

export interface ParsedUpiMandate {
  status: 'warn_mandate';
  kind: 'upi_mandate';
  rawUri: string;
  vpa: string | null;
  payeeName: string | null;
  amount: string | null;
  frequency: string | null;
  warnings: ThreatFlag[];
}

export interface ParsedBlocked {
  status: 'blocked';
  kind: 'invalid' | 'malicious_scheme' | 'hpp_attack' | 'non_upi_url';
  rawPreview: string;
  reasons: ThreatFlag[];
}

export type ParsedQrResult = ParsedUpiPay | ParsedUpiMandate | ParsedBlocked;

export interface QrBbox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DetectedQr {
  rawValue: string;
  bbox: QrBbox;
  pass?: ScanPass;
}

export type ScanPass = 'center' | 'full' | 'full_hi' | 'inverted' | 'mirror';

export type CameraErrorCode =
  | 'permission_denied'
  | 'not_found'
  | 'in_use'
  | 'overconstrained'
  | 'unsupported'
  | 'unknown';

export type HapticStrength = 'strong' | 'max';

export interface FlipScanPrefs {
  schemaVersion: 1;
  preferredFacing: 'user' | 'environment';
  preferredDeviceId: string | null;
  blockedDeviceIds: string[];
  mirrorPreview: boolean;
  audioCue: boolean;
  hapticCue: boolean;
  hapticStrength: HapticStrength;
  ttsReadout: boolean;
  enabledAppIds: UpiAppId[];
  cooldownSeconds: number;
}

export interface DeviceCapabilities {
  platform: PlatformKind;
  isInAppWebView: boolean;
  webViewName: string | null;
  isSecureContext: boolean;
  hasGetUserMedia: boolean;
  hasBarcodeDetector: boolean;
  canShareFiles: boolean;
  hasVibrate: boolean;
  hasSpeech: boolean;
  isStandalonePwa: boolean;
}

export interface CameraConstraintPlan {
  constraints: MediaStreamConstraints;
  selectedDeviceId: string | null;
  facingMode: 'user' | 'environment';
  usedFallbackFromBlocked: boolean;
}

export type ScannerStatus =
  | 'BOOTING'
  | 'WEBVIEW_BLOCKED'
  | 'PERMISSION_PRIMER'
  | 'REQUESTING_CAM'
  | 'SCANNING'
  | 'DECODING_IMAGE'
  | 'MULTI_QR_PICK'
  | 'LOCKED_READY'
  | 'WARNING_GATE'
  | 'REJECTED_BLOCKED'
  | 'FALLBACK_NO_CAM'
  | 'PAUSED_HIDDEN';

export interface MultiQrCandidate {
  id: string;
  rawValue: string;
  bbox: QrBbox;
  pass: ScanPass | null;
  parsed: ParsedUpiPay;
}

export interface ScannerState {
  status: ScannerStatus;
  parsed: ParsedQrResult | null;
  snapshot: Blob | null;
  bbox: QrBbox | null;
  matchedPass: ScanPass | null;
  candidates: MultiQrCandidate[];
  errorCode: CameraErrorCode | null;
  errorMessage: string | null;
  transientNotice: string | null;
  cooldownHitAt: number | null;
  returnRecovery: boolean;
  mandateAcknowledged: boolean;
  activeDeviceId: string | null;
  torchAvailable: boolean;
  torchOn: boolean;
  fillLightOn: boolean;
  playBlocked: boolean;
  lockFlashTone: 'safe' | 'warn' | 'blocked' | null;
  lastHandoffMethod: 'intent' | 'copy' | 'share_qr' | null;
  lastAppId: UpiAppId | null;
}

export type ScannerEvent =
  | { type: 'INIT_WEBVIEW' }
  | { type: 'INIT_PRIMER' }
  | { type: 'INIT_REQUEST_CAM' }
  | { type: 'REQUEST_CAM' }
  | { type: 'CAM_LIVE'; deviceId: string | null; torchAvailable: boolean; playBlocked?: boolean }
  | { type: 'CAM_PLAY_RESUMED' }
  | { type: 'CAM_ERROR'; code: CameraErrorCode; message: string }
  | { type: 'START_IMAGE_DECODE' }
  | { type: 'IMAGE_DECODE_EMPTY'; message: string }
  | { type: 'TRANSIENT_NOTICE'; message: string | null }
  | {
      type: 'QR_BATCH_DECODED';
      items: Array<{ rawValue: string; bbox: QrBbox; pass?: ScanPass; parsed: ParsedQrResult }>;
      snapshot: Blob | null;
      cooldownHitAt: number | null;
    }
  | { type: 'PICK_CANDIDATE'; candidateId: string; cooldownHitAt: number | null }
  | { type: 'ACK_MANDATE' }
  | { type: 'DISMISS_TO_SCAN' }
  | { type: 'DISMISS_COOLDOWN' }
  | { type: 'APP_LAUNCHED'; method: 'intent' | 'copy' | 'share_qr'; appId: UpiAppId | null }
  | { type: 'TAB_VISIBLE' }
  | { type: 'TAB_HIDDEN' }
  | { type: 'TOGGLE_TORCH'; on: boolean }
  | { type: 'TOGGLE_FILL_LIGHT'; on: boolean };
