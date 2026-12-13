import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import type {
  Usuario,
  UsuarioConClave,
  UsuarioNuevo,
  UsuarioRepository,
} from './auth-repository';
import {
  MENSAJE_CREDENCIALES,
  iniciarSesionUsuario,
  validarRegistro,
} from './auth-service';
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

type RepoEnMemoria = UsuarioRepository & {
  filas: UsuarioConClave[];
};

function crearRepoEnMemoria(seed: UsuarioConClave[] = []): RepoEnMemoria {
  const filas = [...seed];
  let sesionUsuarioId: number | null = null;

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
      const fila = filas.find((item) => item.id === sesionUsuarioId);
      return fila ? usuarioPublico(fila) : null;
    },
    async guardarSesion(usuarioId) {
      sesionUsuarioId = usuarioId;
    },
    async eliminarSesion() {
      sesionUsuarioId = null;
    },
  };
}

function usuarioLegacy(
  claveHash: string | null = 'hash-legacy',
): UsuarioConClave {
  return {
    id: 7,
    nombre: 'Ana',
    correo: 'ana@correo.cl',
    claveHash,
    salt: claveHash ? 'salt-legacy' : null,
    firebaseUid: null,
    emailVerified: false,
  };
}

describe('validarRegistro remoto', () => {
  it('valida nombre, correo y mínimo de ocho caracteres', () => {
    expect(
      validarRegistro({
        nombre: ' ',
        correo: 'ana@correo.cl',
        clave: 'clave1234',
      }),
    ).toBe('Ingresa tu nombre');
    expect(
      validarRegistro({
        nombre: 'Ana',
        correo: 'correo-inválido',
        clave: 'clave1234',
      }),
    ).toBe('Ingresa un correo válido');
    expect(
      validarRegistro({
        nombre: 'Ana',
        correo: 'ana@correo.cl',
        clave: 'corta',
      }),
    ).toBe('La clave debe tener al menos 8 caracteres');
  });
});

describe('iniciarSesionUsuario legacy sin red', () => {
  let repo: RepoEnMemoria;

  beforeEach(async () => {
    repo = crearRepoEnMemoria([
      {
        ...usuarioLegacy(),
        claveHash: await hashClave('salt-legacy', 'clave1234'),
      },
    ]);
  });

  it('CP-AUTH-03: clave incorrecta devuelve mensaje genérico y no guarda sesión', async () => {
    const resultado = await iniciarSesionUsuario(repo, {
      correo: 'ana@correo.cl',
      clave: 'claveMala',
    });

    expect(resultado).toEqual({ ok: false, error: MENSAJE_CREDENCIALES });
    expect(await repo.obtenerSesion()).toBeNull();
  });

  it('correo inexistente devuelve el mismo mensaje genérico', async () => {
    const resultado = await iniciarSesionUsuario(repo, {
      correo: 'nadie@correo.cl',
      clave: 'clave1234',
    });

    expect(resultado).toEqual({ ok: false, error: MENSAJE_CREDENCIALES });
  });

  it('no autentica un perfil Firebase que no tiene hash local', async () => {
    repo = crearRepoEnMemoria([usuarioLegacy(null)]);

    const resultado = await iniciarSesionUsuario(repo, {
      correo: 'ana@correo.cl',
      clave: 'clave1234',
    });

    expect(resultado).toEqual({ ok: false, error: MENSAJE_CREDENCIALES });
    expect(await repo.obtenerSesion()).toBeNull();
  });

  it('credenciales correctas inician sesión con el usuario legacy correcto', async () => {
    const resultado = await iniciarSesionUsuario(repo, {
      correo: ' ANA@correo.cl ',
      clave: 'clave1234',
    });

    expect(resultado).toEqual({
      ok: true,
      usuario: {
        id: 7,
        nombre: 'Ana',
        correo: 'ana@correo.cl',
        firebaseUid: null,
        emailVerified: false,
      },
    });
    expect(await repo.obtenerSesion()).toEqual(
      resultado.ok ? resultado.usuario : null,
    );
  });
});
