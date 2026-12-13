import { hashClave } from './hash';
import type { Usuario, UsuarioRepository } from './auth-repository';

export const CLAVE_MIN_LENGTH = 8;
export const MENSAJE_CREDENCIALES = 'Correo o clave incorrectos';
export const MENSAJE_FIREBASE_NO_CONFIGURADO =
  'Firebase no está configurado. Completa .env.local para usar la cuenta remota.';

export type ResultadoAuth =
  { ok: true; usuario: Usuario } | { ok: false; error: string };

export type DatosRegistro = { nombre: string; correo: string; clave: string };
export type DatosLogin = { correo: string; clave: string };

const CORREO_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizarCorreo(correo: string): string {
  return correo.trim().toLowerCase();
}

export function validarRegistro(datos: DatosRegistro): string | null {
  if (datos.nombre.trim() === '') {
    return 'Ingresa tu nombre';
  }
  if (!CORREO_REGEX.test(normalizarCorreo(datos.correo))) {
    return 'Ingresa un correo válido';
  }
  if (datos.clave.length < CLAVE_MIN_LENGTH) {
    return `La clave debe tener al menos ${CLAVE_MIN_LENGTH} caracteres`;
  }
  return null;
}

export async function iniciarSesionUsuario(
  repo: UsuarioRepository,
  datos: DatosLogin,
): Promise<ResultadoAuth> {
  const encontrado = await repo.buscarPorCorreo(normalizarCorreo(datos.correo));
  if (!encontrado || !encontrado.salt || !encontrado.claveHash) {
    return { ok: false, error: MENSAJE_CREDENCIALES };
  }

  const claveHash = await hashClave(encontrado.salt, datos.clave);
  if (claveHash !== encontrado.claveHash) {
    return { ok: false, error: MENSAJE_CREDENCIALES };
  }

  await repo.guardarSesion(encontrado.id);
  return {
    ok: true,
    usuario: {
      id: encontrado.id,
      nombre: encontrado.nombre,
      correo: encontrado.correo,
      firebaseUid: encontrado.firebaseUid,
      emailVerified: encontrado.emailVerified,
    },
  };
}
