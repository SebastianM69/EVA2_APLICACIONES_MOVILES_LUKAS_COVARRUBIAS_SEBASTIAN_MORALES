import { getRandomBytesAsync } from 'expo-crypto';
import { File } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';

export const LEGACY_DATABASE_NAME = 'eva2-todo.db';
export const DATABASE_NAME = 'eva2-todo-secure.db';

const CLAVE_SECURE_STORE = 'eva2-todo-sqlcipher-key';
const VERSION_ESQUEMA = 4;
const PATRON_CLAVE = /^[0-9a-f]{64}$/i;
const TABLAS_APLICACION = ['usuarios', 'tareas', 'sesion'] as const;

let preparacionEnCurso: Promise<void> | null = null;

type UsuarioLegacy = {
  id: number;
  nombre: string;
  correo: string;
  clave_hash: string;
  salt: string;
  creado_en: string;
};

type TareaLegacy = {
  id: number;
  usuario_id: number;
  titulo: string;
  descripcion: string;
  completada: number;
  latitud: number | null;
  longitud: number | null;
  foto_uri: string | null;
  creada_en: string;
};

type SesionLegacy = {
  id: number;
  usuario_id: number;
};

type TareaConSync = TareaLegacy & {
  sync_id: string;
  source: string | null;
  external_id: string | null;
  actualizada_en: string;
  eliminada_en: string | null;
  sync_state: 'pending' | 'synced' | 'error';
};

type OutboxRow = {
  sync_id: string;
  operation: 'upsert' | 'delete';
  queued_at: string;
  attempts: number;
  last_error: string | null;
};

function archivoBase(nombre: string): File {
  if (typeof SQLite.defaultDatabaseDirectory !== 'string') {
    throw new Error('El directorio local de SQLite no está disponible.');
  }
  return new File(SQLite.defaultDatabaseDirectory, nombre);
}

