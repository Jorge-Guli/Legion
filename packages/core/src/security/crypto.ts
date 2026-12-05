import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const PREFIX = 'v1';

export function encryptSecret(plaintext: string, key: Buffer): string {
  if (key.length !== KEY_LENGTH) {
    throw new Error(`Invalid encryption key length: expected ${KEY_LENGTH} bytes, got ${key.length}`);
  }
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(payload: string, key: Buffer): string {
  if (key.length !== KEY_LENGTH) {
    throw new Error(`Invalid encryption key length: expected ${KEY_LENGTH} bytes, got ${key.length}`);
  }
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== PREFIX) {
    throw new Error('Malformed encrypted secret payload');
  }
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export class SecretBox {
  private readonly key: Buffer;

  constructor(key?: Buffer) {
    this.key = key ?? randomBytes(KEY_LENGTH);
    if (this.key.length !== KEY_LENGTH) {
      throw new Error(`SecretBox requires a ${KEY_LENGTH}-byte key`);
    }
  }

  static fromDataDir(dataDir: string, inMemory = false): SecretBox {
    if (inMemory) {
      return new SecretBox(randomBytes(KEY_LENGTH));
    }

    mkdirSync(dataDir, { recursive: true });
    const keyPath = join(dataDir, '.legion.key');
    if (existsSync(keyPath)) {
      const hex = readFileSync(keyPath, 'utf8').trim();
      const buf = Buffer.from(hex, 'hex');
      if (buf.length === KEY_LENGTH) {
        return new SecretBox(buf);
      }
    }

    const fresh = randomBytes(KEY_LENGTH);
    writeFileSync(keyPath, fresh.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    return new SecretBox(fresh);
  }

  encrypt(plaintext: string): string {
    return encryptSecret(plaintext, this.key);
  }

  decrypt(payload: string): string {
    return decryptSecret(payload, this.key);
  }
}
