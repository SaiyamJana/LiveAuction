import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import type { Socket } from "socket.io";
import * as live from "../services/liveAuction.js";
import { readCtx, setLiveEmitter, toState } from "../services/liveContext.js";
import { ApiError } from "../utils/ApiError.js";
import { AUTH_COOKIE_NAME } from "../utils/jwt.js";
import { authenticateToken } from "../utils/sessionCache.js";
import type { SessionUser } from "../utils/sessionCache.js";
import { parseCookie } from "cookie";

let io: Server | undefined;
const room = (tid: string) => `auction:${tid}`;
const isId = (v: unknown): v is string => typeof v === "string" && /^[a-fA-F0-9]{24}$/.test(v);

// Viewer count: many joins/leaves in a burst produce one message per second per auction.
const countTimers = new Map<string, NodeJS.Timeout>();
function scheduleCount(tid: string) {
  if (countTimers.has(tid)) return;
  countTimers.set(tid, setTimeout(() => {
    countTimers.delete(tid);
    io?.to(room(tid)).emit("auction:members", io.sockets.adapter.rooms.get(room(tid))?.size ?? 0);
  }, 1000));
}

const TIMING = process.env.AUCTION_TIMING === "1";

interface Ack { (r: Record<string, unknown>): void }

export function initSocket(server: HttpServer) {
  const origin = process.env.FRONTEND_URL;
  io = new Server(server, {
    cors: { origin, credentials: true },
    allowRequest: (req, cb) => cb(null, !req.headers.origin || req.headers.origin === origin),
    // Events are a few hundred bytes: compression costs more CPU than it saves bytes.
    perMessageDeflate: false,
    httpCompression: false,
    maxHttpBufferSize: 16 * 1024,
    pingInterval: 20_000,
    pingTimeout: 20_000,
    connectTimeout: 10_000,
  });
  setLiveEmitter((tid, event, payload) => { io?.to(room(tid)).emit(event, payload); });

  io.on("connection", (socket: Socket) => {
    // The cookie is read once per connection. The token is re-verified (signature, expiry AND
    // tokenVersion) on every event, against a session cache that every logout / password reset busts.
    const token = parseCookie(socket.handshake.headers.cookie ?? "")[AUTH_COOKIE_NAME];
    const user = (): Promise<SessionUser | null> => authenticateToken(token);

    // Per-connection flood guard (a captain mashing the button stays far below this).
    let windowStart = Date.now();
    let inWindow = 0;
    const flooded = () => {
      const now = Date.now();
      if (now - windowStart > 1000) { windowStart = now; inWindow = 0; }
      return ++inWindow > 20;
    };

    const on = (event: string, run: (data: Record<string, unknown>, u: SessionUser | null) => Promise<Record<string, unknown> | void>) =>
      socket.on(event, async (data: unknown, ack?: Ack) => {
        const reply: Ack = typeof ack === "function" ? ack : () => undefined;
        try {
          if (flooded()) throw new ApiError(429, "Slow down");
          const payload = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
          const started = performance.now();
          const result = await run(payload, await user());
          // Set AUCTION_TIMING=1 to log server-side handling time per event (no payloads, no identities).
          if (TIMING) console.log(`[timing] ${event} ${(performance.now() - started).toFixed(1)}ms`);
          reply({ ok: true, ...result });
        } catch (e) {
          if (!(e instanceof ApiError)) console.error(event, (e as Error).name);
          reply({ ok: false, message: e instanceof ApiError ? e.message : "Something went wrong", code: e instanceof ApiError ? e.code : undefined });
        }
      });

    const tournamentOf = (d: Record<string, unknown>) => {
      if (!isId(d.tournamentId)) throw new ApiError(404, "Tournament not found");
      return d.tournamentId.toLowerCase();
    };
    // Organizer-only: identity comes from the verified session, the role from the tournament itself.
    const organizer = async (d: Record<string, unknown>, u: SessionUser | null) => {
      const tid = tournamentOf(d);
      if (!u || !(await live.access(tid, u.id)).organizer) throw new ApiError(403, "Organizer only");
      return { tid, actor: { id: u.id, name: u.username } };
    };

    on("auction:join", async (d, u) => {
      const tid = tournamentOf(d);
      const { organizer: isOrg, teamId, ctx } = await live.access(tid, u?.id);
      // Join and snapshot with no await in between: no event can fall into the gap.
      await socket.join(room(tid));
      scheduleCount(tid);
      return { state: toState(ctx), me: { organizer: isOrg, teamId } };
    });

    // Explicit recovery: a client that notices a gap in versions asks for the full state again.
    on("auction:sync", async (d) => {
      const tid = tournamentOf(d);
      return { state: toState(await readCtx(tid)) };
    });

    on("auction:bid", async (d, u) => {
      const tid = tournamentOf(d);
      if (!u) throw new ApiError(401, "Log in to bid");
      const { playerId, version, requestId } = d;
      if (!isId(playerId) || typeof version !== "number" || !Number.isInteger(version) || version < 0
        || typeof requestId !== "string" || requestId.length < 8 || requestId.length > 64) {
        throw new ApiError(400, "Invalid bid");
      }
      const r = await live.placeBid(tid, u.id, { playerId, version, requestId });
      return { v: r.v, duplicate: r.duplicate ?? false };
    });

    on("auction:nextPlayer", async (d, u) => { await live.nextPlayer((await organizer(d, u)).tid); });
    on("auction:finalize", async (d, u) => {
      const { tid, actor } = await organizer(d, u);
      if (d.result !== "sold" && d.result !== "unsold") throw new ApiError(400, "Invalid result");
      if (!isId(d.playerId)) throw new ApiError(400, "Invalid player");
      const version = typeof d.version === "number" && Number.isInteger(d.version) ? d.version : undefined;
      await live.finalize(tid, d.playerId, d.result, actor, version);
    });
    on("auction:pause", async (d, u) => { const { tid, actor } = await organizer(d, u); await live.toggleRun(tid, "paused", actor); });
    on("auction:resume", async (d, u) => { const { tid, actor } = await organizer(d, u); await live.toggleRun(tid, "live", actor); });
    on("auction:restartTimer", async (d, u) => { const { tid, actor } = await organizer(d, u); await live.restartTimer(tid, actor); });

    socket.on("disconnecting", () => {
      for (const r of socket.rooms) if (r.startsWith("auction:")) scheduleCount(r.slice(8));
    });
  });
}
