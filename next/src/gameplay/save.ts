/**
 * Versioned self-healing save engine: decode -> migrate -> repair -> report,
 * plus a CRC32-guarded Base64 save-code export/import path.
 *
 * Ported from src/sf-save-manager.js (Build 213) as dependency-free TS:
 *   - CRC32 (IEEE 802.3) and Base64 are implemented by hand, so the module runs
 *     in node, in a WebView and in a browser without TextEncoder/btoa;
 *   - validateAll repairs surgically, reports every healed field, and never
 *     fabricates a missing key (it is reported instead);
 *   - importCode verifies the checksum before a single field is repaired, so a
 *     corrupted code cannot half-write a save.
 */

import { hex32, utf8Bytes, utf8Decode } from './rng.js';
import { MIN_SUPPORTED_VERSION, SAVE_VERSION, type Encoding, type Trace } from './save-repairs.js';
import { SCHEMA, SCHEMA_KEYS, familyOfReason, migrateRecord, type RepairFamily } from './save-schema.js';

const CRC_TABLE: readonly number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
    table.push(c >>> 0);
  }
  return table;
})();

/** CRC32 (IEEE 802.3) over raw UTF-8 bytes. */
export function crc32Bytes(bytes: readonly number[]): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = (CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8)) >>> 0;
  return (crc ^ 0xffffffff) >>> 0;
}

export function crc32Text(text: string): number {
  return crc32Bytes(utf8Bytes(text));
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP: readonly number[] = (() => {
  const table = new Array<number>(128).fill(-1);
  for (let i = 0; i < B64_ALPHABET.length; i++) table[B64_ALPHABET.charCodeAt(i)] = i;
  return table;
})();

export function base64Encode(bytes: readonly number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1]! : 0;
    const b2 = has2 ? bytes[i + 2]! : 0;
    out += B64_ALPHABET[b0 >> 2]!;
    out += B64_ALPHABET[((b0 & 3) << 4) | (b1 >> 4)]!;
    out += has1 ? B64_ALPHABET[((b1 & 15) << 2) | (b2 >> 6)]! : '=';
    out += has2 ? B64_ALPHABET[b2 & 63]! : '=';
  }
  return out;
}

function base64Value(text: string, index: number): number {
  const code = text.charCodeAt(index);
  if (code === 61) return -2;
  if (code < 0 || code > 127) return -1;
  return B64_LOOKUP[code]!;
}

export function base64Decode(text: string): number[] | null {
  const clean = text.replace(/\s+/g, '');
  if (clean.length === 0 || clean.length % 4 !== 0) return null;
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const a = base64Value(clean, i);
    const b = base64Value(clean, i + 1);
    const c = base64Value(clean, i + 2);
    const d = base64Value(clean, i + 3);
    const last = i + 4 === clean.length;
    if (a < 0 || b < 0) return null;
    if (c < 0 && !(last && c === -2 && d === -2)) return null;
    if (d < 0 && d !== -2) return null;
    if (!last && (c < 0 || d < 0)) return null;
    bytes.push((a << 2) | (b >> 4));
    if (c >= 0) bytes.push(((b & 15) << 4) | (c >> 2));
    if (d >= 0) bytes.push(((c & 3) << 6) | d);
  }
  return bytes;
}

/** Deterministic JSON with recursively sorted keys: the CRC covers this form. */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (let i = 0; i < value.length; i++) items.push(canonicalStringify(value[i]));
    return '[' + items.join(',') + ']';
  }
  const object = value as Record<string, unknown>;
  const keys = Object.keys(object).sort();
  const parts: string[] = [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    parts.push(JSON.stringify(key) + ':' + canonicalStringify(object[key]));
  }
  return '{' + parts.join(',') + '}';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export interface SaveEnvelope {
  readonly v: number;
  readonly payload: Record<string, unknown>;
  readonly crc32: string;
}

/** Build a shareable Base64 save code. Same payload always gives the same code. */
export function exportCode(payload: Record<string, unknown>, version: number = SAVE_VERSION): string {
  if (!isRecord(payload)) throw new Error('exportCode: payload must be a plain object');
  const canonical = canonicalStringify(payload);
  const envelope: SaveEnvelope = {
    v: version,
    payload: JSON.parse(canonical) as Record<string, unknown>,
    crc32: hex32(crc32Text(canonical)),
  };
  return base64Encode(utf8Bytes(JSON.stringify(envelope)));
}

export interface ImportResult {
  readonly ok: boolean;
  readonly version: number;
  readonly payload: Record<string, unknown> | null;
  readonly reason: string | null;
}

export const IMPORT_ERRORS = {
  BASE64: 'E_BAD_BASE64',
  JSON: 'E_BAD_JSON',
  ENVELOPE: 'E_BAD_ENVELOPE',
  VERSION_FIELD: 'E_BAD_VERSION_FIELD',
  VERSION_NEW: 'E_VERSION_NEW',
  VERSION_OLD: 'E_VERSION_TOO_OLD',
  PAYLOAD: 'E_BAD_PAYLOAD',
  CRC_FIELD: 'E_BAD_CRC_FIELD',
  CRC: 'E_BAD_CRC',
} as const;

