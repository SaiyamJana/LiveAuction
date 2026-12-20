import mongoose, { Types } from "mongoose";
import { Auction, Bid, Player, PlayerRegistration, Team, Tournament } from "../models/index.js";
import type { AuctionStatus } from "../types/enums.js";
import { ApiError } from "../utils/ApiError.js";
import { writeAudit, writeAuditQuiet } from "./auctionAudit.js";
import type { Actor } from "./auctionAudit.js";
import {
  emitLive, getCtx, invalidateLive, nextBidOf, pushBid, pushSold, readCtx, rememberRid, statusEvent,
  toState, versionFilter, withLock,
} from "./liveContext.js";
import type { Ctx, LiveState } from "./liveContext.js";

export { withLock } from "./liveContext.js";

const STALE = "STALE";

// ---- access -------------------------------------------------------------------------------------
// Who is this user in this tournament? Served from the in-memory copy: no database round trip.
export async function access(tid: string, userId?: string) {
  let c: Ctx;
  try {
    c = await readCtx(tid);
  } catch (e) {
    // Do not reveal that a private tournament exists (or has no auction yet) to outsiders.
    if (e instanceof ApiError && e.message === "Auction not found" && mongoose.isValidObjectId(tid)) {
      const t = await Tournament.findById(tid).select("organizer_id visibility status").lean();
      const member = !!t && !!userId && String(t.organizer_id) === userId;
      if (!t || (!member && (t.visibility !== "public" || t.status === "draft"))) throw new ApiError(404, "Tournament not found");
    }
    throw e;
  }
  const teamId = userId ? c.byCaptain.get(userId) ?? null : null;
  const organizer = !!userId && c.organizerId === userId;
  if (!organizer && !teamId && (c.visibility !== "public" || c.tstatus === "draft")) throw new ApiError(404, "Tournament not found");
  return { organizer, teamId, ctx: c };
}

// Synchronous snapshot of the current state (callers hold a fresh Ctx from access()).
export const snapshot = (c: Ctx): LiveState => toState(c);

export async function fullState(tid: string): Promise<LiveState> {
  return toState(await readCtx(tid));
}

// ---- bidding ------------------------------------------------------------------------------------
export interface BidInput { playerId: string; version: number; requestId: string }

function persistBid(tid: string, playerId: string, teamId: string, amount: number, seq: number, at: Date, attempt = 0): void {
  // Durable bid log. Idempotent (unique tournament+player+seq), retried, and also reconciled when the lot closes.
  Bid.updateOne({ tournamentId: tid, playerId, seq }, { $setOnInsert: { teamId, amount, createdAt: at } }, { upsert: true, timestamps: false })
    .exec()
    .catch((err: unknown) => {
      if (attempt < 3) setTimeout(() => persistBid(tid, playerId, teamId, amount, seq, at, attempt + 1), 250 * 2 ** attempt).unref();
      else console.error("bid log write failed:", (err as Error).name);
    });
}

async function resync(tid: string): Promise<never> {
  // The database moved on without us (another instance or a missed refresh): rebuild and tell everyone.
  invalidateLive(tid);
  try {
    emitLive(tid, "auction:state", toState(await getCtx(tid)));
  } catch { /* the auction vanished; nothing to broadcast */ }
  throw new ApiError(409, "The auction changed. Review the latest bid and try again.", undefined, STALE);
}

