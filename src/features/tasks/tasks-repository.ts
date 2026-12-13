import { getRandomBytesAsync } from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { Task, TaskCaptura, TaskInput } from './model/task';
import { esSyncIdValido } from './sync-id';
import type { ExternalTask } from './external-task-client';

export type TaskRepository = {
  listar(usuarioId: number): Promise<Task[]>;
  crear(
    usuarioId: number,
    input: TaskInput,
    captura: TaskCaptura,
  ): Promise<void>;
  actualizar(usuarioId: number, id: number, input: TaskInput): Promise<void>;
  cambiarCompletada(
    usuarioId: number,
    id: number,
    completada: boolean,
  ): Promise<void>;
  eliminar(usuarioId: number, id: number): Promise<void>;
};

export type SyncTask = {
  syncId: string;
  title: string;
  description: string;
  completed: boolean;
  source: string | null;
  externalId: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type RemoteSyncTask = SyncTask & { ownerUid: string };

export type SyncOperation = {
  operation: 'upsert' | 'delete';
  queuedAt: string;
  attempts: number;
  task: SyncTask;
};

export type TaskSyncRepository = {
  listarOutbox(uid: string): Promise<SyncOperation[]>;
  importarExternas(usuarioId: number, tareas: ExternalTask[]): Promise<number>;
  marcarSincronizada(
    uid: string,
    syncId: string,
    queuedAt: string,
  ): Promise<boolean>;
  marcarError(
    uid: string,
    syncId: string,
    queuedAt: string,
    error: string,
  ): Promise<void>;
  aplicarSnapshotRemoto(uid: string, tarea: RemoteSyncTask): Promise<boolean>;
  limpiarCredencialesLegacy(uid: string): Promise<void>;
};

type FilaTarea = {
  id: number;
  titulo: string;
  descripcion: string;
  completada: number;
  latitud: number | null;
  longitud: number | null;
  foto_uri: string | null;
};

type FilaSync = {
  sync_id: string;
  operation: 'upsert' | 'delete';
  queued_at: string;
  attempts: number;
  titulo: string;
  descripcion: string;
  completada: number;
  source: string | null;
  external_id: string | null;
  creada_en: string;
  actualizada_en: string;
  eliminada_en: string | null;
};

function generarSyncId(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

async function siguienteCola(
  tx: SQLiteDatabase,
  syncId: string,
): Promise<string> {
  const anterior = await tx.getFirstAsync<{ queued_at: string }>(
    'SELECT queued_at FROM sync_outbox WHERE sync_id = ?',
    syncId,
  );
  const tiempoAnterior = anterior ? Date.parse(anterior.queued_at) : 0;
  const ahora = Date.now();
  return new Date(
    Math.max(ahora, Number.isFinite(tiempoAnterior) ? tiempoAnterior + 1 : 0),
  ).toISOString();
}

async function encolar(
  tx: SQLiteDatabase,
  syncId: string,
  operation: 'upsert' | 'delete',
): Promise<void> {
  const queuedAt = await siguienteCola(tx, syncId);
  await tx.runAsync(
    `INSERT INTO sync_outbox (sync_id, operation, queued_at, attempts, last_error)
     VALUES (?, ?, ?, 0, NULL)
     ON CONFLICT(sync_id) DO UPDATE SET
       operation = excluded.operation,
       queued_at = excluded.queued_at,
       attempts = 0,
       last_error = NULL`,
    syncId,
    operation,
    queuedAt,
  );
}

export function crearTaskRepository(
  db: SQLiteDatabase,
): TaskRepository & TaskSyncRepository {
  return {
    async listar(usuarioId) {
      const filas = await db.getAllAsync<FilaTarea>(
        'SELECT id, titulo, descripcion, completada, latitud, longitud, foto_uri FROM tareas WHERE usuario_id = ? AND eliminada_en IS NULL ORDER BY id DESC',
        usuarioId,
      );
      return filas.map((fila) => ({
        id: fila.id,
        title: fila.titulo,
        description: fila.descripcion,
        completed: fila.completada === 1,
        latitud: fila.latitud,
        longitud: fila.longitud,
        fotoUri: fila.foto_uri,
      }));
    },

    async crear(usuarioId, input, captura) {
      const syncId = generarSyncId(await getRandomBytesAsync(16));
      const creadaEn = new Date().toISOString();
      await db.withExclusiveTransactionAsync(async (tx) => {
        await tx.runAsync(
          'INSERT INTO tareas (usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri, creada_en, sync_id, source, external_id, actualizada_en, eliminada_en, sync_state) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, ?)',
          usuarioId,
          input.title,
          input.description,
          captura.latitud,
          captura.longitud,
          captura.fotoUri,
          creadaEn,
          syncId,
          creadaEn,
          'pending',
        );
        await encolar(tx, syncId, 'upsert');
      });
    },

    async actualizar(usuarioId, id, input) {
      await db.withExclusiveTransactionAsync(async (tx) => {
        const fila = await tx.getFirstAsync<{ sync_id: string }>(
          'SELECT sync_id FROM tareas WHERE id = ? AND usuario_id = ? AND eliminada_en IS NULL',
          id,
          usuarioId,
        );
        if (!fila) return;

        const actualizadaEn = new Date().toISOString();
        await tx.runAsync(
          "UPDATE tareas SET titulo = ?, descripcion = ?, actualizada_en = ?, sync_state = 'pending' WHERE id = ? AND usuario_id = ? AND eliminada_en IS NULL",
          input.title,
          input.description,
          actualizadaEn,
          id,
          usuarioId,
        );
        await encolar(tx, fila.sync_id, 'upsert');
      });
    },

    async cambiarCompletada(usuarioId, id, completada) {
      await db.withExclusiveTransactionAsync(async (tx) => {
        const fila = await tx.getFirstAsync<{ sync_id: string }>(
          'SELECT sync_id FROM tareas WHERE id = ? AND usuario_id = ? AND eliminada_en IS NULL',
          id,
          usuarioId,
        );
        if (!fila) return;

        const actualizadaEn = new Date().toISOString();
        await tx.runAsync(
          "UPDATE tareas SET completada = ?, actualizada_en = ?, sync_state = 'pending' WHERE id = ? AND usuario_id = ? AND eliminada_en IS NULL",
          completada ? 1 : 0,
          actualizadaEn,
          id,
          usuarioId,
        );
        await encolar(tx, fila.sync_id, 'upsert');
      });
    },

    async eliminar(usuarioId, id) {
      await db.withExclusiveTransactionAsync(async (tx) => {
        const fila = await tx.getFirstAsync<{ sync_id: string }>(
          'SELECT sync_id FROM tareas WHERE id = ? AND usuario_id = ? AND eliminada_en IS NULL',
          id,
          usuarioId,
        );
        if (!fila) return;

        const eliminadaEn = new Date().toISOString();
        await tx.runAsync(
          "UPDATE tareas SET eliminada_en = ?, actualizada_en = ?, sync_state = 'pending' WHERE id = ? AND usuario_id = ? AND eliminada_en IS NULL",
          eliminadaEn,
          eliminadaEn,
          id,
          usuarioId,
        );
        await encolar(tx, fila.sync_id, 'delete');
      });
    },

    async importarExternas(usuarioId, tareasExternas) {
      let importadas = 0;
      await db.withExclusiveTransactionAsync(async (tx) => {
        for (const tarea of tareasExternas) {
          const externalId = String(tarea.id);
          const existente = await tx.getFirstAsync<{ id: number }>(
            'SELECT id FROM tareas WHERE usuario_id = ? AND source = ? AND external_id = ?',
            usuarioId,
            'jsonplaceholder',
            externalId,
          );
          if (existente) continue;

          const syncId = generarSyncId(await getRandomBytesAsync(16));
          const creadaEn = new Date().toISOString();
          const resultado = await tx.runAsync(
            `INSERT OR IGNORE INTO tareas
             (usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri,
              creada_en, sync_id, source, external_id, actualizada_en, eliminada_en, sync_state)
             VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?, 'jsonplaceholder', ?, ?, NULL, 'pending')`,
            usuarioId,
            tarea.title,
            `Importada desde JSONPlaceholder (ID ${tarea.id})`,
            tarea.completed ? 1 : 0,
            creadaEn,
            syncId,
            externalId,
            creadaEn,
          );
          if (resultado.changes !== 1) continue;
          await encolar(tx, syncId, 'upsert');
          importadas += 1;
        }
      });
      return importadas;
    },

    async listarOutbox(uid) {
      const filas = await db.getAllAsync<FilaSync>(
        `SELECT o.sync_id, o.operation, o.queued_at, o.attempts,
                t.titulo, t.descripcion, t.completada, t.source, t.external_id,
                t.creada_en, t.actualizada_en, t.eliminada_en
         FROM sync_outbox o
         JOIN tareas t ON t.sync_id = o.sync_id
         JOIN usuarios u ON u.id = t.usuario_id
         WHERE u.firebase_uid = ? AND u.email_verified = 1
         ORDER BY o.queued_at, o.sync_id`,
        uid,
      );
      return filas.map((fila) => ({
        operation: fila.operation,
        queuedAt: fila.queued_at,
        attempts: fila.attempts,
        task: {
          syncId: fila.sync_id,
          title: fila.titulo,
          description: fila.descripcion,
          completed: fila.completada === 1,
          source: fila.source,
          externalId: fila.external_id,
          createdAt: fila.creada_en,
          updatedAt: fila.actualizada_en,
          deletedAt: fila.eliminada_en,
        },
      }));
    },

    async marcarSincronizada(uid, syncId, queuedAt) {
      let marcada = false;
      await db.withExclusiveTransactionAsync(async (tx) => {
        const resultado = await tx.runAsync(
          `DELETE FROM sync_outbox
           WHERE sync_id = ? AND queued_at = ?
             AND EXISTS (
               SELECT 1 FROM tareas t JOIN usuarios u ON u.id = t.usuario_id
               WHERE t.sync_id = ? AND u.firebase_uid = ? AND u.email_verified = 1
             )`,
          syncId,
          queuedAt,
          syncId,
          uid,
        );
        if (resultado.changes !== 1) return;
        await tx.runAsync(
          `UPDATE tareas SET sync_state = 'synced'
           WHERE sync_id = ? AND EXISTS (
             SELECT 1 FROM usuarios u
             WHERE u.id = tareas.usuario_id AND u.firebase_uid = ? AND u.email_verified = 1
           )`,
          syncId,
          uid,
        );
        marcada = true;
      });
      return marcada;
    },

    async marcarError(uid, syncId, queuedAt, error) {
      await db.withExclusiveTransactionAsync(async (tx) => {
        const resultado = await tx.runAsync(
          `UPDATE sync_outbox SET attempts = attempts + 1, last_error = ?
           WHERE sync_id = ? AND queued_at = ?
             AND EXISTS (
               SELECT 1 FROM tareas t JOIN usuarios u ON u.id = t.usuario_id
               WHERE t.sync_id = ? AND u.firebase_uid = ? AND u.email_verified = 1
             )`,
          error,
          syncId,
          queuedAt,
          syncId,
          uid,
        );
        if (resultado.changes !== 1) return;
        await tx.runAsync(
          `UPDATE tareas SET sync_state = 'error'
           WHERE sync_id = ? AND EXISTS (
             SELECT 1 FROM usuarios u
             WHERE u.id = tareas.usuario_id AND u.firebase_uid = ? AND u.email_verified = 1
           )`,
          syncId,
          uid,
        );
      });
    },

    async aplicarSnapshotRemoto(uid, tarea) {
      if (tarea.ownerUid !== uid || !esSyncIdValido(tarea.syncId)) {
        return false;
      }

      let aplicada = false;
      await db.withExclusiveTransactionAsync(async (tx) => {
        const usuario = await tx.getFirstAsync<{ id: number }>(
          'SELECT id FROM usuarios WHERE firebase_uid = ? AND email_verified = 1',
          uid,
        );
        if (!usuario) return;

        const local = await tx.getFirstAsync<{ usuario_id: number }>(
          'SELECT usuario_id FROM tareas WHERE sync_id = ?',
          tarea.syncId,
        );
        if (local && local.usuario_id !== usuario.id) return;

        const pendiente = await tx.getFirstAsync<{ sync_id: string }>(
          'SELECT sync_id FROM sync_outbox WHERE sync_id = ?',
          tarea.syncId,
        );
        if (pendiente) return;

        if (local) {
          await tx.runAsync(
            `UPDATE tareas
             SET titulo = ?, descripcion = ?, completada = ?, source = ?, external_id = ?,
                 creada_en = ?, actualizada_en = ?, eliminada_en = ?, sync_state = 'synced'
             WHERE sync_id = ? AND usuario_id = ?`,
            tarea.title,
            tarea.description,
            tarea.completed ? 1 : 0,
            tarea.source,
            tarea.externalId,
            tarea.createdAt,
            tarea.updatedAt,
            tarea.deletedAt,
            tarea.syncId,
            usuario.id,
          );
        } else {
          await tx.runAsync(
            `INSERT INTO tareas
             (usuario_id, titulo, descripcion, completada, latitud, longitud, foto_uri,
              creada_en, sync_id, source, external_id, actualizada_en, eliminada_en, sync_state)
             VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, 'synced')`,
            usuario.id,
            tarea.title,
            tarea.description,
            tarea.completed ? 1 : 0,
            tarea.createdAt,
            tarea.syncId,
            tarea.source,
            tarea.externalId,
            tarea.updatedAt,
            tarea.deletedAt,
          );
        }
        aplicada = true;
      });
      return aplicada;
    },

    async limpiarCredencialesLegacy(uid) {
      await db.runAsync(
        `UPDATE usuarios SET clave_hash = NULL, salt = NULL
         WHERE firebase_uid = ? AND email_verified = 1
           AND (clave_hash IS NOT NULL OR salt IS NOT NULL)
           AND NOT EXISTS (
             SELECT 1 FROM tareas
             WHERE usuario_id = usuarios.id AND sync_state <> 'synced'
           )
           AND NOT EXISTS (
             SELECT 1 FROM sync_outbox o
             JOIN tareas t ON t.sync_id = o.sync_id
             WHERE t.usuario_id = usuarios.id
           )`,
        uid,
      );
    },
  };
}