/** Verify the checksum BEFORE any repair runs; a tampered code is rejected whole. */
export function importCode(code: string): ImportResult {
  const bytes = base64Decode(code);
  if (!bytes) return { ok: false, version: 0, payload: null, reason: IMPORT_ERRORS.BASE64 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8Decode(bytes));
  } catch {
    return { ok: false, version: 0, payload: null, reason: IMPORT_ERRORS.JSON };
  }
  if (!isRecord(parsed)) return { ok: false, version: 0, payload: null, reason: IMPORT_ERRORS.ENVELOPE };
  const version = parsed.v;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return { ok: false, version: 0, payload: null, reason: IMPORT_ERRORS.VERSION_FIELD };
  }
  if (version > SAVE_VERSION) return { ok: false, version, payload: null, reason: IMPORT_ERRORS.VERSION_NEW };
  if (version < MIN_SUPPORTED_VERSION) return { ok: false, version, payload: null, reason: IMPORT_ERRORS.VERSION_OLD };
  const payload = parsed.payload;
  if (!isRecord(payload)) return { ok: false, version, payload: null, reason: IMPORT_ERRORS.PAYLOAD };
  const crc = parsed.crc32;
  if (typeof crc !== 'string') return { ok: false, version, payload: null, reason: IMPORT_ERRORS.CRC_FIELD };
  const expected = hex32(crc32Text(canonicalStringify(payload)));
  if (expected.toLowerCase() !== crc.toLowerCase()) {
    return { ok: false, version, payload: null, reason: IMPORT_ERRORS.CRC };
  }
  return { ok: true, version, payload, reason: null };
}

export interface ParsedValue {
  readonly ok: boolean;
  readonly value: unknown;
  readonly reason: string | null;
}

export function parseEncoded(encoding: Encoding, raw: string): ParsedValue {
  const text = raw.trim();
  if (encoding === 'json') {
    try {
      return { ok: true, value: JSON.parse(text), reason: null };
    } catch {
      return { ok: false, value: null, reason: 'json-parse-failed' };
    }
  }
  if (encoding === 'enum') return { ok: true, value: text, reason: null };
  if (encoding === 'bool') return { ok: true, value: text === 'true' ? true : text === 'false' ? false : text, reason: null };
  const numeric = Number(text);
  if (text === '' || Number.isNaN(numeric)) {
    return { ok: true, value: NaN, reason: 'number-parse-failed' };
  }
  // +/-Infinity is preserved here so the repair pass can clamp it to a legal bound.
  return { ok: true, value: numeric, reason: null };
}

export function encodeForStore(encoding: Encoding, value: unknown): string {
  if (encoding === 'json') return JSON.stringify(value);
  if (encoding === 'bool') return value === true ? 'true' : 'false';
  if (encoding === 'enum') return String(value);
  return String(value);
}

export type HealStatus = 'ok' | 'healed' | 'failed' | 'missing';

export interface HealEntry {
  readonly key: string;
  readonly status: HealStatus;
  readonly reason: string | null;
  readonly reasons: readonly string[];
  readonly families: readonly RepairFamily[];
}

export interface HealReport {
  readonly status: 'ok' | 'healed' | 'failed';
  readonly ok: readonly HealEntry[];
  readonly repaired: readonly HealEntry[];
  readonly failed: readonly HealEntry[];
  readonly missing: readonly string[];
  readonly unknown: readonly string[];
  readonly data: Record<string, unknown>;
}

/**
 * Validate + heal a raw store (key -> encoded text). Missing keys are reported,
 * never created; unparseable JSON is reported as failed instead of silently
 * replaced, so a half-written value can never be trusted.
 */
export function validateAll(
  rawStore: Readonly<Record<string, string | null | undefined>>,
  envelopeVersion: number = SAVE_VERSION,
): HealReport {
  const okEntries: HealEntry[] = [];
  const repaired: HealEntry[] = [];
  const failed: HealEntry[] = [];
  const missing: string[] = [];
  const unknown: string[] = [];
  const data: Record<string, unknown> = {};

  const presentKeys = Object.keys(rawStore);
  for (let i = 0; i < presentKeys.length; i++) {
    const key = presentKeys[i]!;
    if (!SCHEMA[key]) unknown.push(key);
  }

  for (let i = 0; i < SCHEMA_KEYS.length; i++) {
    const key = SCHEMA_KEYS[i]!;
    const schema = SCHEMA[key]!;
    const raw = rawStore[key];
    if (raw === null || typeof raw === 'undefined') {
      missing.push(key);
      continue;
    }
    const parsed = parseEncoded(schema.encoding, raw);
    if (!parsed.ok) {
      failed.push({ key, status: 'failed', reason: parsed.reason, reasons: [], families: [] });
      continue;
    }
    const trace: Trace = [];
    const outcome = migrateRecord(key, envelopeVersion, parsed.value, trace);
    if (!outcome.ok) {
      failed.push({ key, status: 'failed', reason: outcome.reason, reasons: [], families: [] });
      continue;
    }
    const families: RepairFamily[] = [];
    for (let t = 0; t < trace.length; t++) {
      const family = familyOfReason(trace[t]!);
      if (family && families.indexOf(family) < 0) families.push(family);
    }
    families.sort();
    if (trace.length > 0) {
      repaired.push({ key, status: 'healed', reason: trace[0]!, reasons: trace, families });
    } else {
      okEntries.push({ key, status: 'ok', reason: null, reasons: trace, families: [] });
    }
    data[key] = outcome.value;
  }

  const status = failed.length > 0 ? 'failed' : repaired.length > 0 ? 'healed' : 'ok';
  return { status, ok: okEntries, repaired, failed, missing, unknown, data };
}
