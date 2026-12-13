import { describe, expect, it, jest } from '@jest/globals';

import type { ExternalTask } from './external-task-client';
import { crearImportService } from './import-service';
import type { TaskSyncRepository } from './tasks-repository';

describe('crearImportService', () => {
  it('persiste el lote validado y devuelve el total nuevo', async () => {
    const tareas: ExternalTask[] = [
      { id: 8, title: 'Tarea externa', completed: true },
    ];
    const importarExternas = jest
      .fn<TaskSyncRepository['importarExternas']>()
      .mockResolvedValue(1);
    const cargarTareas = jest.fn(async () => tareas).mockName('cargarTareas');
    const service = crearImportService({ importarExternas }, cargarTareas);

    await expect(service.importarTareasExternas(42)).resolves.toBe(1);
    expect(importarExternas).toHaveBeenCalledWith(42, tareas);
  });

  it('no modifica la base local si la carga externa falla', async () => {
    const importarExternas = jest.fn<TaskSyncRepository['importarExternas']>();
    const cargarTareas = jest
      .fn(async () => {
        throw new Error('red no disponible');
      })
      .mockName('cargarTareas');
    const service = crearImportService({ importarExternas }, cargarTareas);

    await expect(service.importarTareasExternas(42)).rejects.toThrow(
      'red no disponible',
    );
    expect(importarExternas).not.toHaveBeenCalled();
  });
});
