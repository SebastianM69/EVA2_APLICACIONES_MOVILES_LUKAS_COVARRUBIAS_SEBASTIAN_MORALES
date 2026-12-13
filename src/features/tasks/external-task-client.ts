export type ExternalTask = {
  id: number;
  title: string;
  completed: boolean;
};

export const MENSAJE_ERROR_IMPORTACION =
  'No se pudieron importar tareas. Intenta nuevamente.';

const ENDPOINT = 'https://jsonplaceholder.typicode.com/todos?_limit=10';
const TIMEOUT_MS = 10_000;

function esTareaExterna(value: unknown): value is ExternalTask {
  if (!value || typeof value !== 'object') return false;
  const task = value as Record<string, unknown>;
  return (
    typeof task.id === 'number' &&
    Number.isSafeInteger(task.id) &&
    task.id > 0 &&
    typeof task.title === 'string' &&
    task.title.trim().length > 0 &&
    task.title.length <= 100 &&
    typeof task.completed === 'boolean'
  );
}

export async function obtenerTareasExternas(
  fetcher: typeof fetch = fetch,
): Promise<ExternalTask[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetcher(ENDPOINT, { signal: controller.signal });
    if (!response.ok) throw new Error(MENSAJE_ERROR_IMPORTACION);

    const data: unknown = await response.json();
    if (
      !Array.isArray(data) ||
      data.length > 10 ||
      !data.every(esTareaExterna)
    ) {
      throw new Error(MENSAJE_ERROR_IMPORTACION);
    }
    return data;
  } catch {
    throw new Error(MENSAJE_ERROR_IMPORTACION);
  } finally {
    clearTimeout(timeout);
  }
}
