import mongoose from "mongoose";
import type { ClientSession, Types } from "mongoose";
import type { IAuction } from "../models/Auction.js";
import type { AuctionStatus } from "../types/enums.js";
import { ApiError } from "../utils/ApiError.js";

export type AuctionDoc = IAuction & { _id: Types.ObjectId };

export const EDITABLE: readonly AuctionStatus[] = ["draft", "scheduled"];
// Statuses in which the organizer may still change configuration, lot order and rosters.
export const RUNNING: readonly AuctionStatus[] = ["live", "paused"];
export const CLOSED_TOURNAMENT: readonly string[] = ["tournament_in_progress", "completed", "cancelled"];

export function assertTournamentOpen(status: string) {
  if (CLOSED_TOURNAMENT.includes(status)) {
    throw new ApiError(409, `The auction cannot be changed when the tournament is ${status.replace(/_/g, " ")}`);
  }
}

// NOTE: withTransaction re-runs the callback on transient conflicts. Everything inside therefore
// re-reads its data and re-validates; nothing may be cached from an earlier attempt.
export async function inTransaction(work: (session: ClientSession) => Promise<void>) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}
