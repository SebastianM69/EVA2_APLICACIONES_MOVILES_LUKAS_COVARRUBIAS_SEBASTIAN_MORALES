import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';

import { firebaseConfigurado, obtenerFirebase } from '@/firebase';
import { useAuth } from '@/features/auth/auth-context';
import type { Task, TaskCaptura, TaskInput } from './model/task';
import { crearTaskRepository } from './tasks-repository';
import { crearImportService } from './import-service';
import { MENSAJE_ERROR_IMPORTACION } from './external-task-client';
import {
  crearTarea,
  editarTarea,
  type ResultadoGuardado,
} from './tasks-service';
import { crearSyncService, type SyncStatus } from '../sync/sync-service';

type TasksAction = { type: 'tareas_reemplazadas'; tareas: Task[] };

type SyncViewState = {
  uid: string;
  status: SyncStatus;
  error: string | null;
};

function tasksReducer(_state: Task[], action: TasksAction): Task[] {
  return action.tareas;
}

type TasksContextValue = {
  tareas: Task[];
  syncStatus: SyncStatus;
  syncError: string | null;
  importStatus: 'idle' | 'loading' | 'success' | 'error';
  importCount: number;
  importError: string | null;
  importarTareas(): Promise<void>;
  crear(datos: TaskInput, captura: TaskCaptura): Promise<ResultadoGuardado>;
  editar(id: number, datos: TaskInput): Promise<ResultadoGuardado>;
  cambiarCompletada(id: number, completada: boolean): Promise<void>;
  eliminar(id: number): Promise<void>;
  sincronizar(): Promise<void>;
};

const TasksContext = createContext<TasksContextValue | null>(null);

function requerirSesion(usuarioId: number | null): number {
  if (usuarioId === null) {
    throw new Error('Operación de tareas sin sesión activa');
  }
  return usuarioId;
}

