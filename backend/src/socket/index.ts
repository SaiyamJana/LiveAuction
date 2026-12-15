import type { Server as HttpServer } from "node:http";
import { parseCookie } from "cookie";
import { Server, type Socket } from "socket.io";
import { User } from "../models/index.js";
import * as live from "../services/liveAuction.js";
import { ApiError } from "../utils/ApiError.js";
import { AUTH_COOKIE_NAME, verifyAuthToken } from "../utils/jwt.js";

let io: Server | undefined;
const room = (tid: string) => `auction:${tid}`;

export async function broadcast(tid: string) {
  io?.to(room(tid)).emit("auction:state", await live.getState(tid));
}
const count = (tid: string) => io?.to(room(tid)).emit("auction:members", io.sockets.adapter.rooms.get(room(tid))?.size ?? 0);

// Re-checked on every event, so logout or password reset takes effect at once.
async function userId(socket: Socket) {
  const token = parseCookie(socket.handshake.headers.cookie ?? "")[AUTH_COOKIE_NAME];
  const p = token ? verifyAuthToken(token) : null;
  if (!p) return undefined;
  const u = await User.findById(p.userId).select("tokenVersion").lean();
  return u && u.tokenVersion === p.tokenVersion ? p.userId : undefined;
}

export function initSocket(server: HttpServer) {
  io = new Server(server, { cors: { origin: process.env.FRONTEND_URL, credentials: true },
    allowRequest: (req, cb) => cb(null, !req.headers.origin || req.headers.origin === process.env.FRONTEND_URL) });

  io.on("connection", (socket) => {
    let last = 0;
    const on = (event: string, run: (d: any, uid?: string) => Promise<object | void>) =>
      socket.on(event, async (data: any, ack?: (r: object) => void) => {
        try {
          const extra = await run(data ?? {}, await userId(socket));
          ack?.({ ok: true, ...extra });
        } catch (e) {
          if (!(e instanceof ApiError)) console.error(event, e);
          ack?.({ ok: false, message: e instanceof ApiError ? e.message : "Something went wrong" });
        }
      });
    const organizer = async (tid: string, uid?: string) => {
      if (!uid || !(await live.access(tid, uid)).organizer) throw new ApiError(403, "Organizer only");
    };

    on("auction:join", async ({ tournamentId }, uid) => {
      const me = await live.access(String(tournamentId), uid);
      const state = await live.getState(String(tournamentId));
      await socket.join(room(tournamentId));
      count(tournamentId);
      return { state, me };
    });
    on("auction:nextPlayer", async ({ tournamentId }, uid) => {
      await organizer(String(tournamentId), uid);
      await live.nextPlayer(String(tournamentId));
      await broadcast(tournamentId);
    });
    on("auction:bid", async ({ tournamentId, playerId }, uid) => {
      if (Date.now() - last < 500) throw new ApiError(429, "Slow down");
      last = Date.now();
      if (!uid) throw new ApiError(401, "Log in to bid");
      await live.placeBid(String(tournamentId), uid, String(playerId));
      io?.to(room(tournamentId)).emit("bid:placed", { playerId });
      await broadcast(tournamentId);
    });
    on("auction:finalize", async ({ tournamentId, playerId, result }, uid) => {
      await organizer(String(tournamentId), uid);
      if (result !== "sold" && result !== "unsold") throw new ApiError(400, "Invalid result");
      await live.finalize(String(tournamentId), String(playerId), result);
      io?.to(room(tournamentId)).emit(`player:${result}`, { playerId });
      await broadcast(tournamentId);
    });
    socket.on("disconnecting", () => {
      const rooms = [...socket.rooms].filter((r) => r.startsWith("auction:"));
      setImmediate(() => rooms.forEach((r) => count(r.slice(8))));
    });
  });
}
