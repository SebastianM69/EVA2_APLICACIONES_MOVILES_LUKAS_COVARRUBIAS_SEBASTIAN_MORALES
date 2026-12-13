import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import { FirebaseError } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type Auth,
  type User,
} from 'firebase/auth';
import { useSQLiteContext } from 'expo-sqlite';

import { firebaseConfigurado, obtenerFirebase } from '../../firebase';
import {
  crearUsuarioRepository,
  type Usuario,
  type UsuarioRepository,
} from './auth-repository';
import {
  CLAVE_MIN_LENGTH,
  MENSAJE_CREDENCIALES,
  MENSAJE_FIREBASE_NO_CONFIGURADO,
  iniciarSesionUsuario,
  normalizarCorreo,
  validarRegistro,
  type DatosLogin,
  type DatosRegistro,
} from './auth-service';

export type AuthStatus =
  'loading' | 'anonymous' | 'authenticated' | 'legacy' | 'migration_required';

type AuthState = {
  status: AuthStatus;
  usuario: Usuario | null;
  error: string | null;
};

type AuthResolution = Omit<AuthState, 'status'> & { status: AuthStatus };

type AuthAction = { type: 'estado_resuelto'; estado: AuthResolution };

function authReducer(_state: AuthState, action: AuthAction): AuthState {
  return action.estado;
}

export type AuthContextValue = AuthState & {
  registrar(datos: DatosRegistro): Promise<string | null>;
  iniciarSesion(datos: DatosLogin): Promise<string | null>;
  iniciarSesionLegacy(datos: DatosLogin): Promise<string | null>;
  vincularCuentaLegacy(datos: DatosLogin): Promise<string | null>;
  restablecerClave(correo: string): Promise<string | null>;
  reenviarVerificacion(): Promise<void>;
  verificarCorreo(): Promise<void>;
  cerrarSesion(): Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);
const firebaseProcesosPendientes = new Map<string, Promise<AuthResolution>>();

function resolverUsuarioFirebase(
  user: User,
  auth: Auth,
  repo: UsuarioRepository,
): Promise<AuthResolution> {
  const pendiente = firebaseProcesosPendientes.get(user.uid);
  if (pendiente) return pendiente;

  const proceso = resolverUsuarioFirebaseInterno(user, auth, repo).finally(
    () => {
      firebaseProcesosPendientes.delete(user.uid);
    },
  );
  firebaseProcesosPendientes.set(user.uid, proceso);
  return proceso;
}

async function resolverUsuarioFirebaseInterno(
  user: User,
  auth: Auth,
  repo: UsuarioRepository,
): Promise<AuthResolution> {
  if (!user.email) {
    await signOut(auth);
    return {
      status: 'anonymous',
      usuario: null,
      error: 'La cuenta Firebase no tiene un correo asociado.',
    };
  }

  const correo = normalizarCorreo(user.email);
  const vinculado = await repo.buscarPorFirebaseUid(user.uid);
  if (vinculado) {
    await repo.actualizarEmailVerificado(vinculado.id, user.emailVerified);
    await repo.guardarSesion(vinculado.id);
    return {
      status: 'authenticated',
      usuario: { ...vinculado, emailVerified: user.emailVerified },
      error: null,
    };
  }

  const local = await repo.buscarPorCorreo(correo);
  if (local?.firebaseUid === null) {
    await repo.guardarSesion(local.id);
    return {
      status: 'migration_required',
      usuario: { ...local, emailVerified: user.emailVerified },
      error: null,
    };
  }
  if (local) {
    await signOut(auth);
    return {
      status: 'anonymous',
      usuario: null,
      error: 'El perfil local ya está vinculado a otra cuenta Firebase.',
    };
  }

  const nuevo = await repo.crear({
    nombre: user.displayName?.trim() || correo.split('@')[0] || 'Usuario',
    correo,
    claveHash: null,
    salt: null,
    firebaseUid: user.uid,
    emailVerified: user.emailVerified,
  });
  await repo.guardarSesion(nuevo.id);
  return { status: 'authenticated', usuario: nuevo, error: null };
}

function estadoSesionLocal(usuario: Usuario | null): AuthResolution {
  return {
    status: usuario ? 'legacy' : 'anonymous',
    usuario,
    error: null,
  };
}

