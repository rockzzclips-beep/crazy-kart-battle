import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, normalizeRoomCode } from '../../shared/protocol';
import { RoomDO, type Env } from './room';

export { RoomDO };

/** Best-effort limit on room creation (per Worker instance). A stronger limit can be added later. */
const createLog = new Map<string, number[]>();
const CREATE_LIMIT = 8;
const CREATE_WINDOW = 10 * 60_000;

function originAllowed(origin: string | null, env: Env): boolean {
  const list = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (list.length === 0) return true;            // not configured: allow everyone (testing only)
  return origin !== null && list.includes(origin);
}

function corsHeaders(origin: string | null, env: Env): HeadersInit {
  if (!origin || !originAllowed(origin, env)) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(data: unknown, status: number, cors: HeadersInit): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...cors } });
}

function randomCode(): string {
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => ROOM_CODE_ALPHABET[b % ROOM_CODE_ALPHABET.length]).join('');
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const cors = corsHeaders(origin, env);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (url.pathname === '/') return new Response('Crazy Kart Battle server is running.', { headers: cors });

    // Create a room
    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      if (origin && !originAllowed(origin, env)) return json({ error: 'Origin not allowed' }, 403, cors);
      const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
      const now = Date.now();
      const recent = (createLog.get(ip) ?? []).filter((t) => now - t < CREATE_WINDOW);
      if (recent.length >= CREATE_LIMIT) return json({ error: 'Too many rooms created. Try again later.' }, 429, cors);
      recent.push(now);
      createLog.set(ip, recent);
      if (createLog.size > 500) createLog.clear();

      for (let attempt = 0; attempt < 6; attempt++) {
        const code = randomCode();
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        const res = await stub.fetch('https://room/init', { method: 'POST', body: JSON.stringify({ code }) });
        if (res.status === 200) return json({ code }, 200, cors);     // 409 = code already used, try another
      }
      return json({ error: 'Could not create a room. Try again.' }, 503, cors);
    }

    // Does this room exist? (used by the Join screen)
    const info = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)$/);
    if (info && request.method === 'GET') {
      const code = normalizeRoomCode(info[1]);
      if (!code) return json({ exists: false }, 200, cors);
      const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
      const res = await stub.fetch('https://room/info');
      return json(await res.json(), 200, cors);
    }

    // WebSocket into a room
    const ws = url.pathname.match(/^\/ws\/([A-Za-z0-9]+)$/);
    if (ws) {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      if (!originAllowed(origin, env)) return new Response('Origin not allowed', { status: 403 });
      const code = normalizeRoomCode(ws[1]);
      if (!code) return new Response('Bad room code', { status: 400 });
      const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
      return stub.fetch(request);
    }

    return new Response('Not found', { status: 404, headers: cors });
  },
} satisfies ExportedHandler<Env>;