// Exactly one bid wins a given auction version. The check is a compare-and-set on the database
// document, so it holds even across processes. A request that observed an older version is
// REJECTED, never retried against newer state.
export function placeBid(tid: string, userId: string, input: BidInput): Promise<{ v: number; duplicate?: boolean }> {
  return withLock(tid, async () => {
    const c = await getCtx(tid);

    const teamId = c.byCaptain.get(userId);
    if (!teamId) throw new ApiError(403, "Only a team captain can bid");

    // A network retry of a bid that was already accepted must not fail or be applied twice.
    const done = c.rids.get(input.requestId);
    if (done !== undefined) return { v: done, duplicate: true };

    if (c.status !== "live") throw new ApiError(409, "Auction is not live", undefined, "NOT_LIVE");
    if (!c.player || c.player.id !== input.playerId) throw new ApiError(409, "That player is no longer on the block", undefined, STALE);
    if (input.version !== c.v) throw new ApiError(409, "Another bid was accepted first. Review the new price and bid again.", undefined, STALE);
    if (c.teamId === teamId) throw new ApiError(409, "Your team is already leading", undefined, "LEADING");

    const now = Date.now();
    if (c.endsAt === null || c.endsAt <= now) throw new ApiError(409, "Bidding time is over", undefined, "TIME_OVER");

    const team = c.teams.get(teamId)!;
    if (team.squad >= c.maxPlayers) throw new ApiError(409, "Your squad is full");
    const amount = nextBidOf(c);
    if (team.purse < amount) throw new ApiError(409, "Insufficient purse");

    const seq = c.v + 1;
    const endsAt = now + c.timer * 1000;
    const result = await Auction.updateOne(
      { tournamentId: tid, status: "live", currentPlayerId: c.player.id, version: versionFilter(c.v), currentBidsEndAt: { $gt: new Date(now) } },
      {
        $set: { currentAmount: amount, currentTeamId: teamId, currentBidsEndAt: new Date(endsAt) },
        $inc: { version: 1 },
        $push: { recentBids: { $each: [{ seq, teamId: new Types.ObjectId(teamId), amount, rid: input.requestId, at: new Date(now) }], $slice: -15 } },
      }
    );
    if (result.matchedCount === 0) return resync(tid);

    c.v = seq; c.amount = amount; c.teamId = teamId; c.endsAt = endsAt;
    const bid = { id: `${c.player.id}:${seq}`, team: team.name, amount };
    pushBid(c, bid);
    rememberRid(c, input.requestId, seq);
    emitLive(tid, "bid:accepted", { v: seq, amount, nextBid: nextBidOf(c), teamId, endsAt, serverNow: now, bid });
    persistBid(tid, c.player.id, teamId, amount, seq, new Date(now));
    return { v: seq };
  });
}

// ---- lot lifecycle (organizer) --------------------------------------------------------------------
export function nextPlayer(tid: string): Promise<void> {
  return withLock(tid, async () => {
    const c = await getCtx(tid);
    if (c.status !== "live") throw new ApiError(409, "Auction is not live");
    if (c.player) throw new ApiError(409, "A player is already on the block");
    const p = await Player.findOne({ tournamentId: tid, status: "pending", userId: { $nin: c.captainIds }, lotNumber: { $gt: c.currentOrder } })
      .sort({ lotNumber: 1 }).select("displayName lotNumber registrationId").lean();
    if (!p || p.lotNumber === undefined) throw new ApiError(409, "No pending players left");

    const endsAt = Date.now() + c.timer * 1000;
    const [r, reg] = await Promise.all([
      Auction.updateOne(
        { tournamentId: tid, status: "live", currentPlayerId: null, currentOrder: c.currentOrder, version: versionFilter(c.v) },
        { $set: { currentPlayerId: p._id, currentOrder: p.lotNumber, currentAmount: c.basePrice, currentTeamId: null, currentBidsEndAt: new Date(endsAt), bidRemainingMs: null, recentBids: [] }, $inc: { version: 1 } }
      ),
      PlayerRegistration.findById(p.registrationId).select("accountType").lean(),
    ]);
    if (r.matchedCount === 0) return resync(tid);

    c.v += 1; c.currentOrder = p.lotNumber; c.amount = c.basePrice; c.teamId = null; c.endsAt = endsAt; c.pausedMs = null;
    c.bids = []; c.rids.clear(); c.remaining = Math.max(0, c.remaining - 1);
    c.player = { id: String(p._id), name: p.displayName, lot: p.lotNumber, accountType: reg?.accountType?.type ?? null, verified: !!reg?.accountType?.isVerified };
    emitLive(tid, "lot:started", { v: c.v, player: c.player, amount: c.amount, nextBid: nextBidOf(c), endsAt, serverNow: Date.now(), remaining: c.remaining });
  });
}

