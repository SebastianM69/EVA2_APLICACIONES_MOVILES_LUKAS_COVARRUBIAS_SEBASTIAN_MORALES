/// <reference types="node" />

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { getRandomBytesAsync } from 'expo-crypto';
import { File } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';

import {
  DATABASE_NAME,
  LEGACY_DATABASE_NAME,
  prepararBaseDeDatos,
} from './migrations';

jest.mock('expo-crypto', () => ({
  getRandomBytesAsync: jest.fn(),
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
}));

jest.mock('expo-file-system', () => {
  class MockFile {
    static paths = new Set<string>();

    readonly uri: string;

    constructor(...parts: string[]) {
      this.uri = parts.join('/').replace(/\/+/g, '/');
    }

    get exists(): boolean {
      return MockFile.paths.has(this.uri);
    }
  }
  return { File: MockFile };
});

jest.mock('expo-sqlite', () => ({
  defaultDatabaseDirectory: '/mock-db',
  openDatabaseAsync: jest.fn(),
  deleteDatabaseAsync: jest.fn(),
}));

class TestDatabase {
  readonly sqlite = new DatabaseSync(':memory:');
  readonly statements: string[] = [];
  closed = false;
  keyApplied = false;

  constructor(
    readonly databasePath: string,
    private readonly requiresKey: boolean,
  ) {}

  async execAsync(source: string): Promise<void> {
    this.statements.push(source);
    if (source.startsWith('PRAGMA key')) {
      this.keyApplied = true;
      return;
    }
    this.sqlite.exec(source);
  }

  async getFirstAsync<T>(
    source: string,
    ...params: SQLInputValue[]
  ): Promise<T | undefined> {
    this.statements.push(source);
    this.assertUnlocked(source);
    if (source === 'PRAGMA cipher_version') {
      return { cipher_version: 'test-sqlcipher' } as T;
    }
    return this.sqlite.prepare(source).get(...params) as T | undefined;
  }

  async getAllAsync<T>(
    source: string,
    ...params: SQLInputValue[]
  ): Promise<T[]> {
    this.statements.push(source);
    this.assertUnlocked(source);
    return this.sqlite.prepare(source).all(...params) as T[];
  }

  async runAsync(
    source: string,
    ...params: SQLInputValue[]
  ): Promise<{ lastInsertRowId: number; changes: number }> {
    this.statements.push(source);
    const result = this.sqlite.prepare(source).run(...params);
    return {
      lastInsertRowId: Number(result.lastInsertRowid),
      changes: Number(result.changes),
    };
  }

  async withExclusiveTransactionAsync(
    task: (transaction: TestDatabase) => Promise<void>,
  ): Promise<void> {
    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      await task(this);
      this.sqlite.exec('COMMIT');
    } catch (error) {
      this.sqlite.exec('ROLLBACK');
      throw error;
    }
  }

  async closeAsync(): Promise<void> {
    this.closed = true;
  }

  private assertUnlocked(source: string): void {
    if (this.requiresKey && !this.keyApplied) {
      throw new Error(`Database read before key: ${source}`);
    }
  }
}

const claves = new Map<string, string>();
const secureStore = jest.mocked(SecureStore);
const sqlite = jest.mocked(SQLite);
const crypto = jest.mocked(getRandomBytesAsync);
const mockFile = File as unknown as typeof File & { paths: Set<string> };
const rutaLegacy = new File('/mock-db', LEGACY_DATABASE_NAME).uri;
const rutaCifrada = new File('/mock-db', DATABASE_NAME).uri;

let baseCifrada: TestDatabase;
let baseLegacy: TestDatabase;

function crearFixtureLegacy(tareaHuerfana = false): void {
  baseLegacy.sqlite.exec(`
    CREATE TABLE usuarios (
      id INTEGER PRIMARY KEY,
      nombre TEXT NOT NULL,
      correo TEXT NOT NULL UNIQUE,
      clave_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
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
      creada_en TEXT NOT NULL
    );
    INSERT INTO usuarios VALUES
      (7, 'Ana', 'ana@example.test', 'hash-a', 'salt-a', '2026-12-01T10:00:00.000Z'),
      (9, 'Luis', 'luis@example.test', 'hash-b', 'salt-b', '2026-12-02T10:00:00.000Z');
    INSERT INTO tareas VALUES
      (21, 7, 'Con foto y GPS', 'Adjunto local', 0, -33.45, -70.66, 'file:///photo-a.jpg', '2026-12-03T10:00:00.000Z'),
      (22, 7, 'Sin adjuntos', 'Valores nulos', 1, NULL, NULL, NULL, '2026-12-04T10:00:00.000Z'),
      (23, 9, 'Otra cuenta', 'Aislada', 0, NULL, NULL, 'file:///photo-b.jpg', '2026-12-05T10:00:00.000Z');
    INSERT INTO sesion VALUES (1, 7);
  `);
  if (tareaHuerfana) {
    baseLegacy.sqlite.exec('PRAGMA foreign_keys = OFF;');
    baseLegacy.sqlite.exec(
      "INSERT INTO tareas VALUES (24, 999, 'Huérfana', 'Inválida', 0, NULL, NULL, NULL, '2026-12-06T10:00:00.000Z')",
    );
  }
}

