import mongoose from "mongoose";
import type { Types } from "mongoose";
import {
  Auction,
  Bid,
  Match,
  Player,
  PlayerRegistration,
  PlayerStatistics,
  Standing,
  Stage,
  Team,
  Tournament,
} from "../models/index.js";
import { ApiError } from "../utils/ApiError.js";

export interface DeletionSummary {
  tournament: { id: string; name: string };
  deleted: Record<string, number>;
}

// Permanently removes a tournament and every record it OWNS. Owned collections all carry a
// `tournamentId`, so each delete is scoped by that id and can never touch another tournament.
//
// Kept on purpose:
// - Users: accounts are shared across tournaments and are never deleted here.
// - TournamentRequest: the owner's audit trail of who asked for what and the decision. Its
//   status stays "accepted"; it is no longer referenced by a tournament.
// - Notifications: they belong to a user's inbox and have no tournament reference.
//
// Runs in one MongoDB transaction (the app already requires a replica set for transactions):
// either everything is removed or nothing is. Order is children first, the tournament last.
export async function deleteTournamentPermanently(tournamentId: string, confirmName: string): Promise<DeletionSummary> {
  const session = await mongoose.startSession();
  try {
    const holder: { summary?: DeletionSummary } = {};
    await session.withTransaction(async () => {
      holder.summary = undefined;
      const t = await Tournament.findById(tournamentId).select("name").session(session).lean<{ _id: Types.ObjectId; name: string }>();
      // Idempotent: a second call (double click, retry after a timeout) gets a clear 404.
      if (!t) throw new ApiError(404, "Tournament not found. It may already have been deleted.");
      if (t.name.trim() !== confirmName.trim()) {
        throw new ApiError(422, "The confirmation does not match the tournament name", [{ field: "confirmName", message: "Type the exact tournament name" }]);
      }

      const scope = { tournamentId: t._id };
      const deleted: Record<string, number> = {};
      // Dependency order: bids -> auction -> statistics/standings -> matches -> stages
      // -> players -> registrations -> teams -> tournament.
      deleted.bids = (await Bid.deleteMany(scope, { session })).deletedCount ?? 0;
      deleted.auctions = (await Auction.deleteMany(scope, { session })).deletedCount ?? 0;
      deleted.playerStatistics = (await PlayerStatistics.deleteMany(scope, { session })).deletedCount ?? 0;
      deleted.standings = (await Standing.deleteMany(scope, { session })).deletedCount ?? 0;
      deleted.matches = (await Match.deleteMany(scope, { session })).deletedCount ?? 0;
      deleted.stages = (await Stage.deleteMany(scope, { session })).deletedCount ?? 0;
      deleted.players = (await Player.deleteMany(scope, { session })).deletedCount ?? 0;
      deleted.registrations = (await PlayerRegistration.deleteMany(scope, { session })).deletedCount ?? 0;
      deleted.teams = (await Team.deleteMany(scope, { session })).deletedCount ?? 0;
      const removed = await Tournament.deleteOne({ _id: t._id }, { session });
      if (removed.deletedCount !== 1) throw new ApiError(409, "The tournament changed while deleting. Try again.");
      deleted.tournaments = 1;

      holder.summary = { tournament: { id: String(t._id), name: t.name }, deleted };
    });
    if (!holder.summary) throw new Error("Tournament deletion did not complete");
    return holder.summary;
  } finally {
    await session.endSession();
  }
}
