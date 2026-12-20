import { randomInt } from "node:crypto";
import type { Types } from "mongoose";
import { Auction, Player, PlayerRegistration, Tournament } from "../models/index.js";
import type { IAuction } from "../models/Auction.js";
import type { TournamentDoc } from "../middleware/tournamentAccess.js";
import type { AccountType, AuctionStatus } from "../types/enums.js";
import { ApiError } from "../utils/ApiError.js";
import type { AuctionConfigBody, AuctionOrderBody } from "../validators/auction.validators.js";
import { eligibleFilter } from "./eligibility.js";
import { syncTeamPurses } from "./team.service.js";
import { getAllowedStatuses, getChecklist } from "./auctionState.js";
import { assertTournamentOpen, CLOSED_TOURNAMENT, EDITABLE, inTransaction, RUNNING } from "./auctionCommon.js";
import type { AuctionDoc } from "./auctionCommon.js";
import { reorderRemaining, saveLiveConfig } from "./auctionAdmin.service.js";
import type { Actor } from "./auctionAudit.js";

export type { AuctionDoc } from "./auctionCommon.js";

// Purse decision: Auction.purseDetails is the source of truth. Team.purse is a running balance
// that existing screens read, so it is copied from the config on save, but only for teams that
// have not bought anyone (see syncTeamPurses), and saving is impossible once the auction is live.
export async function saveConfig(t: TournamentDoc, body: AuctionConfigBody, actor: Actor): Promise<string[]> {
  assertTournamentOpen(t.status);
  const minPlayers = t.teamConfig?.minPlayers;
  if (minPlayers && body.basePrice * minPlayers > body.totalPurse) {
    const message = `The purse must cover ${minPlayers} players at base price (${body.basePrice * minPlayers})`;
    throw new ApiError(400, message, [{ field: "totalPurse", message }]);
  }

  // A running auction has its own, more careful rules (see auctionAdmin.service.ts).
  const current = await Auction.findOne({ tournamentId: t._id }).select("status").lean<{ status: AuctionStatus }>();
  if (current && RUNNING.includes(current.status)) return saveLiveConfig(t, body, actor);

  await inTransaction(async (session) => {
    const existing = await Auction.findOne({ tournamentId: t._id }).select("status").session(session).lean<{ status: AuctionStatus }>();
    if (existing && !EDITABLE.includes(existing.status)) {
      throw new ApiError(409, `Configuration is locked because the auction is ${existing.status}`);
    }
    const values = {
      timeline: body.timeline.map((v) => new Date(v)).sort((a, b) => a.getTime() - b.getTime()),
      purseDetails: { totalPurse: body.totalPurse, basePrice: body.basePrice },
      timer: body.timer,
      bidIncrement: body.bidIncrement,
      playerOrder: body.playerOrder,
    };
    // The status filter makes a concurrent "go live" conflict instead of being overwritten.
    // On a race to create, the unique tournamentId index keeps one auction per tournament.
    if (existing) {
      const result = await Auction.updateOne({ tournamentId: t._id, status: { $in: EDITABLE } }, { $set: values }, { session, runValidators: true });
      if (result.matchedCount === 0) throw new ApiError(409, "The auction changed. Refresh and try again.");
    } else {
      await Auction.create([{ tournamentId: t._id, status: "draft", ...values }], { session });
    }
    await syncTeamPurses(t._id, body.totalPurse, session);
  });
  return [];
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export async function saveOrder(t: TournamentDoc, body: AuctionOrderBody, actor: Actor) {
  assertTournamentOpen(t.status);
  const current = await Auction.findOne({ tournamentId: t._id }).select("status").lean<{ status: AuctionStatus }>();
  if (current && RUNNING.includes(current.status)) return reorderRemaining(t, body, actor);
  await inTransaction(async (session) => {
    // Writing the auction first serialises concurrent reorders and state changes.
    const auction = await Auction.findOneAndUpdate(
      { tournamentId: t._id, status: { $in: EDITABLE } },
      { $set: { playerOrder: body.mode, updatedAt: new Date() } },
      { new: true, session }
    ).lean<AuctionDoc>();
    if (!auction) {
      const existing = await Auction.findOne({ tournamentId: t._id }).select("status").session(session).lean<{ status: AuctionStatus }>();
      throw new ApiError(409, existing ? `The player order is locked because the auction is ${existing.status}` : "Save the auction configuration first");
    }

    // Only "pending" players are auctioned; withdrawn players are never included.
    const players = await Player.find(await eligibleFilter(t._id)).select("_id").session(session).lean<{ _id: Types.ObjectId }[]>();
    const eligible = players.map((p) => String(p._id));
    if (eligible.length === 0) throw new ApiError(422, "There are no eligible players to order");

    let ordered: string[];
    if (body.mode === "auto") {
      ordered = shuffle(eligible);
    } else {
      ordered = body.playerIds.map((id) => id.toLowerCase());
      const unique = new Set(ordered);
      if (unique.size !== ordered.length) throw new ApiError(400, "The order contains a player more than once");
      const allowed = new Set(eligible);
      if (ordered.some((id) => !allowed.has(id))) {
        throw new ApiError(400, "The order contains a player who is not eligible (unknown or withdrawn). Refresh and try again.");
      }
      if (unique.size !== allowed.size) {
        throw new ApiError(400, `The order is missing ${allowed.size - unique.size} eligible player(s). Refresh and try again.`);
      }
    }

    // Clear every position first so the unique index never sees a temporary clash.
    await Player.updateMany({ tournamentId: t._id }, { $unset: { lotNumber: 1 } }, { session });
    await Player.bulkWrite(
      ordered.map((id, i) => ({
        updateOne: { filter: { _id: id, tournamentId: t._id }, update: { $set: { lotNumber: i + 1 } } },
      })),
      { session }
    );
  });
}

export async function getOverview(tournament: TournamentDoc) {
  // Read the tournament again: a status change may just have updated it.
  const t = (await Tournament.findById(tournament._id).lean<TournamentDoc>()) ?? tournament;
  const filter = await eligibleFilter(t._id);
  const [auction, players, checklist] = await Promise.all([
    Auction.findOne({ tournamentId: t._id }).lean<AuctionDoc>(),
    Player.find(filter)
      .select("displayName registrationId lotNumber createdAt")
      .lean<{ _id: Types.ObjectId; displayName: string; registrationId: Types.ObjectId; lotNumber?: number; createdAt: Date }[]>(),
    getChecklist(t),
  ]);
  const regs = await PlayerRegistration.find({ _id: { $in: players.map((p) => p.registrationId) } })
    .select("accountType")
    .lean<{ _id: Types.ObjectId; accountType?: { type?: AccountType; isVerified?: boolean } }[]>();
  const regBy = new Map(regs.map((r) => [String(r._id), r.accountType]));

  // Ordered players first (by lot), then unordered ones by joining date.
  players.sort((a, b) => (a.lotNumber ?? Infinity) - (b.lotNumber ?? Infinity) || a.createdAt.getTime() - b.createdAt.getTime());

  const status = auction?.status ?? null;
  const open = !CLOSED_TOURNAMENT.includes(t.status);
  return {
    auction: auction
      ? {
          status: auction.status,
          totalPurse: auction.purseDetails.totalPurse,
          basePrice: auction.purseDetails.basePrice,
          timer: auction.timer,
          bidIncrement: auction.bidIncrement,
          timeline: auction.timeline,
          playerOrder: auction.playerOrder,
        }
      : null,
    editable: open && (status === null || EDITABLE.includes(status) || RUNNING.includes(status)),
    running: !!status && RUNNING.includes(status),
    version: auction?.version ?? 0,
    tournamentStatus: t.status,
    players: players.map((p) => ({
      id: String(p._id),
      displayName: p.displayName,
      accountType: regBy.get(String(p.registrationId))?.type ?? null,
      isVerified: regBy.get(String(p.registrationId))?.isVerified ?? false,
      lotNumber: p.lotNumber ?? null,
      // The lot on the block (and anything already processed) cannot be reordered.
      locked: !!auction && !!status && RUNNING.includes(status) && p.lotNumber !== undefined && p.lotNumber <= auction.currentOrder,
    })),
    checklist,
    allowedStatuses: open && status ? getAllowedStatuses(status) : [],
  };
}
