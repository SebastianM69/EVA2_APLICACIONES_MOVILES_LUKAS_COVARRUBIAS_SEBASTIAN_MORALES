import { obtenerTareasExternas } from './external-task-client';
import type { TaskSyncRepository } from './tasks-repository';

export function crearImportService(
  repository: Pick<TaskSyncRepository, 'importarExternas'>,
  cargarTareas: typeof obtenerTareasExternas = obtenerTareasExternas,
) {
  return {
    async importarTareasExternas(usuarioId: number): Promise<number> {
      const tareas = await cargarTareas();
      return repository.importarExternas(usuarioId, tareas);
    },
  };
}
