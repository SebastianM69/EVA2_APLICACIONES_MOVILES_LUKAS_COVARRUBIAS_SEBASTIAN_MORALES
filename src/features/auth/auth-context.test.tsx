import { act, renderHook } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import * as FirebaseAuth from 'firebase/auth';
import * as SQLite from 'expo-sqlite';
import * as FirebaseConfig from '../../firebase';
import type { FirebaseServices } from '../../firebase';

import * as AuthRepository from './auth-repository';
import type {
  Usuario,
  UsuarioConClave,
  UsuarioNuevo,
  UsuarioRepository,
} from './auth-repository';
import * as AuthService from './auth-service';
import { AuthProvider, useAuth } from './auth-context';

jest.mock('expo-sqlite', () => ({
  useSQLiteContext: jest.fn(),
}));

jest.mock('../../firebase', () => ({
  firebaseConfigurado: jest.fn(),
  obtenerFirebase: jest.fn(),
}));

jest.mock('firebase/auth', () => ({
  createUserWithEmailAndPassword: jest.fn(),
  onAuthStateChanged: jest.fn(() => jest.fn()),
  reload: jest.fn(),
  sendEmailVerification: jest.fn(),
  sendPasswordResetEmail: jest.fn(),
  signInWithEmailAndPassword: jest.fn(),
  signOut: jest.fn(),
  updateProfile: jest.fn(),
}));

jest.mock('./auth-repository', () => ({
  crearUsuarioRepository: jest.fn(),
}));

jest.mock('./auth-service', () => ({
  CLAVE_MIN_LENGTH: 8,
  MENSAJE_CREDENCIALES: 'Correo o clave incorrectos',
  MENSAJE_FIREBASE_NO_CONFIGURADO: 'Firebase no está configurado.',
  iniciarSesionUsuario: jest.fn(),
  normalizarCorreo: (correo: string) => correo.trim().toLowerCase(),
  validarRegistro: jest.fn(() => null),
}));

type RepoMemoria = UsuarioRepository & {
  filas: UsuarioConClave[];
};

function crearRepo(): RepoMemoria {
  const filas: UsuarioConClave[] = [];
  let usuarioSesionId: number | null = null;
  const usuarioPublico = (fila: UsuarioConClave): Usuario => ({
    id: fila.id,
    nombre: fila.nombre,
    correo: fila.correo,
    firebaseUid: fila.firebaseUid,
    emailVerified: fila.emailVerified,
  });

  return {
    filas,
    async buscarPorCorreo(correo) {
      return filas.find((fila) => fila.correo === correo) ?? null;
    },
    async buscarPorFirebaseUid(uid) {
      return filas.find((fila) => fila.firebaseUid === uid) ?? null;
    },
    async crear(usuario: UsuarioNuevo) {
      const fila = { id: filas.length + 1, ...usuario };
      filas.push(fila);
      return usuarioPublico(fila);
    },
    async vincularFirebaseUid(usuarioId, uid) {
      const fila = filas.find((item) => item.id === usuarioId);
      if (!fila || fila.firebaseUid !== null) return false;
      fila.firebaseUid = uid;
      fila.emailVerified = true;
      return true;
    },
    async actualizarEmailVerificado(usuarioId, verificado) {
      const fila = filas.find((item) => item.id === usuarioId);
      if (fila) fila.emailVerified = verificado;
    },
    async actualizarNombrePorFirebaseUid(uid, nombre) {
      const fila = filas.find((item) => item.firebaseUid === uid);
      if (fila) fila.nombre = nombre;
    },
    async obtenerSesion() {
      const fila = filas.find((item) => item.id === usuarioSesionId);
      return fila ? usuarioPublico(fila) : null;
    },
    async guardarSesion(usuarioId) {
      usuarioSesionId = usuarioId;
    },
    async eliminarSesion() {
      usuarioSesionId = null;
    },
  };
}

function legacy(): UsuarioConClave {
  return {
    id: 7,
    nombre: 'Ana',
    correo: 'ana@example.test',
    claveHash: 'hash-local',
    salt: 'salt-local',
    firebaseUid: null,
    emailVerified: false,
  };
}

let repo: RepoMemoria;
let auth: FirebaseAuth.Auth;

