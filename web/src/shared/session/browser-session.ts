// Serialize cookie rotations across tabs; refresh tokens never enter JavaScript storage.
export async function browserSessionFetch(path: string, body: unknown): Promise<Response> {
  const send = () => fetch(path, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-MiniBank-Session': 'browser' },
    body: JSON.stringify(body), cache: 'no-store', redirect: 'error',
    signal: AbortSignal.timeout(8_000),
  });
  return navigator.locks ? navigator.locks.request('minibank-browser-session', send) : send();
}
