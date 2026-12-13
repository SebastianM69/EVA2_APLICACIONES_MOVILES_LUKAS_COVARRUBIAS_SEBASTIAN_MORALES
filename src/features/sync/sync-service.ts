import {
  Timestamp,
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';

import type {
  RemoteSyncTask,
  SyncOperation,
  TaskSyncRepository,
} from '../tasks/tasks-repository';
import { esSyncIdValido } from '../tasks/sync-id';

export type SyncStatus = 'idle' | 'pending' | 'syncing' | 'synced' | 'error';

type SyncCallbacks = {
  onStatus(status: SyncStatus): void;
  onLocalChanged(): void;
};

type SyncService = {
  subscribeToTasks(uid: string, callbacks: SyncCallbacks): () => void;
  flushOutbox(uid: string, callbacks: SyncCallbacks): Promise<void>;
};

function fechaIso(valor: unknown, campo: string): string {
  if (valor instanceof Timestamp) return valor.toDate().toISOString();
  if (typeof valor === 'string') return valor;
  throw new Error(`Campo Firestore inválido: ${campo}.`);
}

function fechaBorrado(valor: unknown): string | null {
  if (valor === null || valor === undefined) return null;
  return fechaIso(valor, 'deletedAt');
}

function parsearTarea(
  uid: string,
  document: QueryDocumentSnapshot,
): RemoteSyncTask {
  const data = document.data();
  if (
    data.ownerUid !== uid ||
    !esSyncIdValido(document.id) ||
    data.syncId !== document.id ||
    typeof data.title !== 'string' ||
    typeof data.description !== 'string' ||
    typeof data.completed !== 'boolean'
  ) {
    throw new Error('Documento Firestore fuera del contrato de tareas.');
  }
  if (
    data.source !== null &&
    data.source !== undefined &&
    typeof data.source !== 'string'
  ) {
    throw new Error('Origen Firestore inválido.');
  }
  if (
    data.externalId !== null &&
    data.externalId !== undefined &&
    typeof data.externalId !== 'string'
  ) {
    throw new Error('ID externo Firestore inválido.');
  }

  return {
    ownerUid: uid,
    syncId: document.id,
    title: data.title,
    description: data.description,
    completed: data.completed,
    source: data.source ?? null,
    externalId: data.externalId ?? null,
    createdAt: fechaIso(data.createdAt, 'createdAt'),
    updatedAt: fechaIso(data.updatedAt, 'updatedAt'),
    deletedAt: fechaBorrado(data.deletedAt),
  };
}

function payloadFirestore(uid: string, operation: SyncOperation) {
  const tarea = operation.task;
  return {
    ownerUid: uid,
    syncId: tarea.syncId,
    title: tarea.title,
    description: tarea.description,
    completed: tarea.completed,
    source: tarea.source,
    externalId: tarea.externalId,
    createdAt: Timestamp.fromDate(new Date(tarea.createdAt)),
    updatedAt: serverTimestamp(),
    deletedAt: operation.operation === 'delete' ? serverTimestamp() : null,
  };
}

export function crearSyncService(
  firestore: Firestore,
  repository: TaskSyncRepository,
): SyncService {
  const flushes = new Map<string, Promise<void>>();

  const flushOutbox = (
    uid: string,
    callbacks: SyncCallbacks,
  ): Promise<void> => {
    const existente = flushes.get(uid);
    if (existente) return existente;

    const pendiente = vaciarOutbox(uid, callbacks).finally(() => {
      flushes.delete(uid);
    });
    flushes.set(uid, pendiente);
    return pendiente;
  };

  const vaciarOutbox = async (
    uid: string,
    callbacks: SyncCallbacks,
  ): Promise<void> => {
    callbacks.onStatus('syncing');
    while (true) {
      const operaciones = await repository.listarOutbox(uid);
      if (operaciones.length === 0) {
        await repository.limpiarCredencialesLegacy(uid);
        callbacks.onStatus('synced');
        return;
      }

      for (const operacion of operaciones) {
        try {
          await setDoc(
            doc(firestore, 'users', uid, 'tasks', operacion.task.syncId),
            payloadFirestore(uid, operacion),
          );
          const actualizada = await repository.marcarSincronizada(
            uid,
            operacion.task.syncId,
            operacion.queuedAt,
          );
          if (actualizada) callbacks.onLocalChanged();
        } catch {
          await repository.marcarError(
            uid,
            operacion.task.syncId,
            operacion.queuedAt,
            'firestore-write-failed',
          );
          callbacks.onStatus('error');
          throw new Error('No se pudo sincronizar. Intenta nuevamente.');
        }
      }
    }
  };

  const subscribeToTasks = (
    uid: string,
    callbacks: SyncCallbacks,
  ): (() => void) =>
    onSnapshot(
      collection(firestore, 'users', uid, 'tasks'),
      (snapshot) => {
        if (snapshot.metadata.fromCache) {
          callbacks.onStatus('pending');
          return;
        }

        void (async () => {
          for (const change of snapshot.docChanges()) {
            const tarea = parsearTarea(uid, change.doc);
            await repository.aplicarSnapshotRemoto(
              uid,
              change.type === 'removed' && tarea.deletedAt === null
                ? { ...tarea, deletedAt: new Date().toISOString() }
                : tarea,
            );
          }
          callbacks.onLocalChanged();
          await flushOutbox(uid, callbacks);
        })().catch(() => {
          callbacks.onStatus('error');
        });
      },
      () => callbacks.onStatus('error'),
    );

  return { subscribeToTasks, flushOutbox };
}
