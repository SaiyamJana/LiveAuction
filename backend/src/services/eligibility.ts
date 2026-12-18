import { parseCookie } from "cookie";
import type { Types } from "mongoose";
import { Team, User } from "../models/index.js";
import { AUTH_COOKIE_NAME, verifyAuthToken } from "../utils/jwt.js";

// Auction pool = accepted (pending-sale), non-withdrawn players who are not team captains.
export async function eligibleFilter(tournamentId: Types.ObjectId) {
  const captains = await Team.find({ tournamentId, captainUserId: { $type: "objectId" } }).distinct("captainUserId");
  return { tournamentId, status: "pending", userId: { $nin: captains } } as Record<string, unknown>;
}

export async function userFromCookie(header?: string) {
  const token = parseCookie(header ?? "")[AUTH_COOKIE_NAME];
  const p = token ? verifyAuthToken(token) : null;
  if (!p) return undefined;
  const u = await User.findById(p.userId).select("tokenVersion").lean();
  return u && u.tokenVersion === p.tokenVersion ? p.userId : undefined;
}
