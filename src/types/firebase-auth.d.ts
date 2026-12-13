import type { Persistence } from 'firebase/auth';

/**
 * Firebase 13 exposes this runtime export from its React Native entry. Its
 * generic Firebase Auth type barrel currently omits the RN-only declaration.
 */
declare module 'firebase/auth' {
  interface ReactNativeAsyncStorage {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
    removeItem(key: string): Promise<void>;
  }

  export function getReactNativePersistence(
    storage: ReactNativeAsyncStorage,
  ): Persistence;
}
