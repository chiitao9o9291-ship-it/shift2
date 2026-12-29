import type { AppState } from '../types/domain';
import { parseAndMigrateRawState, type LoadResult } from './storage';

const BACKUP_APP_ID = 'shift2-helper-route-planner';
const PBKDF2_ITERATIONS = 200_000;

interface EncryptedBackupEnvelope {
  app: string;
  formatVersion: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-GCM-256';
  salt: string;
  iv: string;
  ciphertext: string;
  createdAt: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]);
    }
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('お使いのブラウザは暗号化バックアップ機能に対応していません。');
  }
  return subtle;
}

async function deriveAesKey(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usage: KeyUsage[]
): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    usage
  );
}

/**
 * Encrypts the entire AppState (including bases, multi-slot shifts, compatibility, and daily plans)
 * locally in the browser using Web Crypto API (PBKDF2-SHA256 + AES-GCM-256).
 */
export async function encryptAppState(state: AppState, password: string): Promise<string> {
  if (!password || password.length < 4) {
    throw new Error('パスワードは4文字以上で入力してください。');
  }

  const subtle = getSubtleCrypto();
  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveAesKey(password, salt, PBKDF2_ITERATIONS, ['encrypt']);
  const encoded = new TextEncoder().encode(JSON.stringify(state));
  const encryptedBuf = await subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

  const envelope: EncryptedBackupEnvelope = {
    app: BACKUP_APP_ID,
    formatVersion: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    cipher: 'AES-GCM-256',
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
    createdAt: new Date().toISOString(),
  };

  return JSON.stringify(envelope, null, 2);
}

/**
 * Decrypts a backup envelope and safely migrates v1/v2/v3 payloads to v3 AppState.
 */
export async function decryptAppState(
  encryptedText: string,
  password: string,
  todayKey?: string
): Promise<LoadResult> {
  if (!password) {
    throw new Error('復元用のパスワードを入力してください。');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(encryptedText);
  } catch {
    throw new Error('バックアップファイルの形式が正しくありません（JSONとして読み込めません）。');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('バックアップファイルの形式が正しくありません。');
  }

  const env = parsed as Partial<EncryptedBackupEnvelope>;
  if (
    env.app !== BACKUP_APP_ID ||
    env.formatVersion !== 1 ||
    env.kdf !== 'PBKDF2-SHA256' ||
    env.cipher !== 'AES-GCM-256' ||
    typeof env.salt !== 'string' ||
    typeof env.iv !== 'string' ||
    typeof env.ciphertext !== 'string' ||
    typeof env.iterations !== 'number' ||
    env.iterations < 10_000 ||
    env.iterations > 2_000_000
  ) {
    throw new Error('このファイルは本アプリの暗号化バックアップではありません。');
  }

  const subtle = getSubtleCrypto();
  let decryptedBuf: ArrayBuffer;
  try {
    const salt = base64ToBytes(env.salt);
    const iv = base64ToBytes(env.iv);
    const ciphertext = base64ToBytes(env.ciphertext);
    const key = await deriveAesKey(password, salt, Math.round(env.iterations), ['decrypt']);
    decryptedBuf = await subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  } catch {
    throw new Error('パスワードが違うか、バックアップファイルが破損しています。');
  }

  const plaintext = new TextDecoder().decode(decryptedBuf);
  const loaded = parseAndMigrateRawState(plaintext, todayKey);
  if (loaded.recoveredFromCorrupt) {
    throw new Error('バックアップ内のデータが破損しているため復元できませんでした。');
  }
  return loaded;
}
