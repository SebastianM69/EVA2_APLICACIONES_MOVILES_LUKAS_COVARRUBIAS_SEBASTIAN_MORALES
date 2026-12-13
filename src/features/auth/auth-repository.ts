import type { SQLiteDatabase } from 'expo-sqlite';

export type Usuario = {
  id: number;
  nombre: string;
  correo: string;
  firebaseUid: string | null;
  emailVerified: boolean;
};

export type UsuarioConClave = Usuario & {
  claveHash: string | null;
  salt: string | null;
};

export type UsuarioNuevo = Omit<UsuarioConClave, 'id'>;

export type UsuarioRepository = {
  buscarPorCorreo(correo: string): Promise<UsuarioConClave | null>;
  buscarPorFirebaseUid(uid: string): Promise<UsuarioConClave | null>;
  crear(usuario: UsuarioNuevo): Promise<Usuario>;
  vincularFirebaseUid(usuarioId: number, uid: string): Promise<boolean>;
  actualizarEmailVerificado(
    usuarioId: number,
    verificado: boolean,
  ): Promise<void>;
  actualizarNombrePorFirebaseUid(uid: string, nombre: string): Promise<void>;
  obtenerSesion(): Promise<Usuario | null>;
  guardarSesion(usuarioId: number): Promise<void>;
  eliminarSesion(): Promise<void>;
};

type FilaUsuario = {
  id: number;
  nombre: string;
  correo: string;
  clave_hash: string | null;
  salt: string | null;
  firebase_uid: string | null;
  email_verified: number;
};

function mapearUsuario(fila: FilaUsuario): UsuarioConClave {
  return {
    id: fila.id,
    nombre: fila.nombre,
    correo: fila.correo,
    claveHash: fila.clave_hash,
    salt: fila.salt,
    firebaseUid: fila.firebase_uid,
    emailVerified: fila.email_verified === 1,
  };
}

const COLUMNAS_USUARIO =
  'id, nombre, correo, clave_hash, salt, firebase_uid, email_verified';
const COLUMNAS_USUARIO_SESION =
  'u.id, u.nombre, u.correo, u.clave_hash, u.salt, u.firebase_uid, u.email_verified';

export function crearUsuarioRepository(db: SQLiteDatabase): UsuarioRepository {
  return {
    async buscarPorCorreo(correo) {
      const fila = await db.getFirstAsync<FilaUsuario>(
        `SELECT ${COLUMNAS_USUARIO} FROM usuarios WHERE correo = ?`,
        correo,
      );
      return fila ? mapearUsuario(fila) : null;
    },

    async buscarPorFirebaseUid(uid) {
      const fila = await db.getFirstAsync<FilaUsuario>(
        `SELECT ${COLUMNAS_USUARIO} FROM usuarios WHERE firebase_uid = ?`,
        uid,
      );
      return fila ? mapearUsuario(fila) : null;
    },

    async crear(usuario) {
      const resultado = await db.runAsync(
        'INSERT INTO usuarios (nombre, correo, clave_hash, salt, firebase_uid, email_verified, creado_en) VALUES (?, ?, ?, ?, ?, ?, ?)',
        usuario.nombre,
        usuario.correo,
        usuario.claveHash,
        usuario.salt,
        usuario.firebaseUid,
        usuario.emailVerified ? 1 : 0,
        new Date().toISOString(),
      );
      return {
        id: resultado.lastInsertRowId,
        nombre: usuario.nombre,
        correo: usuario.correo,
        firebaseUid: usuario.firebaseUid,
        emailVerified: usuario.emailVerified,
      };
    },

    async vincularFirebaseUid(usuarioId, uid) {
      const resultado = await db.runAsync(
        'UPDATE usuarios SET firebase_uid = ?, email_verified = 1 WHERE id = ? AND firebase_uid IS NULL',
        uid,
        usuarioId,
      );
      return resultado.changes === 1;
    },

    async actualizarEmailVerificado(usuarioId, verificado) {
      await db.runAsync(
        'UPDATE usuarios SET email_verified = ? WHERE id = ?',
        verificado ? 1 : 0,
        usuarioId,
      );
    },

    async actualizarNombrePorFirebaseUid(uid, nombre) {
      await db.runAsync(
        'UPDATE usuarios SET nombre = ? WHERE firebase_uid = ?',
        nombre,
        uid,
      );
    },

    async obtenerSesion() {
      const fila = await db.getFirstAsync<FilaUsuario>(
        `SELECT ${COLUMNAS_USUARIO_SESION} FROM sesion s JOIN usuarios u ON u.id = s.usuario_id WHERE s.id = 1`,
      );
      return fila ? mapearUsuario(fila) : null;
    },

    async guardarSesion(usuarioId) {
      await db.runAsync(
        'INSERT OR REPLACE INTO sesion (id, usuario_id) VALUES (1, ?)',
        usuarioId,
      );
    },

    async eliminarSesion() {
      await db.runAsync('DELETE FROM sesion WHERE id = 1');
    },
  };
}