export function TasksProvider({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const { usuario, status: authStatus } = useAuth();
  const repo = useMemo(() => crearTaskRepository(db), [db]);
  const importService = useMemo(() => crearImportService(repo), [repo]);
  const usuarioId = usuario?.id ?? null;
  const syncUid =
    authStatus === 'authenticated' && usuario?.emailVerified
      ? usuario.firebaseUid
      : null;
  const syncService = useMemo(() => {
    if (!syncUid || !firebaseConfigurado()) return null;
    try {
      return crearSyncService(obtenerFirebase().firestore, repo);
    } catch {
      return null;
    }
  }, [repo, syncUid]);
  const [tareas, dispatch] = useReducer(tasksReducer, []);
  const [syncView, setSyncView] = useState<SyncViewState | null>(null);
  const [importStatus, setImportStatus] = useState<
    'idle' | 'loading' | 'success' | 'error'
  >('idle');
  const [importCount, setImportCount] = useState(0);
  const [importError, setImportError] = useState<string | null>(null);

  const actualizarSync = useCallback((uid: string, status: SyncStatus) => {
    setSyncView({
      uid,
      status,
      error:
        status === 'error'
          ? 'No se pudo sincronizar. Intenta nuevamente.'
          : null,
    });
  }, []);

  const callbacks = useMemo(
    () => ({
      onStatus: (status: SyncStatus) => {
        if (syncUid) actualizarSync(syncUid, status);
      },
      onLocalChanged: () => {
        if (usuarioId === null) return;
        void repo.listar(usuarioId).then((lista) => {
          dispatch({ type: 'tareas_reemplazadas', tareas: lista });
        });
      },
    }),
    [actualizarSync, repo, syncUid, usuarioId],
  );

  useEffect(() => {
    let activo = true;
    if (usuarioId === null) {
      dispatch({ type: 'tareas_reemplazadas', tareas: [] });
      return () => {
        activo = false;
      };
    }
    void repo.listar(usuarioId).then((lista) => {
      if (activo) dispatch({ type: 'tareas_reemplazadas', tareas: lista });
    });
    return () => {
      activo = false;
    };
  }, [repo, usuarioId]);

  useEffect(() => {
    if (!syncUid || !syncService) return;
    const unsubscribe = syncService.subscribeToTasks(syncUid, callbacks);
    const appStateSubscription = AppState.addEventListener(
      'change',
      (nextState) => {
        if (nextState !== 'active') return;
        actualizarSync(syncUid, 'pending');
        void syncService
          .flushOutbox(syncUid, callbacks)
          .catch(() => actualizarSync(syncUid, 'error'));
      },
    );
    return () => {
      unsubscribe();
      appStateSubscription.remove();
    };
  }, [actualizarSync, callbacks, syncService, syncUid]);

  const recargar = useCallback(
    async (id: number) => {
      dispatch({ type: 'tareas_reemplazadas', tareas: await repo.listar(id) });
    },
    [repo],
  );

  const recargarYSincronizar = useCallback(
    async (id: number) => {
      await recargar(id);
      if (!syncUid || !syncService || AppState.currentState !== 'active')
        return;
      actualizarSync(syncUid, 'pending');
      void syncService
        .flushOutbox(syncUid, callbacks)
        .catch(() => actualizarSync(syncUid, 'error'));
    },
    [actualizarSync, callbacks, recargar, syncService, syncUid],
  );

  const importarTareas = useCallback(async () => {
    if (usuarioId === null) {
      setImportStatus('error');
      setImportError(MENSAJE_ERROR_IMPORTACION);
      return;
    }
    const id = usuarioId;
    setImportStatus('loading');
    setImportCount(0);
    setImportError(null);

    let count: number;
    try {
      count = await importService.importarTareasExternas(id);
    } catch {
      setImportStatus('error');
      setImportError(MENSAJE_ERROR_IMPORTACION);
      return;
    }

    setImportCount(count);
    setImportStatus('success');
    try {
      await recargarYSincronizar(id);
    } catch {
      setImportError(
        'La importación quedó guardada, pero no se pudo actualizar la lista.',
      );
    }
  }, [importService, recargarYSincronizar, usuarioId]);

  const sincronizar = useCallback(async () => {
    if (!syncUid || !syncService) return;
    actualizarSync(syncUid, 'pending');
    try {
      await syncService.flushOutbox(syncUid, callbacks);
    } catch {
      actualizarSync(syncUid, 'error');
    }
  }, [actualizarSync, callbacks, syncService, syncUid]);

  const crear = useCallback(
    async (datos: TaskInput, captura: TaskCaptura) => {
      const id = requerirSesion(usuarioId);
      const resultado = await crearTarea(repo, id, datos, captura);
      if (resultado.ok) {
        await recargarYSincronizar(id);
      }
      return resultado;
    },
    [recargarYSincronizar, repo, usuarioId],
  );

  const editar = useCallback(
    async (tareaId: number, datos: TaskInput) => {
      const id = requerirSesion(usuarioId);
      const resultado = await editarTarea(repo, id, tareaId, datos);
      if (resultado.ok) {
        await recargarYSincronizar(id);
      }
      return resultado;
    },
    [recargarYSincronizar, repo, usuarioId],
  );

  const cambiarCompletada = useCallback(
    async (tareaId: number, completada: boolean) => {
      const id = requerirSesion(usuarioId);
      await repo.cambiarCompletada(id, tareaId, completada);
      await recargarYSincronizar(id);
    },
    [recargarYSincronizar, repo, usuarioId],
  );

  const eliminar = useCallback(
    async (tareaId: number) => {
      const id = requerirSesion(usuarioId);
      await repo.eliminar(id, tareaId);
      await recargarYSincronizar(id);
    },
    [recargarYSincronizar, repo, usuarioId],
  );

  const syncStatus: SyncStatus = !syncUid
    ? 'idle'
    : syncView?.uid === syncUid
      ? syncView.status
      : syncService
        ? 'pending'
        : 'error';
  const syncError =
    syncUid && !syncService
      ? 'No se pudo configurar la conexión Firebase.'
      : syncView?.uid === syncUid
        ? syncView.error
        : null;
  const value = useMemo(
    () => ({
      tareas,
      crear,
      editar,
      cambiarCompletada,
      eliminar,
      sincronizar,
      syncStatus,
      syncError,
      importStatus,
      importCount,
      importError,
      importarTareas,
    }),
    [
      tareas,
      crear,
      editar,
      cambiarCompletada,
      eliminar,
      sincronizar,
      syncStatus,
      syncError,
      importStatus,
      importCount,
      importError,
      importarTareas,
    ],
  );

  return (
    <TasksContext.Provider value={value}>{children}</TasksContext.Provider>
  );
}

export function useTasks(): TasksContextValue {
  const value = useContext(TasksContext);
  if (!value) {
    throw new Error('useTasks debe usarse dentro de TasksProvider');
  }
  return value;
}
