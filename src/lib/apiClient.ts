const SESSION_TOKEN_KEY = 'pf_session_token';

export function getSessionToken(): string | null {
  try {
    return localStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setSessionToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {
    // Ignora falha de storage
  }
}

export async function callAuthApi(payload: {
  mode: 'login' | 'register';
  username: string;
  password: string;
}): Promise<{ ok: boolean; status: number; data?: any; error?: string }> {
  try {
    const res = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return { ok: false, status: res.status, error: 'API_UNAVAILABLE' };
    }

    const json = await res.json();
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: json?.error || 'Falha na autenticação.',
      };
    }

    if (json?.token) {
      setSessionToken(json.token);
    }

    return { ok: true, status: res.status, data: json };
  } catch {
    return { ok: false, status: 0, error: 'API_UNAVAILABLE' };
  }
}

export async function callDataApi(options: {
  method: 'GET' | 'POST';
  scope?: 'all' | 'finance' | 'notes';
  body?: Record<string, any>;
}): Promise<{ ok: boolean; status: number; data?: any; error?: string }> {
  const token = getSessionToken();
  if (!token) {
    return { ok: false, status: 401, error: 'NO_TOKEN' };
  }

  try {
    const query = options.scope ? `?scope=${encodeURIComponent(options.scope)}` : '';
    const res = await fetch(`/api/data${query}`, {
      method: options.method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: options.method === 'POST' ? JSON.stringify(options.body || {}) : undefined,
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return { ok: false, status: res.status, error: 'API_UNAVAILABLE' };
    }

    const json = await res.json();
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: json?.error || 'Erro ao acessar API de dados.',
      };
    }

    return { ok: true, status: res.status, data: json };
  } catch {
    return { ok: false, status: 0, error: 'API_UNAVAILABLE' };
  }
}