function convertirAHexadecimal(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

async function generarSyncId(): Promise<string> {
  const syncId = convertirAHexadecimal(await getRandomBytesAsync(16));
  if (!/^[0-9a-f]{32}$/i.test(syncId)) {
    throw new Error('No se pudo generar un identificador de sincronización.');
  }
  return syncId;
}

async function obtenerOCrearClave(baseCifradaExiste: boolean): Promise<string> {
  const claveGuardada = await SecureStore.getItemAsync(CLAVE_SECURE_STORE);
  if (claveGuardada !== null) {
    if (!PATRON_CLAVE.test(claveGuardada)) {
      throw new Error('La clave local de la base cifrada no es válida.');
    }
    return claveGuardada;
  }

  if (baseCifradaExiste) {
    throw new Error('No se encontró la clave de la base cifrada existente.');
  }

  const clave = convertirAHexadecimal(await getRandomBytesAsync(32));
  if (!PATRON_CLAVE.test(clave)) {
    throw new Error('No se pudo generar una clave local válida.');
  }
  await SecureStore.setItemAsync(CLAVE_SECURE_STORE, clave);
  return clave;
}

async function aplicarClave(db: SQLiteDatabase, clave: string): Promise<void> {
  // La clave hexadecimal validada evita interpolar contenido arbitrario en PRAGMA.
  await db.execAsync(`PRAGMA key = "x'${clave}'";`);
  const cifrado = await db.getFirstAsync<{ cipher_version: string }>(
    'PRAGMA cipher_version',
  );
  if (!cifrado?.cipher_version) {
    throw new Error('Este binario no tiene SQLCipher habilitado.');
  }

  // La primera lectura del esquema valida que la clave abra la base existente.
  await db.getFirstAsync<{ cantidad: number }>(
    'SELECT COUNT(*) AS cantidad FROM sqlite_master',
  );
  await db.execAsync('PRAGMA foreign_keys = ON;');
}

export async function abrirBaseCifrada(db: SQLiteDatabase): Promise<void> {
  const clave = await obtenerOCrearClave(archivoBase(DATABASE_NAME).exists);
  await aplicarClave(db, clave);
}

export function prepararBaseDeDatos(): Promise<void> {
  if (!preparacionEnCurso) {
    preparacionEnCurso = prepararBaseDeDatosInterna().finally(() => {
      preparacionEnCurso = null;
    });
  }
  return preparacionEnCurso;
}

async function prepararBaseDeDatosInterna(): Promise<void> {
  const baseCifradaExiste = archivoBase(DATABASE_NAME).exists;
  const clave = await obtenerOCrearClave(baseCifradaExiste);
  const db = await SQLite.openDatabaseAsync(DATABASE_NAME);

  try {
    await aplicarClave(db, clave);
    await migrarBaseDeDatos(db);
  } finally {
    await db.closeAsync();
  }
}

export async function migrarBaseDeDatos(db: SQLiteDatabase): Promise<void> {
  const version = await db.getFirstAsync<{ user_version: number }>(
    'PRAGMA user_version',
  );
  const versionActual = version?.user_version ?? 0;
  if (versionActual > VERSION_ESQUEMA) {
    throw new Error(
      'La base local requiere una versión más reciente de la app.',
    );
  }

  const archivoLegacy = archivoBase(LEGACY_DATABASE_NAME);
  if (versionActual > 0) {
    if (versionActual === 1) {
      await migrarEsquemaV1AV2(db);
    }
    if (versionActual <= 2) {
      await migrarEsquemaV2AV3(db);
    }
    if (versionActual <= 3) {
      await migrarEsquemaV3AV4(db);
    }
    await verificarEsquema(db);
    if (archivoLegacy.exists) {
      await SQLite.deleteDatabaseAsync(LEGACY_DATABASE_NAME);
    }
    return;
  }

  const tablasExistentes = new Set(
    (
      await db.getAllAsync<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
    ).map(({ name }) => name),
  );
  if (
    TABLAS_APLICACION.some((tabla) => tablasExistentes.has(tabla)) ||
    tablasExistentes.has('sync_outbox')
  ) {
    throw new Error(
      'La base cifrada tiene un esquema incompleto; no se reemplazó.',
    );
  }

  await db.execAsync('PRAGMA foreign_keys = ON;');
  if (!archivoLegacy.exists) {
    await db.withExclusiveTransactionAsync(async (tx) => {
      await crearEsquema(tx);
      await tx.execAsync(`PRAGMA user_version = ${VERSION_ESQUEMA};`);
    });
    return;
  }

  const legacyDb = await SQLite.openDatabaseAsync(LEGACY_DATABASE_NAME);
  try {
    const { usuarios, tareas, sesiones } = await leerBaseLegacy(legacyDb);
    const syncIds = await Promise.all(tareas.map(() => generarSyncId()));
    await db.withExclusiveTransactionAsync(async (tx) => {
      await crearEsquema(tx);
      for (const usuario of usuarios) {
        await tx.runAsync(
          'INSERT INTO usuarios (id, nombre, correo, clave_hash, salt, creado_en) VALUES (?, ?, ?, ?, ?, ?)',
          usuario.id,
          usuario.nombre,
          usuario.correo,
          usuario.clave_hash,
          usuario.salt,
          usuario.creado_en,
        );
      }
      for (const [indice, tarea] of tareas.entries()) {
        const syncId = syncIds[indice];
        await tx.runAsync(
          'INSERT INTO tareas (id, usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri, creada_en, sync_id, source, external_id, actualizada_en, eliminada_en, sync_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, ?)',
          tarea.id,
          tarea.usuario_id,
          tarea.titulo,
          tarea.descripcion,
          tarea.completada,
          tarea.latitud,
          tarea.longitud,
          tarea.foto_uri,
          tarea.creada_en,
          syncId,
          tarea.creada_en,
          'pending',
        );
        await tx.runAsync(
          'INSERT INTO sync_outbox (sync_id, operation, queued_at, attempts, last_error) VALUES (?, ?, ?, 0, NULL)',
          syncId,
          'upsert',
          tarea.creada_en,
        );
      }
      for (const sesion of sesiones) {
        await tx.runAsync(
          'INSERT INTO sesion (id, usuario_id) VALUES (?, ?)',
          sesion.id,
          sesion.usuario_id,
        );
      }

      const usuariosCopiados = await tx.getAllAsync<UsuarioLegacy>(
        'SELECT id, nombre, correo, clave_hash, salt, creado_en FROM usuarios ORDER BY id',
      );
      const tareasCopiadas = await tx.getAllAsync<TareaLegacy>(
        'SELECT id, usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri, creada_en FROM tareas ORDER BY id',
      );
      const tareasConSync = await tx.getAllAsync<TareaConSync>(
        'SELECT id, usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri, creada_en, sync_id, source, external_id, actualizada_en, eliminada_en, sync_state FROM tareas ORDER BY id',
      );
      const outboxCopiada = await tx.getAllAsync<OutboxRow>(
        'SELECT sync_id, operation, queued_at, attempts, last_error FROM sync_outbox ORDER BY sync_id',
      );
      const sesionesCopiadas = await tx.getAllAsync<SesionLegacy>(
        'SELECT id, usuario_id FROM sesion ORDER BY id',
      );
      const tareasEsperadas = tareas.map((tarea, indice) => ({
        ...tarea,
        sync_id: syncIds[indice],
        source: null,
        external_id: null,
        actualizada_en: tarea.creada_en,
        eliminada_en: null,
        sync_state: 'pending' as const,
      }));
      const outboxEsperada: OutboxRow[] = tareas
        .map((tarea, indice) => ({
          sync_id: syncIds[indice],
          operation: 'upsert' as const,
          queued_at: tarea.creada_en,
          attempts: 0,
          last_error: null,
        }))
        .sort((a, b) => a.sync_id.localeCompare(b.sync_id));
      if (
        !filasIguales(usuarios, usuariosCopiados) ||
        !filasIguales(tareas, tareasCopiadas) ||
        !filasIguales(tareasEsperadas, tareasConSync) ||
        !filasIguales(outboxEsperada, outboxCopiada) ||
        !filasIguales(sesiones, sesionesCopiadas)
      ) {
        throw new Error('La verificación de la copia local no coincide.');
      }

      const erroresClaveForanea = await tx.getAllAsync<{ table: string }>(
        'PRAGMA foreign_key_check',
      );
      if (erroresClaveForanea.length > 0) {
        throw new Error('La copia local contiene referencias inválidas.');
      }

      await tx.execAsync(`PRAGMA user_version = ${VERSION_ESQUEMA};`);
    });
  } finally {
    await legacyDb.closeAsync();
  }

  // Solo se borra el original después del commit, la verificación y el cierre legacy.
  await SQLite.deleteDatabaseAsync(LEGACY_DATABASE_NAME);
}

async function leerBaseLegacy(db: SQLiteDatabase): Promise<{
  usuarios: UsuarioLegacy[];
  tareas: TareaLegacy[];
  sesiones: SesionLegacy[];
}> {
  const tablas = new Set(
    (
      await db.getAllAsync<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      )
    ).map(({ name }) => name),
  );
  for (const tabla of TABLAS_APLICACION) {
    if (!tablas.has(tabla)) {
      throw new Error(`La base anterior no contiene la tabla ${tabla}.`);
    }
  }

  const columnasTareas = new Set(
    (await db.getAllAsync<{ name: string }>('PRAGMA table_info(tareas)')).map(
      ({ name }) => name,
    ),
  );
  const columna = (nombre: 'latitud' | 'longitud' | 'foto_uri') =>
    columnasTareas.has(nombre) ? nombre : `NULL AS ${nombre}`;

  const [usuarios, tareas, sesiones] = await Promise.all([
    db.getAllAsync<UsuarioLegacy>(
      'SELECT id, nombre, correo, clave_hash, salt, creado_en FROM usuarios ORDER BY id',
    ),
    db.getAllAsync<TareaLegacy>(
      `SELECT id, usuario_id, titulo, descripcion, completada, ${columna('latitud')}, ${columna('longitud')}, ${columna('foto_uri')}, creada_en FROM tareas ORDER BY id`,
    ),
    db.getAllAsync<SesionLegacy>(
      'SELECT id, usuario_id FROM sesion ORDER BY id',
    ),
  ]);
  return { usuarios, tareas, sesiones };
}

