import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { getRandomBytesAsync } from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';

import { crearTaskRepository } from './tasks-repository';

jest.mock('expo-crypto', () => ({ getRandomBytesAsync: jest.fn() }));

class TestDatabase {
  readonly sqlite = new DatabaseSync(':memory:');

  async execAsync(source: string): Promise<void> {
    this.sqlite.exec(source);
  }

  async getFirstAsync<T>(
    source: string,
    ...params: SQLInputValue[]
  ): Promise<T | undefined> {
    return this.sqlite.prepare(source).get(...params) as T | undefined;
  }

  async getAllAsync<T>(
    source: string,
    ...params: SQLInputValue[]
  ): Promise<T[]> {
    return this.sqlite.prepare(source).all(...params) as T[];
  }

  async runAsync(
    source: string,
    ...params: SQLInputValue[]
  ): Promise<{ lastInsertRowId: number; changes: number }> {
    const result = this.sqlite.prepare(source).run(...params);
    return {
      lastInsertRowId: Number(result.lastInsertRowid),
      changes: Number(result.changes),
    };
  }

  async withExclusiveTransactionAsync(
    operation: (transaction: TestDatabase) => Promise<void>,
  ): Promise<void> {
    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      await operation(this);
      this.sqlite.exec('COMMIT');
    } catch (error) {
      this.sqlite.exec('ROLLBACK');
      throw error;
    }
  }
}

let db: TestDatabase;
let randomId: number;

function crearEsquema(): void {
  db.sqlite.exec(`
    PRAGMA foreign_keys = ON;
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
    INSERT INTO usuarios (id, nombre, correo, clave_hash, salt, firebase_uid, email_verified, creado_en)
      VALUES (1, 'Ana', 'ana@example.test', 'hash-ana', 'salt-ana', 'uid-ana', 1, '2026-12-01T10:00:00.000Z');
    INSERT INTO usuarios (id, nombre, correo, firebase_uid, email_verified, creado_en)
      VALUES (2, 'Luis', 'luis@example.test', 'uid-luis', 1, '2026-12-02T10:00:00.000Z');
  `);
}

beforeEach(() => {
  db = new TestDatabase();
  randomId = 0;
  jest.mocked(getRandomBytesAsync).mockImplementation(async (length) => {
    const bytes = new Uint8Array(length).fill(0xab);
    if (length === 16) bytes[15] = randomId++;
    return bytes;
  });
  crearEsquema();
});

afterEach(() => {
  db.sqlite.close();
});

