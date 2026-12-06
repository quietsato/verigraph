/** Minimal JSON-over-HTTP helpers shared by the stream and workspace hooks. */

export async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { headers: { Accept: 'application/json' }, cache: 'no-store', ...init });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      // Default scenario routes answer `{ error: string }`, workspace routes `{ error: { code, message } }`.
      const body = (await res.json()) as { error?: string | { message?: string } };
      if (typeof body.error === 'string') message = body.error;
      else if (body.error?.message) message = body.error.message;
    } catch {
      // keep status text
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export function sendJson<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  return requestJson<T>(path, {
    method,
    // Every write from the UI is the user's own; the server attributes it to the human.
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Verigraph-Human': '1' },
    ...(method === 'DELETE' && body === undefined ? {} : { body: JSON.stringify(body ?? {}) }),
  });
}

export function postJson<T>(path: string, body?: unknown): Promise<T> {
  return sendJson<T>('POST', path, body);
}
