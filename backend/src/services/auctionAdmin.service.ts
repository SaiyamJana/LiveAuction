import { randomInt } from "node:crypto";
import { Types } from "mongoose";
import { Auction, AuctionAudit, Player, Team } from "../models/index.js";
import type { TournamentDoc } from "../middleware/tournamentAccess.js";
import { ApiError } from "../utils/ApiError.js";
import { planMoves } from "../utils/movePlanner.js";
import type { PlanPlayer, PlanTeam } from "../utils/movePlanner.js";
import type { AuctionConfigBody, AuctionOrderBody, HistoryQuery, MovesBody } from "../validators/auction.validators.js";
import { writeAudit } from "./auctionAudit.js";
import type { Actor } from "./auctionAudit.js";
import { assertTournamentOpen, inTransaction, RUNNING } from "./auctionCommon.js";
import type { AuctionDoc } from "./auctionCommon.js";
import { eligibleFilter } from "./eligibility.js";
import { refreshLiveLocked, versionFilter, withLock } from "./liveContext.js";

const num = (n: number) => n.toLocaleString("en-US");

// ------------------------------------------------------------------------------------------------
// Configuration edits while the auction is live or paused.
// Rules (also shown to the organizer in the response):
//  * Purse: every team keeps what it has already spent. Its remaining purse moves by the change in
//    total purse. Refused if any team (or the team leading the current lot) would not cover it.
//  * Base price: a lot that already has a bid keeps its price. A lot with no bid yet opens at the new base.
//  * Increments: apply from the very next bid.
//  * Timer: "keep" leaves the running countdown alone, "restart" gives the lot on the block the full new timer.
//  * Mode / timeline: stored; the saved lot order is untouched (use the order panel to reorder).
// ------------------------------------------------------------------------------------------------
export async function saveLiveConfig(t: TournamentDoc, body: AuctionConfigBody, actor: Actor): Promise<string[]> {
  assertTournamentOpen(t.status);
  const tid = String(t._id);
  const effects: string[] = [];

  await withLock(tid, async () => {
    await inTransaction(async (session) => {
      effects.length = 0; // the callback can run again after a transient conflict
      const a = await Auction.findOne({ tournamentId: t._id }).session(session).lean<AuctionDoc>();
      if (!a || !RUNNING.includes(a.status)) throw new ApiError(409, `Live configuration can only be edited while the auction is live or paused (it is ${a?.status ?? "missing"})`);
      const teams = await Team.find({ tournamentId: t._id }).select("name purse squadCount").session(session).lean();

      const timeline = body.timeline.map((v) => new Date(v)).sort((x, y) => x.getTime() - y.getTime());
      const delta = body.totalPurse - a.purseDetails.totalPurse;
      if (delta < 0) {
        const short = teams.filter((x) => x.purse.current + delta < 0);
        if (short.length) {
          throw new ApiError(409, "Some teams have already spent too much for a lower purse", short.map((x) => ({
            field: "totalPurse", message: `${x.name} has ${num(x.purse.current)} left; a purse reduced by ${num(-delta)} would leave it at ${num(x.purse.current + delta)}`,
          })));
        }
      }
      const leader = a.currentTeamId ? teams.find((x) => String(x._id) === String(a.currentTeamId)) : undefined;
      if (leader && leader.purse.current + delta < a.currentAmount) {
        throw new ApiError(409, `${leader.name} is leading the current lot at ${num(a.currentAmount)} and could not afford it with this purse`);
      }

      const now = Date.now();
      const onBlock = !!a.currentPlayerId;
      const set: Record<string, unknown> = {
        timeline, purseDetails: { totalPurse: body.totalPurse, basePrice: body.basePrice },
        timer: body.timer, bidIncrement: body.bidIncrement, playerOrder: body.playerOrder,
      };

      if (delta !== 0) {
        effects.push(`Each team's remaining purse ${delta > 0 ? "increased" : "decreased"} by ${num(Math.abs(delta))}. Amounts already spent are unchanged.`);
      }
      if (body.basePrice !== a.purseDetails.basePrice) {
        if (onBlock && !a.currentTeamId) {
          set.currentAmount = body.basePrice;
          effects.push(`The lot on the block has no bid yet, so it now opens at ${num(body.basePrice)}.`);
        } else if (onBlock) {
          effects.push(`The current bid of ${num(a.currentAmount)} is unchanged. The new base price applies from the next lot.`);
        } else {
          effects.push(`The new base price (${num(body.basePrice)}) applies from the next lot.`);
        }
      }
      if (JSON.stringify(body.bidIncrement) !== JSON.stringify(a.bidIncrement)) effects.push("The new bid increments apply from the very next bid.");
      if (body.timer !== a.timer) {
        if (body.timerPolicy === "restart" && onBlock) {
          if (a.status === "live") set.currentBidsEndAt = new Date(now + body.timer * 1000);
          else set.bidRemainingMs = body.timer * 1000;
          effects.push(`The lot on the block was given the full new timer of ${body.timer}s.`);
        } else {
          effects.push(`The countdown that is running is unchanged. Every accepted bid and every new lot now uses ${body.timer}s.`);
        }
      }
      if (body.playerOrder !== a.playerOrder) effects.push("The ordering mode changed. The saved lot order is untouched.");
      if (JSON.stringify(timeline.map((d) => d.getTime())) !== JSON.stringify((a.timeline ?? []).map((d) => new Date(d).getTime()))) effects.push("The auction timeline was updated.");
      if (effects.length === 0) { effects.push("Nothing changed."); return; }

      const r = await Auction.updateOne(
        { _id: a._id, status: { $in: RUNNING }, version: versionFilter(a.version ?? 0) },
        { $set: set, $inc: { version: 1 } }, { session, runValidators: true }
      );
      if (r.matchedCount === 0) throw new ApiError(409, "The auction changed while saving. Refresh and try again.");
      if (delta !== 0) {
        // Pipeline update: new remaining purse = remaining + delta, computed by the database per team.
        await Team.updateMany({ tournamentId: t._id }, [{ $set: { "purse.initial": body.totalPurse, "purse.current": { $add: ["$purse.current", delta] } } }], { session, updatePipeline: true });
      }
      await writeAudit({
        tournamentId: t._id, actor, op: "config_update", summary: effects.join(" "),
        details: {
          timerPolicy: body.timerPolicy ?? "keep",
          before: { totalPurse: a.purseDetails.totalPurse, basePrice: a.purseDetails.basePrice, timer: a.timer, bidIncrement: a.bidIncrement, playerOrder: a.playerOrder, timeline: a.timeline },
          after: { totalPurse: body.totalPurse, basePrice: body.basePrice, timer: body.timer, bidIncrement: body.bidIncrement, playerOrder: body.playerOrder, timeline },
          financial: delta === 0 ? [] : teams.map((x) => ({ teamId: String(x._id), team: x.name, purseBefore: x.purse.current, purseAfter: x.purse.current + delta })),
        },
      }, session);
    });
    await refreshLiveLocked(tid, "full");
  });
  return effects;
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Reorders only the players still waiting. The lot on the block and everyone already processed
// keep their lot numbers, so nothing is duplicated, lost or auctioned twice.
export async function reorderRemaining(t: TournamentDoc, body: AuctionOrderBody, actor: Actor): Promise<void> {
  assertTournamentOpen(t.status);
  const tid = String(t._id);
  await withLock(tid, async () => {
    await inTransaction(async (session) => {
      const a = await Auction.findOneAndUpdate(
        { tournamentId: t._id, status: { $in: RUNNING } },
        { $set: { playerOrder: body.mode }, $inc: { version: 1 } }, { new: true, session }
      ).lean<AuctionDoc>();
      if (!a) throw new ApiError(409, "The lot order of a running auction can only be changed while it is live or paused");

      const base = await eligibleFilter(t._id);
      const waiting = await Player.find({ ...base, $or: [{ lotNumber: { $gt: a.currentOrder } }, { lotNumber: { $exists: false } }] })
        .select("_id displayName").session(session).lean<{ _id: Types.ObjectId; displayName: string }[]>();
      if (waiting.length === 0) throw new ApiError(422, "There are no remaining players to order");
      const ids = waiting.map((p) => String(p._id));

      let ordered: string[];
      if (body.mode === "auto") {
        ordered = shuffle(ids);
      } else {
        ordered = body.playerIds.map((id) => id.toLowerCase());
        const unique = new Set(ordered);
        if (unique.size !== ordered.length) throw new ApiError(400, "The order contains a player more than once");
        const allowed = new Set(ids);
        if (ordered.some((id) => !allowed.has(id))) throw new ApiError(400, "The order contains a player who is not waiting (already auctioned, on the block or withdrawn). Refresh and try again.");
        if (unique.size !== allowed.size) throw new ApiError(400, `The order is missing ${allowed.size - unique.size} waiting player(s). Refresh and try again.`);
      }

      await Player.updateMany({ _id: { $in: ids }, tournamentId: t._id }, { $unset: { lotNumber: 1 } }, { session });
      await Player.bulkWrite(
        ordered.map((id, i) => ({ updateOne: { filter: { _id: id, tournamentId: t._id }, update: { $set: { lotNumber: a.currentOrder + i + 1 } } } })),
        { session }
      );
      const names = new Map(waiting.map((p) => [String(p._id), p.displayName]));
      await writeAudit({
        tournamentId: t._id, actor, op: "order_update",
        summary: `${body.mode === "auto" ? "Shuffled" : "Reordered"} the ${ordered.length} remaining players`,
        details: { mode: body.mode, count: ordered.length, firstUp: ordered.slice(0, 5).map((id) => names.get(id) ?? id), startsAtLot: a.currentOrder + 1 },
      }, session);
    });
    await refreshLiveLocked(tid, "full");
  });
}

// ------------------------------------------------------------------------------------------------
// Roster corrections (transfer / release / assign / change price) - all-or-nothing.
// The sale price is preserved on a transfer. The team documents are changed with conditional
// writes, so two organizers (or a bid and a transfer) can never push a purse below zero.
// ------------------------------------------------------------------------------------------------
export async function applyMoves(t: TournamentDoc, body: MovesBody, actor: Actor) {
  assertTournamentOpen(t.status);
  if (t.status !== "auction") throw new ApiError(409, "Rosters can only be corrected while the tournament is in its auction phase");
  const tid = String(t._id);
  const maxPlayers = t.teamConfig?.maxPlayers ?? 0;
  const summary: { teamId: string; name: string; purseBefore: number; purseAfter: number; squadBefore: number; squadAfter: number }[] = [];

  await withLock(tid, async () => {
    await inTransaction(async (session) => {
      summary.length = 0;
      const a = await Auction.findOne({ tournamentId: t._id }).session(session).lean<AuctionDoc>();
      if (!a || !["live", "paused", "completed"].includes(a.status)) throw new ApiError(409, `Rosters can only be corrected once the auction has started (it is ${a?.status ?? "missing"})`);
      if (body.expectedVersion !== undefined && body.expectedVersion !== (a.version ?? 0)) {
        throw new ApiError(409, "The auction changed since you loaded the rosters. Reload and review before applying.", undefined, "STALE");
      }

      const teamDocs = await Team.find({ tournamentId: t._id }).select("name purse squadCount captainUserId").session(session).lean();
      const teams = new Map<string, PlanTeam>(teamDocs.map((x) => [String(x._id), { id: String(x._id), name: x.name, purse: x.purse.current, squad: x.squadCount ?? 0 }]));
      const captains = new Set(teamDocs.map((x) => (x.captainUserId ? String(x.captainUserId) : "")).filter(Boolean));

      const docs = await Player.find({ _id: { $in: body.moves.map((m) => m.playerId) }, tournamentId: t._id })
        .select("displayName status teamId soldPrice userId lotNumber").session(session).lean();
      const players = new Map<string, PlanPlayer>(docs.map((p) => [String(p._id), {
        id: String(p._id), name: p.displayName, status: p.status, teamId: p.teamId ? String(p.teamId) : null,
        soldPrice: p.soldPrice ?? null, isCaptain: captains.has(String(p.userId)),
      }]));

      const plan = planMoves(body.moves, players, teams, {
        maxPlayers, onBlockPlayerId: a.currentPlayerId ? String(a.currentPlayerId) : null,
        leadingTeamId: a.currentTeamId ? String(a.currentTeamId) : null, leadingAmount: a.currentAmount,
      });
      if (plan.errors.length) {
        throw new ApiError(409, plan.errors[0].message, plan.errors.map((e) => ({ field: e.index >= 0 ? `moves.${e.index}` : "moves", message: e.message })));
      }

      // Players released back to the queue go to the END of the lot order.
      let lastLot = (await Player.findOne({ tournamentId: t._id, lotNumber: { $exists: true } }).sort({ lotNumber: -1 }).select("lotNumber").session(session).lean<{ lotNumber?: number }>())?.lotNumber ?? 0;
      const playerOps = plan.changes.map((c) => {
        const set: Record<string, unknown> = { status: c.to.status, teamId: c.to.teamId ? new Types.ObjectId(c.to.teamId) : null, soldPrice: c.to.soldPrice };
        const update: Record<string, unknown> = { $set: set };
        if (c.action === "release" && c.to.status === "pending") set.lotNumber = ++lastLot;
        if (c.action === "assign" && c.from.status === "pending") update.$unset = { lotNumber: 1 };
        return {
          updateOne: {
            filter: { _id: c.playerId, tournamentId: t._id, status: c.from.status, teamId: c.from.teamId ? new Types.ObjectId(c.from.teamId) : null },
            update,
          },
        };
      });
      const pr = await Player.bulkWrite(playerOps, { session });
      if (pr.matchedCount !== playerOps.length) throw new ApiError(409, "A player changed while saving. Reload and try again.");

      const teamOps = [...plan.deltas].filter(([, d]) => d.purse !== 0 || d.squad !== 0).map(([teamId, d]) => {
        const filter: Record<string, unknown> = { _id: teamId, tournamentId: t._id };
        if (d.purse < 0) filter["purse.current"] = { $gte: -d.purse };
        if (d.squad > 0) filter.squadCount = { $lte: maxPlayers - d.squad };
        if (d.squad < 0) filter.squadCount = { $gte: -d.squad };
        return { updateOne: { filter, update: { $inc: { "purse.current": d.purse, squadCount: d.squad } } } };
      });
      if (teamOps.length) {
        const tr = await Team.bulkWrite(teamOps, { session });
        if (tr.matchedCount !== teamOps.length) throw new ApiError(409, "A team's purse or squad changed while saving. Reload and try again.");
      }
      // Touching the auction document serialises this with bids and bumps the version, so every
      // bid placed against the old purses is rejected as stale.
      const ar = await Auction.updateOne({ _id: a._id, version: versionFilter(a.version ?? 0) }, { $inc: { version: 1 } }, { session });
      if (ar.matchedCount === 0) throw new ApiError(409, "The auction changed while saving. Reload and try again.");

      for (const [teamId, after] of plan.after) {
        const tm = teams.get(teamId)!;
        summary.push({ teamId, name: tm.name, purseBefore: tm.purse, purseAfter: after.purse, squadBefore: tm.squad, squadAfter: after.squad });
      }
      const label = (id: string | null) => (id ? teams.get(id)?.name ?? "?" : "none");
      await writeAudit({
        tournamentId: t._id, actor, op: "player_moves",
        summary: plan.changes.map((c) => c.action === "transfer" ? `${c.name}: ${label(c.from.teamId)} → ${label(c.to.teamId)}`
          : c.action === "release" ? `${c.name}: released from ${label(c.from.teamId)} (${c.to.status})`
          : c.action === "assign" ? `${c.name}: assigned to ${label(c.to.teamId)} for ${c.to.soldPrice}`
          : `${c.name}: price ${c.from.soldPrice} → ${c.to.soldPrice}`).join("; "),
        details: {
          note: body.note ?? null,
          changes: plan.changes.map((c) => ({ ...c, fromTeam: label(c.from.teamId), toTeam: label(c.to.teamId) })),
          financial: summary,
        },
      }, session);
    });
    await refreshLiveLocked(tid, "full");
  });
  return { message: `${body.moves.length} change${body.moves.length === 1 ? "" : "s"} applied.`, teams: summary };
}

// ---- read models for the admin console ---------------------------------------------------------------
export async function getRosters(t: TournamentDoc) {
  const [a, teams, players] = await Promise.all([
    Auction.findOne({ tournamentId: t._id }).select("status version currentPlayerId purseDetails").lean<AuctionDoc>(),
    Team.find({ tournamentId: t._id }).sort({ name: 1 }).select("name shortCode purse squadCount captainUserId").lean(),
    Player.find({ tournamentId: t._id, status: { $in: ["sold", "unsold", "pending"] } })
      .select("displayName status teamId soldPrice userId lotNumber").lean(),
  ]);
  if (!a) throw new ApiError(404, "Auction not found");
  const captains = new Set(teams.map((x) => (x.captainUserId ? String(x.captainUserId) : "")).filter(Boolean));
  const pool = players.filter((p) => !captains.has(String(p.userId)));
  const byTeam = new Map<string, { id: string; name: string; price: number }[]>();
  for (const p of pool) {
    if (p.status !== "sold" || !p.teamId) continue;
    const list = byTeam.get(String(p.teamId)) ?? [];
    list.push({ id: String(p._id), name: p.displayName, price: p.soldPrice ?? 0 });
    byTeam.set(String(p.teamId), list);
  }
  const plain = (status: string) => pool.filter((p) => p.status === status).sort((x, y) => (x.lotNumber ?? Infinity) - (y.lotNumber ?? Infinity))
    .map((p) => ({ id: String(p._id), name: p.displayName, lot: p.lotNumber ?? null }));
  return {
    version: a.version ?? 0, status: a.status, basePrice: a.purseDetails.basePrice,
    maxPlayers: t.teamConfig?.maxPlayers ?? 0,
    currentPlayerId: a.currentPlayerId ? String(a.currentPlayerId) : null,
    teams: teams.map((x) => ({
      id: String(x._id), name: x.name, shortCode: x.shortCode, purse: x.purse.current, initialPurse: x.purse.initial,
      squadCount: x.squadCount ?? 0, players: byTeam.get(String(x._id)) ?? [],
    })),
    unsold: plain("unsold").slice(0, 500),
    pending: plain("pending").slice(0, 500),
  };
}

export async function getHistory(t: TournamentDoc, q: HistoryQuery) {
  const rows = await AuctionAudit.find({ tournamentId: t._id, ...(q.before ? { _id: { $lt: new Types.ObjectId(q.before) } } : {}) })
    .sort({ _id: -1 }).limit(q.limit + 1).lean();
  const page = rows.slice(0, q.limit);
  return {
    entries: page.map((r) => ({ id: String(r._id), op: r.op, summary: r.summary, actor: r.actorName, createdAt: r.createdAt, details: r.details })),
    nextCursor: rows.length > q.limit ? String(page[page.length - 1]._id) : null,
  };
}