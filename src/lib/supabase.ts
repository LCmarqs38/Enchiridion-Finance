const SESSION_TOKEN_KEY = 'pf_session_token';

export function getSessionToken(): string | null {
  try {
    return localStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setSessionToken(token: string | null) {
  try {
    if (token) {
      localStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {}
}

export async function callDataApi(
  method: 'GET' | 'POST',
  body?: unknown
): Promise<{ ok: boolean; status: number; data: any }> {
  const token = getSessionToken();
  if (!token) {
    return { ok: false, status: 401, data: { error: 'NO_TOKEN' } };
  }

  const res = await fetch('/api/data', {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });

  let parsed: any = null;
  try {
    parsed = await res.json();
  } catch {
    parsed = null;
  }

  return { ok: res.ok, status: res.status, data: parsed };
}
