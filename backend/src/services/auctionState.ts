import mongoose from "mongoose";
import type { ClientSession } from "mongoose";
import { Auction, Player, Team, Tournament } from "../models/index.js";
import type { IAuction } from "../models/Auction.js";
import type { TournamentDoc } from "../middleware/tournamentAccess.js";
import type { AuctionStatus, NotificationType } from "../types/enums.js";
import { ApiError } from "../utils/ApiError.js";
import { createNotification } from "./notification.service.js";
import { eligibleFilter } from "./eligibility.js";
import { syncTeamPurses } from "./team.service.js";
import { refreshLiveLocked, withLock } from "./liveContext.js";
import { toggleRunLocked } from "./liveAuction.js";
import { writeAudit } from "./auctionAudit.js";
import type { Actor } from "./auctionAudit.js";

// ---- The ONLY place that defines which auction status changes are legal ----------------------
const TRANSITIONS: Readonly<Record<AuctionStatus, readonly AuctionStatus[]>> = {
  draft: ["scheduled", "cancelled"],
  scheduled: ["live", "cancelled"],
  live: ["paused", "completed", "cancelled"],
  paused: ["live", "cancelled"],
  completed: [],
  cancelled: [],
};

export function getAllowedStatuses(from: AuctionStatus) {
  return TRANSITIONS[from];
}

export interface ChecklistItem {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
}

// Everything that must be true before the auction can go live. Queries run one after another
// because a transaction session is not concurrency-safe.
export async function getChecklist(t: TournamentDoc, session: ClientSession | null = null): Promise<ChecklistItem[]> {
  const auction = await Auction.findOne({ tournamentId: t._id }).session(session).lean<IAuction>();
  const teams = await Team.find({ tournamentId: t._id }).select("captainUserId squadCount").session(session).lean<{ captainUserId: unknown; squadCount?: number }[]>();
  const players = await Player.find(await eligibleFilter(t._id)).select("lotNumber").session(session).lean<{ lotNumber?: number }[]>();

  const { totalTeams = 0, minPlayers = 0, maxPlayers = 0 } = t.teamConfig ?? {};
  const configured = !!(totalTeams && minPlayers && maxPlayers && t.contact?.name && t.contact?.phone);
  const registrationDone = t.status === "registration_closed" || t.status === "auction";
  const captains = teams.filter((x) => x.captainUserId).length;
  // Each captain already fills one squad slot, so the auction only needs to supply the rest.
  const required = totalTeams * Math.max(minPlayers - 1, 0);
  const lots = players.map((p) => p.lotNumber).filter((n): n is number => typeof n === "number");

  const rows = auction?.bidIncrement ?? [];
  const purse = auction?.purseDetails;
  const configValid =
    !!purse &&
    purse.basePrice > 0 &&
    purse.totalPurse >= purse.basePrice * Math.max(minPlayers, 1) &&
    rows.length > 0 &&
    rows[0].currentPrice === purse.basePrice &&
    rows.every((r, i) => r.increment > 0 && (i === 0 || r.currentPrice > rows[i - 1].currentPrice));

  const item = (key: string, label: string, passed: boolean, detail: string): ChecklistItem => ({ key, label, passed, detail });
  return [
    item("tournament", "Tournament is configured", configured, configured ? "Contact and team settings are set" : "Complete contact and team limits in Settings"),
    item("registration", "Registration is closed", registrationDone, registrationDone ? "Player pool is final" : "Close registration in the Lifecycle panel"),
    item("teams", "All teams are created", totalTeams > 0 && teams.length === totalTeams, `${teams.length} of ${totalTeams || "?"} teams`),
    item("captains", "Every team has a captain", teams.length > 0 && captains === teams.length, `${captains} of ${teams.length} teams have a captain`),
    item("players", "Enough players", required > 0 && players.length >= required, `${players.length} eligible, at least ${required || "?"} needed`),
    item("config", "Auction configuration is saved", configValid, configValid ? "Purse, price, timer and increments are set" : auction ? "Save the configuration again to fix it" : "Save the configuration"),
    item(
      "order",
      "Player order is set",
      players.length > 0 && lots.length === players.length && new Set(lots).size === lots.length,
      `${lots.length} of ${players.length} players have a lot number`
    ),
    item("fresh", "No players have been bought yet", teams.every((x) => !x.squadCount), "Teams start with empty squads"),
  ];
}

const NOTICE: Partial<Record<AuctionStatus, { type: NotificationType; text: string }>> = {
  scheduled: { type: "auction_scheduled", text: "has been scheduled" },
  live: { type: "auction_started", text: "has started" },
  completed: { type: "auction_completed", text: "has been completed" },
};