export function finalize(tid: string, playerId: string, result: "sold" | "unsold", actor: Actor, expectedVersion?: number): Promise<void> {
  return withLock(tid, async () => {
    const c = await getCtx(tid);
    if (expectedVersion !== undefined && expectedVersion !== c.v) {
      throw new ApiError(409, "A new bid arrived. Review the lot and mark it again.", undefined, STALE);
    }
    if (!c.player || c.player.id !== playerId) throw new ApiError(409, "This lot is already closed or the auction is not live");
    const name = c.player.name;
    const out: { teamId: string | null; price: number } = { teamId: null, price: 0 };

    try {
      await mongoose.connection.transaction(async (session) => {
        const a = await Auction.findOneAndUpdate(
          { tournamentId: tid, status: "live", currentPlayerId: playerId, version: versionFilter(c.v) },
          { $set: { currentPlayerId: null, currentTeamId: null, currentAmount: 0, currentBidsEndAt: null, bidRemainingMs: null, recentBids: [] }, $inc: { version: 1 } },
          { session, new: false }
        ).lean();
        if (!a) throw new ApiError(409, "This lot is already closed or the auction is not live", undefined, STALE);
        if ((result === "sold") !== !!a.currentTeamId) throw new ApiError(409, a.currentTeamId ? "This player has a bid: mark as sold" : "No bids: mark as unsold");

        if (result === "sold") {
          const r = await Team.updateOne(
            { _id: a.currentTeamId, tournamentId: tid, "purse.current": { $gte: a.currentAmount }, squadCount: { $lt: c.maxPlayers } },
            { $inc: { "purse.current": -a.currentAmount, squadCount: 1 } }, { session }
          );
          if (!r.modifiedCount) throw new ApiError(409, "Team lacks purse or squad space");
        }
        const p = await Player.updateOne({ _id: playerId, tournamentId: tid, status: "pending" },
          { $set: result === "sold" ? { status: "sold", teamId: a.currentTeamId, soldPrice: a.currentAmount } : { status: "unsold" } }, { session });
        if (!p.modifiedCount) throw new ApiError(409, "Player is not pending");

        // Make sure every accepted bid of this lot is in the durable bid log (normally already there).
        const recent = a.recentBids ?? [];
        if (recent.length) {
          await Bid.bulkWrite(
            recent.map((b) => ({ updateOne: { filter: { tournamentId: tid, playerId, seq: b.seq }, update: { $setOnInsert: { teamId: b.teamId, amount: b.amount, createdAt: b.at } }, upsert: true } })),
            { session, timestamps: false }
          );
        }
        out.teamId = a.currentTeamId ? String(a.currentTeamId) : null;
        out.price = a.currentAmount;
        await writeAudit({
          tournamentId: tid, actor, op: "lot_closed",
          summary: result === "sold" ? `Marked ${name} sold to ${c.teams.get(out.teamId ?? "")?.name ?? "a team"} for ${out.price}` : `Marked ${name} unsold`,
          details: { playerId, result, teamId: out.teamId, price: out.price, version: c.v },
        }, session);
      });
    } catch (e) {
      invalidateLive(tid);
      throw e;
    }

    c.v += 1; c.player = null; c.amount = 0; c.teamId = null; c.endsAt = null; c.pausedMs = null; c.bids = []; c.rids.clear();
    let team: { id: string; purse: number; squad: number } | undefined;
    let sold: { id: string; name: string; teamId: string; price: number } | undefined;
    if (result === "sold" && out.teamId) {
      const t = c.teams.get(out.teamId);
      if (t) { t.purse -= out.price; t.squad += 1; team = { id: t.id, purse: t.purse, squad: t.squad }; }
      sold = { id: playerId, name, teamId: out.teamId, price: out.price };
      pushSold(c, sold);
    } else {
      c.unsold.unshift({ id: playerId, name });
    }
    emitLive(tid, "lot:closed", { v: c.v, result, playerId, name, sold, team, remaining: c.remaining, nextBid: 0, serverNow: Date.now() });
  });
}

