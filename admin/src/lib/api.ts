import type { ApiError } from '@ki-firma/shared';

export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiError,
  ) {
    super(body.message);
  }
}

const NETWORK_ERROR: ApiError = {
  error: 'network',
  message: 'Keine Verbindung zum Server. Prüfe das Netzwerk und versuche es erneut.',
};

/** JSON request against the own origin; throws RequestError with a German message. */
export async function api<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? null : JSON.stringify(body),
    });
  } catch {
    throw new RequestError(0, NETWORK_ERROR);
  }
  if (res.status === 204) return undefined as T;
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // non-JSON (e.g. proxy error page)
  }
  if (!res.ok) {
    const err =
      data && typeof data === 'object' && 'message' in data
        ? (data as ApiError)
        : {
            error: `http_${res.status}`,
            message: `Der Server antwortet mit Fehler ${res.status}.`,
          };
    if (res.status === 401 && path !== '/api/login') {
      // Admin session expired (30 min idle): the app shows the login form.
      window.dispatchEvent(new Event('admin-session-ended'));
    }
    throw new RequestError(res.status, err);
  }
  return data as T;
}
