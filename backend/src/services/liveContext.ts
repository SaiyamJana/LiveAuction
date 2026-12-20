import mongoose from "mongoose";
import type { Types } from "mongoose";
import { Auction, Player, PlayerRegistration, Team, Tournament, User } from "../models/index.js";
import type { AuctionStatus } from "../types/enums.js";
import { ApiError } from "../utils/ApiError.js";

// ------------------------------------------------------------------------------------------------
// In-memory working copy of ONE running auction.
//
// The database stays the source of truth: every accepted change is an atomic conditional write
// (compare-and-set on Auction.version). This copy exists so that a bid needs ONE database round
// trip instead of ~8, and so that a viewer joining needs none. If anything disagrees with the
// database the version check fails, the copy is thrown away and rebuilt.
//
// All mutations of one tournament run one after another (withLock), which also guarantees that
// events are emitted in the same order as the versions they describe.
// ------------------------------------------------------------------------------------------------

export type Rows = { currentPrice: number; increment: number }[];

export const nextAmount = (amount: number, hasBid: boolean, rows: Rows): number =>
  hasBid ? amount + ([...rows].reverse().find((r) => r.currentPrice <= amount) ?? rows[0]).increment : amount;

// Mongo matches a missing field with null, so version 0 must also match documents that predate it.
export const versionFilter = (v: number) => (v === 0 ? { $in: [0, null] } : v);

export interface TeamView { id: string; name: string; code: string; captain: string | null; purse: number; squad: number }
export interface BidView { id: string; team: string; amount: number }
export interface SoldView { id: string; name: string; teamId: string; price: number }
export interface UnsoldView { id: string; name: string }
export interface PlayerView { id: string; name: string; lot: number | null; accountType: string | null; verified: boolean }

// What clients receive on join / sync / after an administrative change.
export interface LiveState {
  v: number;
  status: AuctionStatus;
  serverNow: number;
  endsAt: number | null;
  pausedMs: number | null;
  basePrice: number;
  maxPlayers: number;
  remaining: number;
  player: PlayerView | null;
  amount: number;
  nextBid: number;
  teamId: string | null;
  teams: TeamView[];
  bids: BidView[];
  sold: SoldView[];
  unsold: UnsoldView[];
}

export interface TeamRow extends TeamView { captainUserId: string | null }

export interface Ctx {
  tid: string;
  loadedAt: number;
  touched: number;
  // stable
  tname: string;
  organizerId: string;
  visibility: string;
  tstatus: string;
  maxPlayers: number;
  captainIds: Types.ObjectId[];
  teams: Map<string, TeamRow>;
  byCaptain: Map<string, string>;
  rows: Rows;
  timer: number;
  basePrice: number;
  totalPurse: number;
  // moving
  status: AuctionStatus;
  v: number;
  currentOrder: number;
  player: PlayerView | null;
  amount: number;
  teamId: string | null;
  endsAt: number | null;
  pausedMs: number | null;
  bids: BidView[]; // newest first, at most 15
  rids: Map<string, number>; // request id -> version it produced (idempotent retries)
  remaining: number;
  sold: SoldView[];
  unsold: UnsoldView[];
}

const MAX_BIDS = 15;
const MAX_SOLD = 30;
const MAX_UNSOLD = 200;
const STATIC_MAX_AGE_MS = 60_000;

const ctxs = new Map<string, Ctx>();
const loading = new Map<string, Promise<Ctx>>();
const tails = new Map<string, Promise<unknown>>();

type Emitter = (tid: string, event: string, payload: unknown) => void;
let emitter: Emitter | null = null;
export const setLiveEmitter = (fn: Emitter) => { emitter = fn; };
export const emitLive = (tid: string, event: string, payload: unknown) => emitter?.(tid, event, payload);

// ---- lock ---------------------------------------------------------------------------------------
export function withLock<T>(tid: string, fn: () => Promise<T>): Promise<T> {
  const prev = tails.get(tid) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.then(() => undefined, () => undefined);
  tails.set(tid, tail);
  void tail.then(() => { if (tails.get(tid) === tail) tails.delete(tid); });
  return run;
}

