/** Minimal JSON-over-HTTP helpers shared by the stream and workspace hooks. */

import { UI_USE_API_PATH, type UiUseRequest, type UiVariant } from './protocol.ts';

export async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { headers: { Accept: 'application/json' }, cache: 'no-store', ...init });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    let code: string | undefined;
    try {
      // Default scenario routes answer `{ error: string }`, workspace routes `{ error: { code, message } }`.
      const body = (await res.json()) as { error?: string | { code?: string; message?: string } };
      if (typeof body.error === 'string') message = body.error;
      else {
        if (body.error?.message) message = body.error.message;
        code = body.error?.code;
      }
    } catch {
      // keep status text
    }
    // `code` lets a caller tell one error from another without matching the message.
    throw Object.assign(new Error(message), { code, retryAfterSec: Number(res.headers.get('Retry-After')) || undefined });
  }
  return (await res.json()) as T;
}

export function sendJson<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
  return requestJson<T>(path, {
    method,
    // Every write from the UI is the user's own; the server attributes it to the human.
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Verigraph-Human': '1', ...headers },
    ...(method === 'DELETE' && body === undefined ? {} : { body: JSON.stringify(body ?? {}) }),
  });
}

export function postJson<T>(path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
  return sendJson<T>('POST', path, body, headers);
}

/** Counts a UI feature being shown (`open`) or used (`use`) for the KPI panel; a failure is dropped. */
/** Counts how often a UI variant is opened and used, for the KPI panel. Without a scope it records nothing. */
export function recordUiUse(scope: { projectId: string; investigationId: string } | null, variant: UiVariant, action: UiUseRequest['action']) {
  if (!scope) return;
  const body: UiUseRequest = { projectId: scope.projectId, investigationId: scope.investigationId, variant, action };
  postJson(UI_USE_API_PATH, body).catch(() => {});
}
