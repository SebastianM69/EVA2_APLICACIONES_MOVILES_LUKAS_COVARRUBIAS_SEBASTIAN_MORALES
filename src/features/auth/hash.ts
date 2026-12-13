import * as Crypto from 'expo-crypto';

export function hashClave(salt: string, clave: string): Promise<string> {
  return Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    salt + clave,
  );
}
