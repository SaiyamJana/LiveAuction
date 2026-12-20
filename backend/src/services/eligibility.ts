import type { Types } from "mongoose";
import { Team } from "../models/index.js";
import { authenticateCookieHeader } from "../utils/sessionCache.js";

// Auction pool = accepted (pending-sale), non-withdrawn players who are not team captains.
export async function eligibleFilter(tournamentId: Types.ObjectId) {
  const captains = await Team.find({ tournamentId, captainUserId: { $type: "objectId" } }).distinct("captainUserId");
  return { tournamentId, status: "pending", userId: { $nin: captains } } as Record<string, unknown>;
}

// Used by public routes that accept (but do not require) a logged-in user.
export async function userFromCookie(header?: string) {
  return (await authenticateCookieHeader(header))?.id;
}
