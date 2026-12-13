import { describe, expect, it, jest } from '@jest/globals';

import { hashClave } from './hash';

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, data: string) => {
    let hash = 0;
    for (const char of data) {
      hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
    }
    return hash.toString(16).padStart(8, '0').repeat(8);
  },
}));

describe('hashClave', () => {
  it('devuelve 64 caracteres hex, distintos de la clave, idénticos para el mismo salt', async () => {
    const salt = 'a'.repeat(32);

    const primera = await hashClave(salt, 'clave1234');
    const segunda = await hashClave(salt, 'clave1234');

    expect(primera).toMatch(/^[0-9a-f]{64}$/);
    expect(primera).not.toBe('clave1234');
    expect(segunda).toBe(primera);
  });
});