// Validates and applies an auction status change, keeping Tournament.status consistent.
// Only going live touches the tournament (status "auction"). Pause, resume, complete and cancel
// leave it alone. Returns the tournament as it is after the change.
export function changeAuctionStatus(tournament: TournamentDoc, target: AuctionStatus, actor: Actor): Promise<TournamentDoc> {
  // One change at a time per tournament, in the same queue as bids and lot changes.
  const tid = String(tournament._id);
  return withLock(tid, async () => {
    // Pause and resume are a single conditional write that keeps the exact remaining time.
    if ((target === "paused" || target === "live") && (await toggleRunLocked(tid, target, actor))) return tournament;
    const result = await changeStatusTransaction(tournament, target, actor);
    await refreshLiveLocked(tid, "full");
    return result;
  });
}

async function changeStatusTransaction(tournament: TournamentDoc, target: AuctionStatus, actor: Actor): Promise<TournamentDoc> {
  const session = await mongoose.startSession();
  try {
    let result: TournamentDoc = tournament;
    await session.withTransaction(async () => {
      // Writing the tournament first serialises this with tournament status changes.
      const t = await Tournament.findOneAndUpdate(
        { _id: tournament._id },
        { $set: { updatedAt: new Date() } },
        { new: true, session, timestamps: false }
      ).lean<TournamentDoc>();
      if (!t) throw new ApiError(404, "Tournament not found");
      result = t;
      if (t.status === "completed" || t.status === "cancelled" || t.status === "tournament_in_progress") {
        throw new ApiError(409, `The auction cannot be changed when the tournament is ${t.status.replace(/_/g, " ")}`);
      }

      const auction = await Auction.findOne({ tournamentId: t._id }).select("status purseDetails currentPlayerId currentBidsEndAt bidRemainingMs").session(session).lean<IAuction>();
      if (!auction) throw new ApiError(422, "Save the auction configuration first");
      const from = auction.status;
      if (!TRANSITIONS[from].includes(target)) {
        throw new ApiError(409, `An auction that is ${from} cannot become ${target}`);
      }

      if (from === "scheduled" && target === "live") {
        const failed = (await getChecklist(t, session)).filter((c) => !c.passed);
        if (failed.length > 0) {
          throw new ApiError(422, "The auction cannot start yet", failed.map((c) => ({ field: c.key, message: `${c.label}: ${c.detail}` })));
        }
        // Covers teams created before the configuration; also write-conflicts with captain edits.
        await syncTeamPurses(t._id, auction.purseDetails.totalPurse, session);
      }
      if (from === "paused" && target === "live" && t.status !== "auction") {
        throw new ApiError(409, "The tournament is no longer in the auction phase");
      }

      if (target === "completed" && auction.currentPlayerId) throw new ApiError(409, "Finalize the current player first");
      const clock =
        target === "paused" && auction.currentBidsEndAt
          ? { bidRemainingMs: Math.max(0, auction.currentBidsEndAt.getTime() - Date.now()), currentBidsEndAt: null }
          : from === "paused" && target === "live" && auction.bidRemainingMs != null
            ? { currentBidsEndAt: new Date(Date.now() + auction.bidRemainingMs), bidRemainingMs: null }
            : {};

      const updated = await Auction.updateOne({ tournamentId: t._id, status: from }, { $set: { status: target, ...clock }, $inc: { version: 1 } }, { session });
      if (updated.matchedCount === 0) throw new ApiError(409, "The auction was changed by someone else. Refresh and try again.");

      if (target === "live" && t.status !== "auction") {
        await Tournament.updateOne({ _id: t._id }, { $set: { status: "auction" } }, { session });
        result = { ...t, status: "auction" };
      }

      await writeAudit({ tournamentId: t._id, actor, op: "status_change", summary: `Auction ${from} → ${target}`, details: { from, to: target } }, session);

      // Notify captains and players once per milestone (not on resume).
      const notice = from === "paused" ? undefined : NOTICE[target];
      if (notice) {
        const players = await Player.distinct("userId", await eligibleFilter(t._id)).session(session);
        const captains = await Team.distinct("captainUserId", { tournamentId: t._id, captainUserId: { $ne: null } }).session(session);
        for (const userId of new Set([...players, ...captains].map(String))) {
          await createNotification(userId, notice.type, `The auction for "${t.name}" ${notice.text}.`, session);
        }
      }
    });
    return result;
  } finally {
    await session.endSession();
  }
}