import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import * as Firestore from 'firebase/firestore';
import type { Firestore as FirestoreDatabase } from 'firebase/firestore';

import type {
  SyncOperation,
  TaskSyncRepository,
} from '../tasks/tasks-repository';
import { crearSyncService, type SyncStatus } from './sync-service';

jest.mock('firebase/firestore', () => {
  class MockTimestamp {
    milliseconds: number;

    constructor(value: number) {
      this.milliseconds = value;
    }

    static fromDate(value: Date) {
      return new MockTimestamp(value.getTime());
    }

    toDate(): Date {
      return new Date(this.milliseconds);
    }
  }

  return {
    Timestamp: MockTimestamp,
    collection: jest.fn(() => ({ path: 'collection' })),
    doc: jest.fn((...parts: string[]) => ({ path: parts.join('/') })),
    onSnapshot: jest.fn(),
    serverTimestamp: jest.fn(() => ({ __serverTimestamp: true })),
    setDoc: jest.fn(),
  };
});

const firestore = {} as FirestoreDatabase;
const collectionMock = Firestore.collection as jest.Mock;
const docMock = Firestore.doc as jest.Mock;
const snapshotMock = Firestore.onSnapshot as jest.Mock;
const setDocMock = Firestore.setDoc as jest.MockedFunction<
  typeof Firestore.setDoc
>;

let operations: SyncOperation[];
let repository: jest.Mocked<TaskSyncRepository>;
let statuses: SyncStatus[];
let callbacks: { onStatus(status: SyncStatus): void; onLocalChanged(): void };
let unsubscribe: jest.Mock;

