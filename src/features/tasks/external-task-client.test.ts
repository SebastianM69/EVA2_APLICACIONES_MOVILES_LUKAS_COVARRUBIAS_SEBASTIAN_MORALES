import { describe, expect, it, jest } from '@jest/globals';

import {
  MENSAJE_ERROR_IMPORTACION,
  obtenerTareasExternas,
} from './external-task-client';

function respuesta(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('obtenerTareasExternas', () => {
  it('valida el payload y consulta un lote acotado', async () => {
    const tareas = [{ id: 1, title: 'Tarea externa', completed: false }];
    const fetcher = jest
      .fn<typeof fetch>()
      .mockResolvedValue(respuesta(tareas));

    await expect(obtenerTareasExternas(fetcher)).resolves.toEqual(tareas);
    expect(fetcher).toHaveBeenCalledWith(
      'https://jsonplaceholder.typicode.com/todos?_limit=10',
      expect.objectContaining({ signal: expect.anything() }),
    );
  });

  it.each([
    [{ id: '1', title: 'Inválida', completed: false }],
    [{ id: 1, title: '', completed: false }],
    [{ id: 1, title: 'Inválida', completed: 'false' }],
    { id: 1, title: 'No es una lista', completed: false },
  ])('rechaza payload inválido sin devolver tareas', async (payload) => {
    const fetcher = jest
      .fn<typeof fetch>()
      .mockResolvedValue(respuesta(payload));

    await expect(obtenerTareasExternas(fetcher)).rejects.toThrow(
      MENSAJE_ERROR_IMPORTACION,
    );
  });

  it('rechaza más de diez registros para respetar el límite de descarga', async () => {
    const tareas = Array.from({ length: 11 }, (_, index) => ({
      id: index + 1,
      title: `Tarea ${index + 1}`,
      completed: false,
    }));
    const fetcher = jest
      .fn<typeof fetch>()
      .mockResolvedValue(respuesta(tareas));

    await expect(obtenerTareasExternas(fetcher)).rejects.toThrow(
      MENSAJE_ERROR_IMPORTACION,
    );
  });

  it('rechaza respuestas HTTP no exitosas', async () => {
    const fetcher = jest
      .fn<typeof fetch>()
      .mockResolvedValue(respuesta({ message: 'unavailable' }, 503));

    await expect(obtenerTareasExternas(fetcher)).rejects.toThrow(
      MENSAJE_ERROR_IMPORTACION,
    );
  });

  it('cancela solicitudes que exceden diez segundos', async () => {
    jest.useFakeTimers();
    try {
      const fetcher = jest.fn<typeof fetch>();
      fetcher.mockImplementation(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new Error('aborted')),
            );
          }),
      );
      const request = obtenerTareasExternas(fetcher);
      const assertion = expect(request).rejects.toThrow(
        MENSAJE_ERROR_IMPORTACION,
      );

      await jest.advanceTimersByTimeAsync(10_000);
      await assertion;
      expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
});
