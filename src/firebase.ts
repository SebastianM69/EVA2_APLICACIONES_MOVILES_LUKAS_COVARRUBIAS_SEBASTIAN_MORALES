import AsyncStorage from '@react-native-async-storage/async-storage';
import { FirebaseError, getApp, getApps, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  getReactNativePersistence,
  initializeAuth,
  type Auth,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  getFirestore,
  type Firestore,
} from 'firebase/firestore';
import { Platform } from 'react-native';

export type FirebaseServices = { auth: Auth; firestore: Firestore };

const configuracion = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? '',
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? '',
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? '',
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID ?? '',
};

let servicios: FirebaseServices | null = null;

export function firebaseConfigurado(): boolean {
  return Object.values(configuracion).every((valor) => valor.length > 0);
}

export function obtenerFirebase(): FirebaseServices {
  if (!firebaseConfigurado()) {
    throw new Error(
      'Firebase no está configurado. Completa las variables EXPO_PUBLIC_FIREBASE_*.',
    );
  }
  if (servicios) return servicios;

  const app = getApps().length === 0 ? initializeApp(configuracion) : getApp();
  let auth: Auth;
  try {
    auth = initializeAuth(app, {
      persistence: getReactNativePersistence(AsyncStorage),
    });
  } catch (error) {
    if (
      !(error instanceof FirebaseError) ||
      error.code !== 'auth/already-initialized'
    ) {
      throw error;
    }
    auth = getAuth(app);
  }

  const firestore = getFirestore(app);
  if (process.env.EXPO_PUBLIC_USE_FIREBASE_EMULATORS === 'true') {
    const host = Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1';
    connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(firestore, host, 8080);
  }

  servicios = { auth, firestore };
  return servicios;
}