// ---- load ---------------------------------------------------------------------------------------
async function load(tid: string): Promise<Ctx> {
  if (!mongoose.isValidObjectId(tid)) throw new ApiError(404, "Tournament not found");
  const [t, a, teamDocs] = await Promise.all([
    Tournament.findById(tid).select("name organizer_id visibility status teamConfig").lean(),
    Auction.findOne({ tournamentId: tid }).lean(),
    Team.find({ tournamentId: tid }).select("name shortCode purse squadCount captainUserId").lean(),
  ]);
  if (!t) throw new ApiError(404, "Tournament not found");
  if (!a) throw new ApiError(404, "Auction not found");

  const captainIds = teamDocs.map((x) => x.captainUserId).filter((x): x is Types.ObjectId => !!x);
  const curId = a.currentPlayerId ?? null;
  const [users, cur, soldDocs, unsoldDocs, remaining] = await Promise.all([
    captainIds.length ? User.find({ _id: { $in: captainIds } }).select("username").lean() : [],
    curId
      ? Player.findById(curId).select("displayName lotNumber registrationId").lean().then(async (p) => ({
          p, reg: p ? await PlayerRegistration.findById(p.registrationId).select("accountType").lean() : null,
        }))
      : null,
    Player.find({ tournamentId: tid, status: "sold" }).select("displayName teamId soldPrice").sort({ updatedAt: -1 }).limit(MAX_SOLD).lean(),
    Player.find({ tournamentId: tid, status: "unsold" }).select("displayName").sort({ updatedAt: -1 }).limit(MAX_UNSOLD).lean(),
    Player.countDocuments({ tournamentId: tid, status: "pending", userId: { $nin: captainIds }, lotNumber: { $gt: a.currentOrder } }),
  ]);

  const names = new Map(users.map((u) => [String(u._id), u.username]));
  const teams = new Map<string, TeamRow>();
  const byCaptain = new Map<string, string>();
  for (const x of teamDocs) {
    const id = String(x._id);
    const cap = x.captainUserId ? String(x.captainUserId) : null;
    teams.set(id, { id, name: x.name, code: x.shortCode, captain: cap ? names.get(cap) ?? null : null, captainUserId: cap, purse: x.purse.current, squad: x.squadCount ?? 0 });
    if (cap) byCaptain.set(cap, id);
  }

  const tn = (id: unknown) => teams.get(String(id))?.name ?? "";
  const recent = a.recentBids ?? [];
  const bids: BidView[] = [...recent].reverse().map((b) => ({ id: `${curId}:${b.seq}`, team: tn(b.teamId), amount: b.amount }));
  const rids = new Map<string, number>(recent.map((b) => [b.rid, b.seq]));

  return {
    tid, loadedAt: Date.now(), touched: Date.now(),
    tname: t.name, organizerId: String(t.organizer_id), visibility: t.visibility, tstatus: t.status,
    maxPlayers: t.teamConfig?.maxPlayers ?? 0,
    captainIds, teams, byCaptain,
    rows: a.bidIncrement, timer: a.timer, basePrice: a.purseDetails.basePrice, totalPurse: a.purseDetails.totalPurse,
    status: a.status, v: a.version ?? 0, currentOrder: a.currentOrder,
    player: cur?.p ? {
      id: String(cur.p._id), name: cur.p.displayName, lot: cur.p.lotNumber ?? null,
      accountType: cur.reg?.accountType?.type ?? null, verified: !!cur.reg?.accountType?.isVerified,
    } : null,
    amount: a.currentAmount, teamId: a.currentTeamId ? String(a.currentTeamId) : null,
    endsAt: a.currentBidsEndAt ? a.currentBidsEndAt.getTime() : null, pausedMs: a.bidRemainingMs ?? null,
    bids, rids, remaining,
    sold: soldDocs.map((p) => ({ id: String(p._id), name: p.displayName, teamId: String(p.teamId), price: p.soldPrice ?? 0 })),
    unsold: unsoldDocs.map((p) => ({ id: String(p._id), name: p.displayName })),
  };
}

async function loadAndStore(tid: string): Promise<Ctx> {
  const pending = loading.get(tid);
  if (pending) return pending;
  const p = load(tid).then((c) => { ctxs.set(tid, c); return c; }).finally(() => loading.delete(tid));
  loading.set(tid, p);
  return p;
}