function montar() {
  return renderHook(() => useAuth(), {
    wrapper: ({ children }) => <AuthProvider>{children}</AuthProvider>,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  repo = crearRepo();
  auth = { currentUser: null } as unknown as FirebaseAuth.Auth;
  jest
    .mocked(SQLite.useSQLiteContext)
    .mockReturnValue({} as SQLite.SQLiteDatabase);
  jest.mocked(AuthRepository.crearUsuarioRepository).mockReturnValue(repo);
  jest.mocked(FirebaseConfig.firebaseConfigurado).mockReturnValue(true);
  jest.mocked(FirebaseConfig.obtenerFirebase).mockReturnValue({
    auth,
    firestore: {},
  } as unknown as FirebaseServices);
  jest.mocked(FirebaseAuth.onAuthStateChanged).mockReturnValue(jest.fn());
  jest.mocked(FirebaseAuth.reload).mockResolvedValue(undefined);
  jest.mocked(FirebaseAuth.sendEmailVerification).mockResolvedValue(undefined);
  jest.mocked(FirebaseAuth.updateProfile).mockResolvedValue(undefined);
  jest.mocked(FirebaseAuth.signOut).mockResolvedValue(undefined);
  jest.mocked(AuthService.validarRegistro).mockReturnValue(null);
  jest
    .mocked(AuthService.iniciarSesionUsuario)
    .mockImplementation(async (_repository, datos) => {
      const usuario = await repo.buscarPorCorreo(
        datos.correo.trim().toLowerCase(),
      );
      if (!usuario || datos.clave !== 'clave-local') {
        return {
          ok: false,
          error: AuthService.MENSAJE_CREDENCIALES,
        };
      }
      await repo.guardarSesion(usuario.id);
      return {
        ok: true,
        usuario: {
          id: usuario.id,
          nombre: usuario.nombre,
          correo: usuario.correo,
          firebaseUid: usuario.firebaseUid,
          emailVerified: usuario.emailVerified,
        },
      };
    });
});

describe('AuthProvider Firebase y cuenta legacy', () => {
  it('registra una cuenta remota y envía verificación de correo', async () => {
    const user = {
      uid: 'uid-nuevo',
      email: 'ana@example.test',
      emailVerified: false,
      displayName: null,
      getIdToken: jest.fn(async () => 'token'),
    } as unknown as FirebaseAuth.User;
    jest.mocked(FirebaseAuth.createUserWithEmailAndPassword).mockResolvedValue({
      user,
    } as FirebaseAuth.UserCredential);
    repo.buscarPorFirebaseUid = jest.fn(
      async (uid) =>
        repo.filas.find((fila) => fila.firebaseUid === uid) ?? null,
    );

    const { result } = await montar();
    let resultado: string | null = 'sin resultado';
    await act(async () => {
      resultado = await result.current.registrar({
        nombre: 'Ana',
        correo: ' ANA@EXAMPLE.TEST ',
        clave: 'clave1234',
      });
    });

    expect(resultado).toBeNull();
    expect(FirebaseAuth.createUserWithEmailAndPassword).toHaveBeenCalledWith(
      auth,
      'ana@example.test',
      'clave1234',
    );
    expect(FirebaseAuth.updateProfile).toHaveBeenCalledWith(user, {
      displayName: 'Ana',
    });
    expect(FirebaseAuth.sendEmailVerification).toHaveBeenCalledWith(user);
    expect(result.current.status).toBe('authenticated');
    expect(result.current.usuario).toMatchObject({
      correo: 'ana@example.test',
      firebaseUid: 'uid-nuevo',
      emailVerified: false,
    });
  });

  it('no vincula cuenta legacy con correo Firebase no verificado', async () => {
    repo.filas.push(legacy());
    const vincular = jest.spyOn(repo, 'vincularFirebaseUid');
    const user = {
      uid: 'uid-no-verificado',
      email: 'ana@example.test',
      emailVerified: false,
      getIdToken: jest.fn(async () => 'token'),
    } as unknown as FirebaseAuth.User;
    (auth as unknown as { currentUser: FirebaseAuth.User | null }).currentUser =
      user;

    const { result } = await montar();
    let resultado: string | null = null;
    await act(async () => {
      resultado = await result.current.vincularCuentaLegacy({
        correo: 'ana@example.test',
        clave: 'clave-local',
      });
    });

    expect(resultado).toContain('Verifica tu correo');
    expect(AuthService.iniciarSesionUsuario).not.toHaveBeenCalled();
    expect(vincular).not.toHaveBeenCalled();
    expect(repo.filas[0].firebaseUid).toBeNull();
  });

  it('requiere correo coincidente, clave local válida y UID sin vínculo previo', async () => {
    repo.filas.push(legacy());
    const user = {
      uid: 'uid-verificado',
      email: 'ana@example.test',
      emailVerified: true,
      getIdToken: jest.fn(async () => 'token'),
    } as unknown as FirebaseAuth.User;
    (auth as unknown as { currentUser: FirebaseAuth.User | null }).currentUser =
      user;

    const { result } = await montar();
    let resultado: string | null = null;
    await act(async () => {
      resultado = await result.current.vincularCuentaLegacy({
        correo: 'ana@example.test',
        clave: 'clave-local',
      });
    });

    expect(resultado).toBeNull();
    expect(repo.filas[0]).toMatchObject({
      firebaseUid: 'uid-verificado',
      emailVerified: true,
      claveHash: 'hash-local',
      salt: 'salt-local',
    });
    expect(result.current.status).toBe('authenticated');
  });

  it('permite continuar offline con la cuenta local tras omitir vínculo', async () => {
    repo.filas.push(legacy());
    (auth as unknown as { currentUser: FirebaseAuth.User | null }).currentUser =
      {
        uid: 'uid-pendiente',
        email: 'ana@example.test',
        emailVerified: false,
        getIdToken: jest.fn(async () => 'token'),
      } as unknown as FirebaseAuth.User;
    jest.mocked(AuthService.iniciarSesionUsuario).mockResolvedValue({
      ok: true,
      usuario: {
        id: 7,
        nombre: 'Ana',
        correo: 'ana@example.test',
        firebaseUid: null,
        emailVerified: false,
      },
    });

    const { result } = await montar();
    let resultado: string | null = 'sin resultado';
    await act(async () => {
      resultado = await result.current.iniciarSesionLegacy({
        correo: 'ana@example.test',
        clave: 'clave-local',
      });
    });

    expect(resultado).toBeNull();
    expect(FirebaseAuth.signOut).toHaveBeenCalledWith(auth);
    expect(result.current.status).toBe('legacy');
    expect(result.current.usuario?.firebaseUid).toBeNull();
  });
});