async function crearEsquema(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE usuarios (
      id INTEGER PRIMARY KEY,
      nombre TEXT NOT NULL,
      correo TEXT NOT NULL UNIQUE,
      clave_hash TEXT,
      salt TEXT,
      firebase_uid TEXT UNIQUE,
      email_verified INTEGER NOT NULL DEFAULT 0,
      creado_en TEXT NOT NULL
    );

    CREATE TABLE sesion (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id)
    );

    CREATE TABLE tareas (
      id INTEGER PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
      titulo TEXT NOT NULL,
      descripcion TEXT NOT NULL,
      completada INTEGER NOT NULL DEFAULT 0,
      latitud REAL,
      longitud REAL,
      foto_uri TEXT,
      creada_en TEXT NOT NULL,
      sync_id TEXT NOT NULL UNIQUE,
      source TEXT,
      external_id TEXT,
      actualizada_en TEXT NOT NULL,
      eliminada_en TEXT,
      sync_state TEXT NOT NULL DEFAULT 'pending' CHECK (sync_state IN ('pending', 'synced', 'error'))
    );

    CREATE TABLE sync_outbox (
      sync_id TEXT PRIMARY KEY REFERENCES tareas(sync_id) ON DELETE CASCADE,
      operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
      queued_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT
    );
    CREATE UNIQUE INDEX uq_tareas_external_identity
      ON tareas (usuario_id, source, external_id)
      WHERE source IS NOT NULL AND external_id IS NOT NULL;
  `);
}

async function migrarEsquemaV1AV2(db: SQLiteDatabase): Promise<void> {
  await db.withExclusiveTransactionAsync(async (tx) => {
    const usuarios = await tx.getAllAsync<UsuarioLegacy>(
      'SELECT id, nombre, correo, clave_hash, salt, creado_en FROM usuarios ORDER BY id',
    );
    const tareas = await tx.getAllAsync<TareaLegacy>(
      'SELECT id, usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri, creada_en FROM tareas ORDER BY id',
    );
    const sesiones = await tx.getAllAsync<SesionLegacy>(
      'SELECT id, usuario_id FROM sesion ORDER BY id',
    );

    await tx.execAsync(`
      CREATE TABLE usuarios_v2 (
        id INTEGER PRIMARY KEY,
        nombre TEXT NOT NULL,
        correo TEXT NOT NULL UNIQUE,
        clave_hash TEXT,
        salt TEXT,
        firebase_uid TEXT UNIQUE,
        email_verified INTEGER NOT NULL DEFAULT 0,
        creado_en TEXT NOT NULL
      );
      CREATE TABLE tareas_v2 (
        id INTEGER PRIMARY KEY,
        usuario_id INTEGER NOT NULL REFERENCES usuarios_v2(id),
        titulo TEXT NOT NULL,
        descripcion TEXT NOT NULL,
        completada INTEGER NOT NULL DEFAULT 0,
        latitud REAL,
        longitud REAL,
        foto_uri TEXT,
        creada_en TEXT NOT NULL
      );
      CREATE TABLE sesion_v2 (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        usuario_id INTEGER NOT NULL REFERENCES usuarios_v2(id)
      );
      INSERT INTO usuarios_v2 (id, nombre, correo, clave_hash, salt, firebase_uid, email_verified, creado_en)
        SELECT id, nombre, correo, clave_hash, salt, NULL, 0, creado_en FROM usuarios;
      INSERT INTO tareas_v2 (id, usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri, creada_en)
        SELECT id, usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri, creada_en FROM tareas;
      INSERT INTO sesion_v2 (id, usuario_id)
        SELECT id, usuario_id FROM sesion;
    `);

    const usuariosV2 = await tx.getAllAsync<
      UsuarioLegacy & { firebase_uid: string | null; email_verified: number }
    >(
      'SELECT id, nombre, correo, clave_hash, salt, firebase_uid, email_verified, creado_en FROM usuarios_v2 ORDER BY id',
    );
    const tareasV2 = await tx.getAllAsync<TareaLegacy>(
      'SELECT id, usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri, creada_en FROM tareas_v2 ORDER BY id',
    );
    const sesionesV2 = await tx.getAllAsync<SesionLegacy>(
      'SELECT id, usuario_id FROM sesion_v2 ORDER BY id',
    );
    const usuariosEsperados = usuarios.map((usuario) => ({
      id: usuario.id,
      nombre: usuario.nombre,
      correo: usuario.correo,
      clave_hash: usuario.clave_hash,
      salt: usuario.salt,
      firebase_uid: null,
      email_verified: 0,
      creado_en: usuario.creado_en,
    }));
    if (
      !filasIguales(usuariosEsperados, usuariosV2) ||
      !filasIguales(tareas, tareasV2) ||
      !filasIguales(sesiones, sesionesV2)
    ) {
      throw new Error('La migración de perfil no conservó todos los datos.');
    }

    await tx.execAsync(`
      DROP TABLE tareas;
      DROP TABLE sesion;
      DROP TABLE usuarios;
      ALTER TABLE usuarios_v2 RENAME TO usuarios;
      ALTER TABLE tareas_v2 RENAME TO tareas;
      ALTER TABLE sesion_v2 RENAME TO sesion;
      PRAGMA user_version = 2;
    `);
    const erroresClaveForanea = await tx.getAllAsync<{ table: string }>(
      'PRAGMA foreign_key_check',
    );
    if (erroresClaveForanea.length > 0) {
      throw new Error('La migración de perfil contiene referencias inválidas.');
    }
  });
}
async function migrarEsquemaV2AV3(db: SQLiteDatabase): Promise<void> {
  const tareas = await db.getAllAsync<TareaLegacy>(
    'SELECT id, usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri, creada_en FROM tareas ORDER BY id',
  );
  const syncIds = await Promise.all(tareas.map(() => generarSyncId()));

  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.execAsync(`
      CREATE TABLE tareas_v3 (
        id INTEGER PRIMARY KEY,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
        titulo TEXT NOT NULL,
        descripcion TEXT NOT NULL,
        completada INTEGER NOT NULL DEFAULT 0,
        latitud REAL,
        longitud REAL,
        foto_uri TEXT,
        creada_en TEXT NOT NULL,
        sync_id TEXT NOT NULL UNIQUE,
        source TEXT,
        external_id TEXT,
        actualizada_en TEXT NOT NULL,
        eliminada_en TEXT,
        sync_state TEXT NOT NULL DEFAULT 'pending' CHECK (sync_state IN ('pending', 'synced', 'error'))
      );
    `);
    for (const [indice, tarea] of tareas.entries()) {
      await tx.runAsync(
        'INSERT INTO tareas_v3 (id, usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri, creada_en, sync_id, source, external_id, actualizada_en, eliminada_en, sync_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, ?)',
        tarea.id,
        tarea.usuario_id,
        tarea.titulo,
        tarea.descripcion,
        tarea.completada,
        tarea.latitud,
        tarea.longitud,
        tarea.foto_uri,
        tarea.creada_en,
        syncIds[indice],
        tarea.creada_en,
        'pending',
      );
    }

    const tareasV3 = await tx.getAllAsync<TareaConSync>(
      'SELECT id, usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri, creada_en, sync_id, source, external_id, actualizada_en, eliminada_en, sync_state FROM tareas_v3 ORDER BY id',
    );
    const tareasEsperadas = tareas.map((tarea, indice) => ({
      ...tarea,
      sync_id: syncIds[indice],
      source: null,
      external_id: null,
      actualizada_en: tarea.creada_en,
      eliminada_en: null,
      sync_state: 'pending' as const,
    }));
    if (!filasIguales(tareasEsperadas, tareasV3)) {
      throw new Error('La migración de tareas no conservó todos los datos.');
    }

    await tx.execAsync(`
      DROP TABLE tareas;
      ALTER TABLE tareas_v3 RENAME TO tareas;
      CREATE TABLE sync_outbox (
        sync_id TEXT PRIMARY KEY REFERENCES tareas(sync_id) ON DELETE CASCADE,
        operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
        queued_at TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );
    `);
    for (const [indice, tarea] of tareas.entries()) {
      await tx.runAsync(
        'INSERT INTO sync_outbox (sync_id, operation, queued_at, attempts, last_error) VALUES (?, ?, ?, 0, NULL)',
        syncIds[indice],
        'upsert',
        tarea.creada_en,
      );
    }

    const outbox = await tx.getAllAsync<OutboxRow>(
      'SELECT sync_id, operation, queued_at, attempts, last_error FROM sync_outbox ORDER BY sync_id',
    );
    const outboxEsperada: OutboxRow[] = tareas
      .map((tarea, indice) => ({
        sync_id: syncIds[indice],
        operation: 'upsert' as const,
        queued_at: tarea.creada_en,
        attempts: 0,
        last_error: null,
      }))
      .sort((a, b) => a.sync_id.localeCompare(b.sync_id));
    if (!filasIguales(outboxEsperada, outbox)) {
      throw new Error('La migración de outbox no conservó las operaciones.');
    }

    const erroresClaveForanea = await tx.getAllAsync<{ table: string }>(
      'PRAGMA foreign_key_check',
    );
    if (erroresClaveForanea.length > 0) {
      throw new Error('La migración de tareas contiene referencias inválidas.');
    }
    await tx.execAsync('PRAGMA user_version = 3;');
  });
}
async function migrarEsquemaV3AV4(db: SQLiteDatabase): Promise<void> {
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.execAsync(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_tareas_external_identity
        ON tareas (usuario_id, source, external_id)
        WHERE source IS NOT NULL AND external_id IS NOT NULL;
      PRAGMA user_version = 4;
    `);
    const erroresClaveForanea = await tx.getAllAsync<{ table: string }>(
      'PRAGMA foreign_key_check',
    );
    if (erroresClaveForanea.length > 0) {
      throw new Error('La migración del índice de importación falló.');
    }
  });
}
async function verificarEsquema(db: SQLiteDatabase): Promise<void> {
  const columnasRequeridas: Record<
    (typeof TABLAS_APLICACION)[number],
    string[]
  > = {
    usuarios: [
      'id',
      'nombre',
      'correo',
      'clave_hash',
      'salt',
      'firebase_uid',
      'email_verified',
      'creado_en',
    ],
    tareas: [
      'id',
      'usuario_id',
      'titulo',
      'descripcion',
      'completada',
      'latitud',
      'longitud',
      'foto_uri',
      'creada_en',
      'sync_id',
      'source',
      'external_id',
      'actualizada_en',
      'eliminada_en',
      'sync_state',
    ],
    sesion: ['id', 'usuario_id'],
  };
  for (const tabla of TABLAS_APLICACION) {
    const detalleColumnas = await db.getAllAsync<{
      name: string;
      notnull: number;
    }>(`PRAGMA table_info(${tabla})`);
    const columnas = new Set(detalleColumnas.map(({ name }) => name));
    if (!columnasRequeridas[tabla].every((nombre) => columnas.has(nombre))) {
      throw new Error(`La tabla local ${tabla} no tiene el esquema esperado.`);
    }
    if (
      tabla === 'usuarios' &&
      detalleColumnas.some(
        ({ name, notnull }) =>
          (name === 'clave_hash' || name === 'salt') && notnull !== 0,
      )
    ) {
      throw new Error('Los campos legacy de credenciales deben admitir NULL.');
    }
    if (
      tabla === 'tareas' &&
      detalleColumnas.find(({ name }) => name === 'sync_id')?.notnull !== 1
    ) {
      throw new Error(
        'El identificador de sincronización debe ser obligatorio.',
      );
    }
  }

  const columnasOutbox = new Set(
    (
      await db.getAllAsync<{ name: string }>('PRAGMA table_info(sync_outbox)')
    ).map(({ name }) => name),
  );
  const requeridasOutbox = [
    'sync_id',
    'operation',
    'queued_at',
    'attempts',
    'last_error',
  ];
  if (!requeridasOutbox.every((nombre) => columnasOutbox.has(nombre))) {
    throw new Error('La outbox local no tiene el esquema esperado.');
  }

  const indicesTareas = await db.getAllAsync<{
    name: string;
    unique: number;
    partial: number;
  }>('PRAGMA index_list(tareas)');
  const indiceExterno = indicesTareas.find(
    ({ name }) => name === 'uq_tareas_external_identity',
  );
  if (
    !indiceExterno ||
    indiceExterno.unique !== 1 ||
    indiceExterno.partial !== 1
  ) {
    throw new Error('La importación externa requiere un índice único parcial.');
  }
  const columnasIndice = await db.getAllAsync<{ name: string }>(
    'PRAGMA index_info(uq_tareas_external_identity)',
  );
  if (
    !filasIguales(
      columnasIndice.map(({ name }) => name),
      ['usuario_id', 'source', 'external_id'],
    )
  ) {
    throw new Error(
      'El índice de identidad externa no coincide con el esquema.',
    );
  }
}

function filasIguales<T>(origen: T[], copia: T[]): boolean {
  return JSON.stringify(origen) === JSON.stringify(copia);
}