beforeEach(() => {
  claves.clear();
  mockFile.paths.clear();
  jest.clearAllMocks();

  baseCifrada = new TestDatabase(rutaCifrada, true);
  baseLegacy = new TestDatabase(rutaLegacy, false);

  secureStore.getItemAsync.mockImplementation(
    async (key) => claves.get(key) ?? null,
  );
  secureStore.setItemAsync.mockImplementation(async (key, value) => {
    claves.set(key, value);
  });
  let consecutivoSync = 0;
  crypto.mockImplementation(async (cantidad) => {
    const bytes = new Uint8Array(cantidad).fill(0xab);
    if (cantidad === 16) bytes[15] = consecutivoSync++;
    return bytes;
  });
  sqlite.openDatabaseAsync.mockImplementation(async (name) => {
    if (name === DATABASE_NAME) {
      mockFile.paths.add(rutaCifrada);
      baseCifrada.closed = false;
      return baseCifrada as unknown as SQLiteDatabase;
    }
    if (name === LEGACY_DATABASE_NAME) {
      baseLegacy.closed = false;
      return baseLegacy as unknown as SQLiteDatabase;
    }
    throw new Error(`Unexpected database: ${name}`);
  });
  sqlite.deleteDatabaseAsync.mockImplementation(async (name) => {
    if (name === LEGACY_DATABASE_NAME) {
      if (!baseLegacy.closed) {
        throw new Error('Legacy database must close before deletion');
      }
      mockFile.paths.delete(rutaLegacy);
    }
  });
});

afterEach(() => {
  baseCifrada.sqlite.close();
  baseLegacy.sqlite.close();
});