// For code that already holds the lock for this tournament.
export async function getCtx(tid: string): Promise<Ctx> {
  const c = ctxs.get(tid) ?? (await loadAndStore(tid));
  c.touched = Date.now();
  return c;
}

// For readers (join / sync). Rebuilds the copy now and then so stable data (tournament status,
// captains) cannot stay stale; the rebuild waits for any change in progress.
export async function readCtx(tid: string): Promise<Ctx> {
  const c = ctxs.get(tid);
  if (c && Date.now() - c.loadedAt < STATIC_MAX_AGE_MS) { c.touched = Date.now(); return c; }
  return withLock(tid, async () => {
    const again = ctxs.get(tid);
    if (again && Date.now() - again.loadedAt < STATIC_MAX_AGE_MS) return again;
    ctxs.delete(tid);
    return getCtx(tid);
  });
}

export const invalidateLive = (tid: string) => { ctxs.delete(tid); };

// ---- views --------------------------------------------------------------------------------------
export const teamViews = (c: Ctx): TeamView[] =>
  [...c.teams.values()].map(({ captainUserId: _ignored, ...t }) => t);

export const nextBidOf = (c: Ctx) => nextAmount(c.amount, !!c.teamId, c.rows);

export function toState(c: Ctx): LiveState {
  return {
    v: c.v, status: c.status, serverNow: Date.now(), endsAt: c.endsAt, pausedMs: c.pausedMs,
    basePrice: c.basePrice, maxPlayers: c.maxPlayers, remaining: c.remaining, player: c.player,
    amount: c.amount, nextBid: nextBidOf(c), teamId: c.teamId,
    // Copies: the working arrays keep changing while a snapshot is still being serialised.
    teams: teamViews(c), bids: [...c.bids], sold: [...c.sold], unsold: [...c.unsold],
  };
}

export const statusEvent = (c: Ctx) => ({
  v: c.v, status: c.status, endsAt: c.endsAt, pausedMs: c.pausedMs, serverNow: Date.now(),
});

export const pushBid = (c: Ctx, b: BidView) => { c.bids.unshift(b); if (c.bids.length > MAX_BIDS) c.bids.length = MAX_BIDS; };
export const rememberRid = (c: Ctx, rid: string, seq: number) => {
  c.rids.set(rid, seq);
  if (c.rids.size > 40) c.rids.delete(c.rids.keys().next().value as string);
};
export const pushSold = (c: Ctx, s: SoldView) => { c.sold.unshift(s); if (c.sold.length > MAX_SOLD) c.sold.length = MAX_SOLD; };

// ---- refresh after administrative / REST changes ---------------------------------------------------
// Rebuilds the copy from the database and tells every viewer. "full" resends the whole state,
// "status" only the clock and status (enough for pause / resume). The Locked variant is for code
// that already holds the tournament lock; refreshLive takes it.
export async function refreshLiveLocked(tid: string, mode: "full" | "status" = "full"): Promise<void> {
  ctxs.delete(tid);
  let c: Ctx;
  try { c = await getCtx(tid); } catch { return; } // the auction is gone; nothing to broadcast
  emitLive(tid, mode === "full" ? "auction:state" : "auction:status", mode === "full" ? toState(c) : statusEvent(c));
}

// ifLoaded: skip when nobody has this auction loaded (nothing cached, so nothing to refresh).
export const refreshLive = (tid: string, mode: "full" | "status" = "full", opts: { ifLoaded?: boolean } = {}) =>
  opts.ifLoaded && !ctxs.has(tid) ? Promise.resolve() : withLock(tid, () => refreshLiveLocked(tid, mode));

// Test hook: install a prepared working copy without touching the database.
export const seedLiveCtx = (c: Ctx) => { ctxs.set(c.tid, c); };

// Forget auctions nobody has touched for a while so memory stays bounded.
setInterval(() => {
  const cutoff = Date.now() - 30 * 60_000;
  for (const [tid, c] of ctxs) if (c.touched < cutoff && !tails.has(tid)) ctxs.delete(tid);
}, 5 * 60_000).unref();