// ---- pause / resume / restart timer ---------------------------------------------------------------
// Fast path for live <-> paused: one conditional write that keeps the exact remaining milliseconds.
// Must be called while holding the tournament lock. Returns false when the current status does not
// fit (the caller then falls back to the general state machine).
export async function toggleRunLocked(tid: string, target: "paused" | "live", actor: Actor): Promise<boolean> {
  let c: Ctx;
  try { c = await getCtx(tid); } catch (e) { if (e instanceof ApiError && e.statusCode === 404) return false; throw e; }
  const from: AuctionStatus = target === "paused" ? "live" : "paused";
  if (c.status !== from) return false;
  if (target === "live" && c.tstatus !== "auction") throw new ApiError(409, "The tournament is no longer in the auction phase");

  const now = Date.now();
  let set: Record<string, unknown>;
  let endsAt: number | null = null;
  let pausedMs: number | null = null;
  if (target === "paused") {
    pausedMs = c.endsAt !== null ? Math.max(0, c.endsAt - now) : null;
    set = { status: "paused", bidRemainingMs: pausedMs, currentBidsEndAt: null };
  } else {
    endsAt = c.pausedMs !== null ? now + c.pausedMs : null;
    set = { status: "live", currentBidsEndAt: endsAt === null ? null : new Date(endsAt), bidRemainingMs: null };
  }
  const r = await Auction.updateOne({ tournamentId: tid, status: from, version: versionFilter(c.v) }, { $set: set, $inc: { version: 1 } });
  if (r.matchedCount === 0) return resync(tid);

  c.v += 1; c.status = target; c.endsAt = endsAt; c.pausedMs = pausedMs;
  emitLive(tid, "auction:status", statusEvent(c));
  writeAuditQuiet({
    tournamentId: tid, actor, op: "status_change",
    summary: target === "paused" ? `Paused the auction${pausedMs !== null ? ` with ${(pausedMs / 1000).toFixed(1)}s left` : ""}` : "Resumed the auction",
    details: { from, to: target, remainingMs: pausedMs ?? c.pausedMs },
  });
  return true;
}

export function toggleRun(tid: string, target: "paused" | "live", actor: Actor): Promise<void> {
  return withLock(tid, async () => {
    if (!(await toggleRunLocked(tid, target, actor))) {
      throw new ApiError(409, target === "paused" ? "Only a live auction can be paused" : "Only a paused auction can be resumed");
    }
  });
}

// Explicit "give this lot the full timer again". Never happens implicitly on resume.
export function restartTimer(tid: string, actor: Actor): Promise<void> {
  return withLock(tid, async () => {
    const c = await getCtx(tid);
    if ((c.status !== "live" && c.status !== "paused") || !c.player) throw new ApiError(409, "There is no player on the block");
    const now = Date.now();
    const live = c.status === "live";
    const endsAt = live ? now + c.timer * 1000 : null;
    const pausedMs = live ? null : c.timer * 1000;
    const r = await Auction.updateOne(
      { tournamentId: tid, status: c.status, currentPlayerId: c.player.id, version: versionFilter(c.v) },
      { $set: live ? { currentBidsEndAt: new Date(endsAt!) } : { bidRemainingMs: pausedMs }, $inc: { version: 1 } }
    );
    if (r.matchedCount === 0) return resync(tid);
    const before = live ? c.endsAt : c.pausedMs;
    c.v += 1; c.endsAt = endsAt; c.pausedMs = pausedMs;
    emitLive(tid, "auction:status", statusEvent(c));
    writeAuditQuiet({ tournamentId: tid, actor, op: "timer_restart", summary: `Restarted the timer for ${c.player.name} (${c.timer}s)`, details: { playerId: c.player.id, previous: before, timerSeconds: c.timer } });
  });
}
