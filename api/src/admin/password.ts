import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';

const N = 16_384;
const R = 8;
const P = 1;
const KEY_LENGTH = 64;

/**
 * scrypt is in Node's standard library, so the admin database needs no native
 * password-hashing module. The parameters are stored with the hash so a future
 * change can verify old rows.
 */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEY_LENGTH, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltHex, hashHex] = parts;
  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length === 0) return false;
  const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return (
    expected.length === actual.length && timingSafeEqual(expected, actual)
  );
}