function traducirErrorFirebase(error: unknown): string {
  const codigo = error instanceof FirebaseError ? error.code : '';
  switch (codigo) {
    case 'auth/invalid-email':
      return 'Ingresa un correo válido';
    case 'auth/email-already-in-use':
      return 'Ya existe una cuenta con ese correo';
    case 'auth/weak-password':
      return `La clave debe tener al menos ${CLAVE_MIN_LENGTH} caracteres`;
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return MENSAJE_CREDENCIALES;
    case 'auth/network-request-failed':
      return 'No se pudo conectar con Firebase. Intenta nuevamente o usa el acceso local.';
    case 'auth/too-many-requests':
      return 'Demasiados intentos. Espera un momento y vuelve a intentar.';
    default:
      return 'No se pudo completar la operación remota. Intenta nuevamente.';
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const repo = useMemo(() => crearUsuarioRepository(db), [db]);
  const [state, dispatch] = useReducer(authReducer, {
    status: 'loading',
    usuario: null,
    error: null,
  });

  useEffect(() => {
    let activo = true;
    let desuscribirAuth: (() => void) | null = null;
    let desuscribirAppState: (() => void) | null = null;

    const publicarSesionLocal = () => {
      void repo
        .obtenerSesion()
        .then((usuario) => {
          if (activo) {
            dispatch({
              type: 'estado_resuelto',
              estado: estadoSesionLocal(usuario),
            });
          }
        })
        .catch(() => {
          if (activo) {
            dispatch({
              type: 'estado_resuelto',
              estado: {
                status: 'anonymous',
                usuario: null,
                error: 'No se pudo cargar la sesión local.',
              },
            });
          }
        });
    };

    if (!firebaseConfigurado()) {
      publicarSesionLocal();
      return () => {
        activo = false;
      };
    }

    let auth: Auth;
    try {
      auth = obtenerFirebase().auth;
    } catch {
      publicarSesionLocal();
      return () => {
        activo = false;
      };
    }

    desuscribirAuth = onAuthStateChanged(auth, (user) => {
      if (!user) {
        publicarSesionLocal();
        return;
      }
      void resolverUsuarioFirebase(user, auth, repo)
        .then((estado) => {
          if (activo) {
            dispatch({ type: 'estado_resuelto', estado });
          }
        })
        .catch(() => {
          if (activo) {
            dispatch({
              type: 'estado_resuelto',
              estado: {
                status: 'anonymous',
                usuario: null,
                error: 'No se pudo cargar el perfil local.',
              },
            });
          }
        });
    });

    const subscription = AppState.addEventListener('change', (nextState) => {
      const usuarioFirebase = auth.currentUser;
      if (nextState !== 'active' || !usuarioFirebase) return;
      void reload(usuarioFirebase)
        .then(() => usuarioFirebase.getIdToken(true))
        .then(() => resolverUsuarioFirebase(usuarioFirebase, auth, repo))
        .then((estado) => {
          if (activo) dispatch({ type: 'estado_resuelto', estado });
        })
        .catch(() => undefined);
    });
    desuscribirAppState = () => subscription.remove();

    return () => {
      activo = false;
      desuscribirAuth?.();
      desuscribirAppState?.();
    };
  }, [repo]);

  const registrar = useCallback(
    async (datos: DatosRegistro) => {
      const errorValidacion = validarRegistro(datos);
      if (errorValidacion) return errorValidacion;
      if (!firebaseConfigurado()) return MENSAJE_FIREBASE_NO_CONFIGURADO;

      try {
        const { auth } = obtenerFirebase();
        const correo = normalizarCorreo(datos.correo);
        const credential = await createUserWithEmailAndPassword(
          auth,
          correo,
          datos.clave,
        );
        await updateProfile(credential.user, {
          displayName: datos.nombre.trim(),
        });
        await sendEmailVerification(credential.user);

        const estado = await resolverUsuarioFirebase(
          credential.user,
          auth,
          repo,
        );
        if (estado.usuario) {
          await repo.actualizarNombrePorFirebaseUid(
            credential.user.uid,
            datos.nombre.trim(),
          );
          const actualizado = await repo.buscarPorFirebaseUid(
            credential.user.uid,
          );
          dispatch({
            type: 'estado_resuelto',
            estado: {
              ...estado,
              usuario: actualizado ?? {
                ...estado.usuario,
                nombre: datos.nombre.trim(),
              },
            },
          });
        }
        return null;
      } catch (error) {
        return traducirErrorFirebase(error);
      }
    },
    [repo],
  );

  const iniciarSesion = useCallback(async (datos: DatosLogin) => {
    if (!firebaseConfigurado()) return MENSAJE_FIREBASE_NO_CONFIGURADO;
    try {
      const { auth } = obtenerFirebase();
      await signInWithEmailAndPassword(
        auth,
        normalizarCorreo(datos.correo),
        datos.clave,
      );
      return null;
    } catch (error) {
      return traducirErrorFirebase(error);
    }
  }, []);

  const iniciarSesionLegacy = useCallback(
    async (datos: DatosLogin) => {
      const resultado = await iniciarSesionUsuario(repo, datos);
      if (!resultado.ok) return resultado.error;

      if (firebaseConfigurado()) {
        try {
          const { auth } = obtenerFirebase();
          if (auth.currentUser) await signOut(auth);
        } catch (error) {
          return traducirErrorFirebase(error);
        }
      }
      dispatch({
        type: 'estado_resuelto',
        estado: { status: 'legacy', usuario: resultado.usuario, error: null },
      });
      return null;
    },
    [repo],
  );

  const vincularCuentaLegacy = useCallback(
    async (datos: DatosLogin) => {
      if (!firebaseConfigurado()) return MENSAJE_FIREBASE_NO_CONFIGURADO;
      try {
        const { auth } = obtenerFirebase();
        const user = auth.currentUser;
        if (!user?.email)
          return 'Inicia sesión con Firebase antes de vincular.';
        await reload(user);
        await user.getIdToken(true);
        if (!user.emailVerified) {
          return 'Verifica tu correo Firebase antes de vincular la cuenta local.';
        }

        const correo = normalizarCorreo(user.email);
        if (normalizarCorreo(datos.correo) !== correo) {
          return 'El correo local debe coincidir con el correo Firebase verificado.';
        }
        const local = await repo.buscarPorCorreo(correo);
        if (!local || local.firebaseUid !== null) {
          return 'No hay un perfil legacy disponible para vincular.';
        }

        const resultado = await iniciarSesionUsuario(repo, datos);
        if (!resultado.ok) return resultado.error;
        const vinculado = await repo.vincularFirebaseUid(local.id, user.uid);
        if (!vinculado) {
          return 'El perfil local ya fue vinculado a otra cuenta.';
        }

        const usuarioActualizado = await repo.buscarPorFirebaseUid(user.uid);
        if (!usuarioActualizado) {
          return 'No se pudo confirmar el vínculo local.';
        }
        await repo.guardarSesion(local.id);
        dispatch({
          type: 'estado_resuelto',
          estado: {
            status: 'authenticated',
            usuario: { ...usuarioActualizado, emailVerified: true },
            error: null,
          },
        });
        return null;
      } catch (error) {
        return traducirErrorFirebase(error);
      }
    },
    [repo],
  );

  const restablecerClave = useCallback(async (correo: string) => {
    if (!firebaseConfigurado()) return MENSAJE_FIREBASE_NO_CONFIGURADO;
    const correoNormalizado = normalizarCorreo(correo);
    if (!correoNormalizado) return 'Ingresa un correo válido';
    try {
      await sendPasswordResetEmail(obtenerFirebase().auth, correoNormalizado);
      return null;
    } catch (error) {
      if (
        error instanceof FirebaseError &&
        error.code === 'auth/user-not-found'
      ) {
        return null;
      }
      return traducirErrorFirebase(error);
    }
  }, []);

  const reenviarVerificacion = useCallback(async () => {
    if (!firebaseConfigurado()) {
      throw new Error(MENSAJE_FIREBASE_NO_CONFIGURADO);
    }
    const user = obtenerFirebase().auth.currentUser;
    if (!user)
      throw new Error('Inicia sesión con Firebase para reenviar el correo.');
    await sendEmailVerification(user);
  }, []);

  const verificarCorreo = useCallback(async () => {
    if (!firebaseConfigurado()) {
      throw new Error(MENSAJE_FIREBASE_NO_CONFIGURADO);
    }
    const { auth } = obtenerFirebase();
    const user = auth.currentUser;
    if (!user)
      throw new Error('Inicia sesión con Firebase para verificar el correo.');
    await reload(user);
    await user.getIdToken(true);
    const estado = await resolverUsuarioFirebase(user, auth, repo);
    dispatch({ type: 'estado_resuelto', estado });
  }, [repo]);

  const cerrarSesion = useCallback(async () => {
    if (firebaseConfigurado()) {
      const { auth } = obtenerFirebase();
      if (auth.currentUser) await signOut(auth);
    }
    await repo.eliminarSesion();
    dispatch({
      type: 'estado_resuelto',
      estado: { status: 'anonymous', usuario: null, error: null },
    });
  }, [repo]);

  const value = useMemo(
    () => ({
      ...state,
      registrar,
      iniciarSesion,
      iniciarSesionLegacy,
      vincularCuentaLegacy,
      restablecerClave,
      reenviarVerificacion,
      verificarCorreo,
      cerrarSesion,
    }),
    [
      state,
      registrar,
      iniciarSesion,
      iniciarSesionLegacy,
      vincularCuentaLegacy,
      restablecerClave,
      reenviarVerificacion,
      verificarCorreo,
      cerrarSesion,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error('useAuth debe usarse dentro de AuthProvider');
  }
  return value;
}