function operation(syncId: string, state: 'upsert' | 'delete'): SyncOperation {
  return {
    operation: state,
    queuedAt: '2026-12-12T10:00:00.000Z',
    attempts: 0,
    task: {
      syncId,
      title: 'Tarea sincronizada',
      description: 'Solo campos autorizados',
      completed: state === 'delete',
      source: null,
      externalId: null,
      createdAt: '2026-12-12T09:00:00.000Z',
      updatedAt: '2026-12-12T10:00:00.000Z',
      deletedAt: state === 'delete' ? '2026-12-12T10:00:00.000Z' : null,
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  operations = [];
  statuses = [];
  callbacks = {
    onStatus: (status) => statuses.push(status),
    onLocalChanged: jest.fn(),
  };
  unsubscribe = jest.fn();
  repository = {
    listarOutbox: jest.fn(async () => [...operations]),
    importarExternas: jest.fn(async () => 0),
    marcarSincronizada: jest.fn(async (_uid, syncId, queuedAt) => {
      const index = operations.findIndex(
        (item) => item.task.syncId === syncId && item.queuedAt === queuedAt,
      );
      if (index < 0) return false;
      operations.splice(index, 1);
      return true;
    }),
    marcarError: jest.fn(async () => undefined),
    aplicarSnapshotRemoto: jest.fn(async () => true),
    limpiarCredencialesLegacy: jest.fn(async () => undefined),
  };
  snapshotMock.mockReturnValue(unsubscribe);
  setDocMock.mockResolvedValue(undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('crearSyncService', () => {
  it('sube solo los campos autorizados y replica borrados como tombstones', async () => {
    operations.push(operation('a'.repeat(32), 'upsert'));
    operations.push(operation('b'.repeat(32), 'delete'));
    const service = crearSyncService(firestore, repository);

    await service.flushOutbox('uid-ana', callbacks);

    expect(collectionMock).not.toHaveBeenCalled();
    expect(docMock).toHaveBeenCalledWith(
      firestore,
      'users',
      'uid-ana',
      'tasks',
      'a'.repeat(32),
    );
    expect(setDocMock).toHaveBeenCalledTimes(2);
    const upsert = setDocMock.mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(upsert).sort()).toEqual(
      [
        'ownerUid',
        'syncId',
        'title',
        'description',
        'completed',
        'source',
        'externalId',
        'createdAt',
        'updatedAt',
        'deletedAt',
      ].sort(),
    );
    expect(upsert.ownerUid).toBe('uid-ana');
    expect(upsert.syncId).toBe('a'.repeat(32));
    expect(upsert.createdAt).toBeInstanceOf(Firestore.Timestamp);
    expect(upsert.updatedAt).toEqual({ __serverTimestamp: true });
    expect(upsert.deletedAt).toBeNull();
    expect(upsert).not.toHaveProperty('fotoUri');
    expect(upsert).not.toHaveProperty('latitud');
    expect(upsert).not.toHaveProperty('longitud');
    expect(setDocMock.mock.calls[1][1]).toMatchObject({
      syncId: 'b'.repeat(32),
      deletedAt: { __serverTimestamp: true },
    });
    expect(repository.limpiarCredencialesLegacy).toHaveBeenCalledWith(
      'uid-ana',
    );
    expect(statuses).toContain('synced');
  });

  it('ignora snapshots desde caché y aplica los del servidor', async () => {
    const service = crearSyncService(firestore, repository);
    let nextSnapshot: ((value: unknown) => void) | undefined;
    snapshotMock.mockImplementation((_collection, callback) => {
      nextSnapshot = callback as (snapshot: unknown) => void;
      return unsubscribe;
    });
    service.subscribeToTasks('uid-ana', callbacks);
    expect(snapshotMock).toHaveBeenCalled();

    const document = {
      id: 'c'.repeat(32),
      data: () => ({
        ownerUid: 'uid-ana',
        syncId: 'c'.repeat(32),
        title: 'Remota',
        description: 'Actualizada',
        completed: true,
        source: null,
        externalId: null,
        createdAt: '2026-12-12T09:00:00.000Z',
        updatedAt: '2026-12-12T10:00:00.000Z',
        deletedAt: null,
      }),
    };
    const cambios = [{ type: 'added', doc: document }];
    nextSnapshot?.({
      metadata: { fromCache: true },
      docChanges: () => cambios,
    });
    expect(repository.aplicarSnapshotRemoto).not.toHaveBeenCalled();
    expect(statuses).toContain('pending');

    expect(typeof nextSnapshot).toBe('function');
    const aplicado = Promise.withResolvers<void>();
    callbacks.onLocalChanged = aplicado.resolve;
    callbacks.onStatus = (status) => {
      statuses.push(status);
      if (status === 'error') aplicado.reject(new Error('snapshot error'));
    };
    repository.aplicarSnapshotRemoto.mockImplementation(async (uid, tarea) => {
      expect(tarea).toMatchObject({
        ownerUid: 'uid-ana',
        syncId: 'c'.repeat(32),
        title: 'Remota',
        deletedAt: null,
      });
      return uid === 'uid-ana';
    });

    nextSnapshot?.({
      metadata: { fromCache: false },
      docChanges: () => cambios,
    });
    await aplicado.promise;
    expect(repository.aplicarSnapshotRemoto).toHaveBeenCalledWith(
      'uid-ana',
      expect.objectContaining({ syncId: 'c'.repeat(32) }),
    );
  });

  it('rechaza IDs remotos que la app no puede generar', async () => {
    const service = crearSyncService(firestore, repository);
    let nextSnapshot: ((value: unknown) => void) | undefined;
    snapshotMock.mockImplementation((_collection, callback) => {
      nextSnapshot = callback as (snapshot: unknown) => void;
      return unsubscribe;
    });
    service.subscribeToTasks('uid-ana', callbacks);

    const errorReportado = Promise.withResolvers<void>();
    callbacks.onStatus = (status) => {
      statuses.push(status);
      if (status === 'error') errorReportado.resolve();
    };
    const malformed = 'task-not-hex';
    nextSnapshot?.({
      metadata: { fromCache: false },
      docChanges: () => [
        {
          type: 'added',
          doc: {
            id: malformed,
            data: () => ({
              ownerUid: 'uid-ana',
              syncId: malformed,
              title: 'Remota',
              description: 'Fuera del contrato',
              completed: false,
              source: null,
              externalId: null,
              createdAt: '2026-12-12T09:00:00.000Z',
              updatedAt: '2026-12-12T10:00:00.000Z',
              deletedAt: null,
            }),
          },
        },
      ],
    });

    await errorReportado.promise;
    expect(repository.aplicarSnapshotRemoto).not.toHaveBeenCalled();
    expect(callbacks.onLocalChanged).not.toHaveBeenCalled();
  });

  it('serializa flushes concurrentes por UID', async () => {
    operations.push(operation('e'.repeat(32), 'upsert'));
    const gate = Promise.withResolvers<void>();
    setDocMock.mockReturnValue(gate.promise);
    const service = crearSyncService(firestore, repository);

    const first = service.flushOutbox('uid-ana', callbacks);
    const second = service.flushOutbox('uid-ana', callbacks);
    expect(first).toBe(second);
    expect(repository.listarOutbox).toHaveBeenCalledTimes(1);

    gate.resolve();
    await first;
    expect(setDocMock).toHaveBeenCalledTimes(1);
  });

  it('conserva outbox y comunica error si Firestore rechaza una escritura', async () => {
    const pending = operation('d'.repeat(32), 'upsert');
    operations.push(pending);
    setDocMock.mockRejectedValue(new Error('permission-denied'));
    const service = crearSyncService(firestore, repository);

    await expect(service.flushOutbox('uid-ana', callbacks)).rejects.toThrow(
      'No se pudo sincronizar. Intenta nuevamente.',
    );

    expect(repository.marcarError).toHaveBeenCalledWith(
      'uid-ana',
      pending.task.syncId,
      pending.queuedAt,
      'firestore-write-failed',
    );
    expect(operations).toHaveLength(1);
    expect(statuses).toContain('error');
  });
});