describe('crearTaskRepository y outbox', () => {
  it('guarda tarea y outbox en la misma transacción sin enviar foto ni GPS', async () => {
    const repository = crearTaskRepository(db as unknown as SQLiteDatabase);

    await repository.crear(
      1,
      { title: 'Local', description: 'Solo en SQLite' },
      { latitud: -33.45, longitud: -70.66, fotoUri: 'file:///local.jpg' },
    );

    const operation = (await repository.listarOutbox('uid-ana'))[0];
    expect(operation).toMatchObject({
      operation: 'upsert',
      attempts: 0,
      task: {
        title: 'Local',
        description: 'Solo en SQLite',
        completed: false,
        source: null,
        externalId: null,
        deletedAt: null,
      },
    });
    expect(operation.task.syncId).toMatch(/^[0-9a-f]{32}$/);
    expect(operation.task).not.toHaveProperty('fotoUri');
    expect(operation.task).not.toHaveProperty('latitud');
    expect(operation.task).not.toHaveProperty('longitud');
    expect(
      db.sqlite.prepare('SELECT foto_uri, latitud, longitud FROM tareas').get(),
    ).toEqual({
      foto_uri: 'file:///local.jpg',
      latitud: -33.45,
      longitud: -70.66,
    });
  });

  it('importa una sola vez por usuario y encola upserts sin datos locales', async () => {
    const repository = crearTaskRepository(db as unknown as SQLiteDatabase);
    const externas = [
      { id: 11, title: 'Desde API', completed: false },
      { id: 12, title: 'Ya completada', completed: true },
    ];

    expect(await repository.importarExternas(1, externas)).toBe(2);
    expect(await repository.importarExternas(1, externas)).toBe(0);
    expect(await repository.importarExternas(2, externas)).toBe(2);

    expect(
      db.sqlite
        .prepare(
          'SELECT usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri, source, external_id FROM tareas ORDER BY usuario_id, external_id',
        )
        .all(),
    ).toEqual([
      {
        usuario_id: 1,
        titulo: 'Desde API',
        descripcion: 'Importada desde JSONPlaceholder (ID 11)',
        completada: 0,
        latitud: null,
        longitud: null,
        foto_uri: null,
        source: 'jsonplaceholder',
        external_id: '11',
      },
      {
        usuario_id: 1,
        titulo: 'Ya completada',
        descripcion: 'Importada desde JSONPlaceholder (ID 12)',
        completada: 1,
        latitud: null,
        longitud: null,
        foto_uri: null,
        source: 'jsonplaceholder',
        external_id: '12',
      },
      {
        usuario_id: 2,
        titulo: 'Desde API',
        descripcion: 'Importada desde JSONPlaceholder (ID 11)',
        completada: 0,
        latitud: null,
        longitud: null,
        foto_uri: null,
        source: 'jsonplaceholder',
        external_id: '11',
      },
      {
        usuario_id: 2,
        titulo: 'Ya completada',
        descripcion: 'Importada desde JSONPlaceholder (ID 12)',
        completada: 1,
        latitud: null,
        longitud: null,
        foto_uri: null,
        source: 'jsonplaceholder',
        external_id: '12',
      },
    ]);
    expect(await repository.listarOutbox('uid-ana')).toHaveLength(2);
    expect(await repository.listarOutbox('uid-luis')).toHaveLength(2);
    expect((await repository.listarOutbox('uid-ana'))[0]).toMatchObject({
      operation: 'upsert',
      task: { source: 'jsonplaceholder', externalId: '11' },
    });
  });

  it('revierte todo el lote si una inserción falla', async () => {
    const repository = crearTaskRepository(db as unknown as SQLiteDatabase);
    db.sqlite.exec(`
      CREATE TRIGGER rechazar_segunda_importacion
      BEFORE INSERT ON tareas
      WHEN NEW.external_id = '12'
      BEGIN
        SELECT RAISE(ABORT, 'fallo de prueba');
      END;
    `);

    await expect(
      repository.importarExternas(1, [
        { id: 11, title: 'Primera', completed: false },
        { id: 12, title: 'Segunda', completed: false },
      ]),
    ).rejects.toThrow('fallo de prueba');
    expect(
      db.sqlite
        .prepare(
          "SELECT COUNT(*) AS count FROM tareas WHERE source = 'jsonplaceholder'",
        )
        .get(),
    ).toEqual({ count: 0 });
    expect(
      db.sqlite.prepare('SELECT COUNT(*) AS count FROM sync_outbox').get(),
    ).toEqual({ count: 0 });
  });

  it('coalesce ediciones, marca el borrado tombstone y conserva el outbox', async () => {
    const repository = crearTaskRepository(db as unknown as SQLiteDatabase);
    await repository.crear(
      1,
      { title: 'Original', description: 'D1' },
      { latitud: null, longitud: null, fotoUri: null },
    );
    const primera = (await repository.listarOutbox('uid-ana'))[0];
    await repository.marcarError(
      'uid-ana',
      primera.task.syncId,
      primera.queuedAt,
      'network',
    );

    await repository.actualizar(1, 1, { title: 'Editada', description: 'D2' });
    await repository.cambiarCompletada(1, 1, true);
    await repository.eliminar(1, 1);

    expect(await repository.listar(1)).toEqual([]);
    const pendientes = await repository.listarOutbox('uid-ana');
    expect(pendientes).toHaveLength(1);
    expect(pendientes[0]).toMatchObject({
      operation: 'delete',
      attempts: 0,
      task: {
        title: 'Editada',
        description: 'D2',
        completed: true,
        deletedAt: expect.any(String),
      },
    });
    expect(pendientes[0].queuedAt).not.toBe(primera.queuedAt);
    expect(
      db.sqlite.prepare('SELECT sync_state FROM tareas WHERE id = 1').get(),
    ).toEqual({ sync_state: 'pending' });
  });

  it('retiene hash/salt hasta que todos los cambios remotos reciban ACK', async () => {
    const repository = crearTaskRepository(db as unknown as SQLiteDatabase);
    await repository.crear(
      1,
      { title: 'Legacy', description: 'Pendiente de ACK' },
      { latitud: null, longitud: null, fotoUri: null },
    );
    const pending = (await repository.listarOutbox('uid-ana'))[0];

    await repository.limpiarCredencialesLegacy('uid-ana');
    expect(
      db.sqlite
        .prepare('SELECT clave_hash, salt FROM usuarios WHERE id = 1')
        .get(),
    ).toEqual({ clave_hash: 'hash-ana', salt: 'salt-ana' });

    await repository.marcarSincronizada(
      'uid-ana',
      pending.task.syncId,
      pending.queuedAt,
    );
    await repository.limpiarCredencialesLegacy('uid-ana');

    expect(
      db.sqlite
        .prepare('SELECT clave_hash, salt FROM usuarios WHERE id = 1')
        .get(),
    ).toEqual({ clave_hash: null, salt: null });
  });

  it('no borra una mutación nueva cuando un ACK viejo termina tarde', async () => {
    const repository = crearTaskRepository(db as unknown as SQLiteDatabase);
    await repository.crear(
      1,
      { title: 'Primera', description: 'Pendiente' },
      { latitud: null, longitud: null, fotoUri: null },
    );
    const anterior = (await repository.listarOutbox('uid-ana'))[0];

    await repository.actualizar(1, 1, {
      title: 'Segunda',
      description: 'Nueva',
    });
    const confirmada = await repository.marcarSincronizada(
      'uid-ana',
      anterior.task.syncId,
      anterior.queuedAt,
    );

    expect(confirmada).toBe(false);
    expect(await repository.listarOutbox('uid-ana')).toHaveLength(1);
    expect((await repository.listarOutbox('uid-ana'))[0].task.title).toBe(
      'Segunda',
    );
  });

  it('no aplica snapshots sobre cambios pendientes y conserva medios locales', async () => {
    const repository = crearTaskRepository(db as unknown as SQLiteDatabase);
    await repository.crear(
      1,
      { title: 'Local', description: 'Adjuntos' },
      { latitud: -33.4, longitud: -70.6, fotoUri: 'file:///keep.jpg' },
    );
    const local = (await repository.listarOutbox('uid-ana'))[0];
    const remoto = {
      ownerUid: 'uid-ana',
      syncId: local.task.syncId,
      title: 'Remota',
      description: 'Snapshot',
      completed: true,
      source: null,
      externalId: null,
      createdAt: local.task.createdAt,
      updatedAt: new Date().toISOString(),
      deletedAt: null,
    };

    expect(await repository.aplicarSnapshotRemoto('uid-ana', remoto)).toBe(
      false,
    );
    await repository.marcarSincronizada(
      'uid-ana',
      local.task.syncId,
      local.queuedAt,
    );
    expect(await repository.aplicarSnapshotRemoto('uid-ana', remoto)).toBe(
      true,
    );
    expect(await repository.listar(1)).toEqual([
      {
        id: 1,
        title: 'Remota',
        description: 'Snapshot',
        completed: true,
        latitud: -33.4,
        longitud: -70.6,
        fotoUri: 'file:///keep.jpg',
      },
    ]);
    expect(
      await repository.aplicarSnapshotRemoto('uid-ana', {
        ...remoto,
        syncId: 'A'.repeat(32),
      }),
    ).toBe(false);
    expect(
      await repository.aplicarSnapshotRemoto('uid-luis', {
        ...remoto,
        ownerUid: 'uid-ana',
      }),
    ).toBe(false);
  });
});