describe('prepararBaseDeDatos', () => {
  it('genera una clave de 256 bits y crea el esquema cifrado vacío', async () => {
    await prepararBaseDeDatos();

    const clave = [...claves.values()][0];
    expect(clave).toBe('ab'.repeat(32));
    expect(baseCifrada.statements[0]).toMatch(/^PRAGMA key/);
    expect(baseCifrada.statements[1]).toBe('PRAGMA cipher_version');
    expect(
      baseCifrada.sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
        )
        .all(),
    ).toEqual([
      { name: 'sesion' },
      { name: 'sync_outbox' },
      { name: 'tareas' },
      { name: 'usuarios' },
    ]);
    expect(baseCifrada.sqlite.prepare('PRAGMA user_version').get()).toEqual({
      user_version: 4,
    });
    expect(
      baseCifrada.sqlite.prepare("PRAGMA index_list('tareas')").all(),
    ).toContainEqual(
      expect.objectContaining({
        name: 'uq_tareas_external_identity',
        unique: 1,
        partial: 1,
      }),
    );
    expect(baseLegacy.closed).toBe(false);
  });

  it('copia usuarios, tareas, sesión e IDs; borra legacy solo tras cerrar y validar', async () => {
    mockFile.paths.add(rutaLegacy);
    crearFixtureLegacy();

    await prepararBaseDeDatos();

    expect(
      baseCifrada.sqlite
        .prepare(
          'SELECT id, nombre, correo, clave_hash, salt, creado_en FROM usuarios ORDER BY id',
        )
        .all(),
    ).toEqual([
      {
        id: 7,
        nombre: 'Ana',
        correo: 'ana@example.test',
        clave_hash: 'hash-a',
        salt: 'salt-a',
        creado_en: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 9,
        nombre: 'Luis',
        correo: 'luis@example.test',
        clave_hash: 'hash-b',
        salt: 'salt-b',
        creado_en: '2026-12-02T10:00:00.000Z',
      },
    ]);
    expect(
      baseCifrada.sqlite
        .prepare(
          'SELECT id, usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri, creada_en FROM tareas ORDER BY id',
        )
        .all(),
    ).toEqual(
      baseLegacy.sqlite
        .prepare(
          'SELECT id, usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri, creada_en FROM tareas ORDER BY id',
        )
        .all(),
    );
    expect(
      baseCifrada.sqlite.prepare('SELECT id, usuario_id FROM sesion').get(),
    ).toEqual({ id: 1, usuario_id: 7 });
    expect(baseLegacy.closed).toBe(true);
    expect(mockFile.paths.has(rutaLegacy)).toBe(false);
    expect(
      baseCifrada.sqlite
        .prepare('SELECT COUNT(*) AS count FROM sync_outbox')
        .get(),
    ).toEqual({ count: 3 });
  });

  it('hace rollback y conserva intacta la base legacy ante referencias inválidas', async () => {
    mockFile.paths.add(rutaLegacy);
    crearFixtureLegacy(true);

    await expect(prepararBaseDeDatos()).rejects.toThrow();

    expect(baseLegacy.closed).toBe(true);
    expect(mockFile.paths.has(rutaLegacy)).toBe(true);
    expect(
      baseCifrada.sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
        )
        .all(),
    ).toEqual([]);
    expect(baseCifrada.sqlite.prepare('PRAGMA user_version').get()).toEqual({
      user_version: 0,
    });
    expect(sqlite.deleteDatabaseAsync).not.toHaveBeenCalled();
  });

  it('rechaza una base existente sin clave y no la abre ni la reemplaza', async () => {
    mockFile.paths.add(rutaCifrada);
    mockFile.paths.add(rutaLegacy);

    await expect(prepararBaseDeDatos()).rejects.toThrow(
      'No se encontró la clave de la base cifrada existente.',
    );

    expect(sqlite.openDatabaseAsync).not.toHaveBeenCalled();
    expect(mockFile.paths.has(rutaCifrada)).toBe(true);
    expect(mockFile.paths.has(rutaLegacy)).toBe(true);
  });

  it('actualiza esquema v1 y conserva claves, tareas, sesión e IDs', async () => {
    claves.set('eva2-todo-sqlcipher-key', 'cd'.repeat(32));
    mockFile.paths.add(rutaCifrada);
    baseCifrada.sqlite.exec(`
      CREATE TABLE usuarios (
        id INTEGER PRIMARY KEY,
        nombre TEXT NOT NULL,
        correo TEXT NOT NULL UNIQUE,
        clave_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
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
        creada_en TEXT NOT NULL
      );
      INSERT INTO usuarios VALUES (17, 'Eva', 'eva@example.test', 'hash-eva', 'salt-eva', '2026-12-01T10:00:00.000Z');
      INSERT INTO tareas VALUES (28, 17, 'Tarea U2', 'Con adjunto', 0, -33.45, -70.66, 'file:///u2.jpg', '2026-12-02T10:00:00.000Z');
      INSERT INTO sesion VALUES (1, 17);
      PRAGMA user_version = 1;
    `);

    await prepararBaseDeDatos();

    expect(
      baseCifrada.sqlite
        .prepare(
          'SELECT id, nombre, correo, clave_hash, salt, firebase_uid, email_verified FROM usuarios',
        )
        .get(),
    ).toEqual({
      id: 17,
      nombre: 'Eva',
      correo: 'eva@example.test',
      clave_hash: 'hash-eva',
      salt: 'salt-eva',
      firebase_uid: null,
      email_verified: 0,
    });
    expect(
      baseCifrada.sqlite
        .prepare(
          'SELECT id, usuario_id, latitud, longitud, foto_uri FROM tareas',
        )
        .get(),
    ).toEqual({
      id: 28,
      usuario_id: 17,
      latitud: -33.45,
      longitud: -70.66,
      foto_uri: 'file:///u2.jpg',
    });
    expect(
      baseCifrada.sqlite.prepare('SELECT id, usuario_id FROM sesion').get(),
    ).toEqual({
      id: 1,
      usuario_id: 17,
    });
    expect(baseCifrada.sqlite.prepare('PRAGMA user_version').get()).toEqual({
      user_version: 4,
    });
    expect(
      baseCifrada.sqlite
        .prepare('SELECT COUNT(*) AS count FROM sync_outbox')
        .get(),
    ).toEqual({ count: 1 });
  });

  it('repite la preparación sin duplicar filas después de migrar', async () => {
    mockFile.paths.add(rutaLegacy);
    crearFixtureLegacy();

    await prepararBaseDeDatos();
    await prepararBaseDeDatos();

    expect(
      baseCifrada.sqlite.prepare('SELECT COUNT(*) AS count FROM tareas').get(),
    ).toEqual({ count: 3 });
    expect(mockFile.paths.has(rutaLegacy)).toBe(false);
  });
});
