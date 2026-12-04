export type Session = { token: string; user: { id: number; name: string; role: string }; aiEnabled: boolean };

export const store = {
  get<T>(k: string): T | null {
    try { return JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { return null; }
  },
  set(k: string, v: unknown) {
    try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: session-only */ }
  },
};

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const s = store.get<Session>('session');
  const res = await fetch(`/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(s ? { authorization: `Bearer ${s.token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/login') window.dispatchEvent(new Event('logout'));
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data;
}

export const fmtMoney = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
export const fmtDate = (d: string) => new Date(d).toLocaleString('hi-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
