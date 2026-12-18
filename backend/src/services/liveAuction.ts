import mongoose, { Types } from "mongoose";
import { Auction, Bid, Player, Team, Tournament } from "../models/index.js";
import { eligibleFilter } from "./eligibility.js";
import { PlayerRegistration, User } from "../models/index.js";
import { ApiError } from "../utils/ApiError.js";

export async function access(tid: string, userId?: string) {
  if (!mongoose.isValidObjectId(tid)) throw new ApiError(404, "Tournament not found");
  const t = await Tournament.findById(tid).lean();
  if (!t) throw new ApiError(404, "Tournament not found");
  const team = userId ? await Team.findOne({ tournamentId: tid, captainUserId: userId }).lean() : null;
  const organizer = !!userId && String(t.organizer_id) === userId;
  if (!organizer && !team && (t.visibility !== "public" || t.status === "draft")) throw new ApiError(404, "Tournament not found");
  return { organizer, teamId: team ? String(team._id) : null };
}

type Rows = { currentPrice: number; increment: number }[];
const nextAmount = (amount: number, hasBid: boolean, rows: Rows) =>
  hasBid ? amount + ([...rows].reverse().find((r) => r.currentPrice <= amount) ?? rows[0]).increment : amount;

export async function getState(tid: string) {
  const a = await Auction.findOne({ tournamentId: tid }).lean();
  if (!a) throw new ApiError(404, "Auction not found");
  const [teams, cur, sold, unsold, remaining, bids] = await Promise.all([
    Team.find({ tournamentId: tid }).select("name shortCode purse squadCount captainUserId").lean(),
    a.currentPlayerId ? Player.findById(a.currentPlayerId).select("displayName lotNumber registrationId").lean() : null,
    Player.find({ tournamentId: tid, status: "sold" }).select("displayName teamId soldPrice").sort({ updatedAt: -1 }).limit(30).lean(),
    Player.find({ tournamentId: tid, status: "unsold" }).select("displayName").sort({ updatedAt: -1 }).lean(),
    Player.countDocuments({ ...(await eligibleFilter(new Types.ObjectId(tid))), lotNumber: { $gt: a.currentOrder } }),
    a.currentPlayerId ? Bid.find({ tournamentId: tid, playerId: a.currentPlayerId }).sort({ createdAt: -1 }).limit(15).lean() : [],
  ]);
  const [reg, users, tn] = await Promise.all([
    cur ? PlayerRegistration.findById(cur.registrationId).select("accountType").lean() : null,
    User.find({ _id: { $in: teams.map((x) => x.captainUserId).filter(Boolean) } }).select("username").lean(),
    Tournament.findById(tid).select("teamConfig").lean(),
  ]);
  const cap = new Map(users.map((u) => [String(u._id), u.username]));
  const tname = (id: unknown) => teams.find((x) => String(x._id) === String(id))?.name ?? "";
  return {
    status: a.status,
    serverNow: Date.now(),
    endsAt: a.currentBidsEndAt ? a.currentBidsEndAt.getTime() : null,
    pausedMs: a.bidRemainingMs ?? null,
    basePrice: a.purseDetails.basePrice,
    maxPlayers: tn?.teamConfig?.maxPlayers ?? 0,
    remaining,
    player: cur ? { id: String(cur._id), name: cur.displayName, lot: cur.lotNumber ?? null,
      accountType: reg?.accountType?.type ?? null, verified: !!reg?.accountType?.isVerified } : null,
    amount: a.currentAmount,
    nextBid: nextAmount(a.currentAmount, !!a.currentTeamId, a.bidIncrement),
    teamId: a.currentTeamId ? String(a.currentTeamId) : null,
    teams: teams.map((x) => ({ id: String(x._id), name: x.name, code: x.shortCode, captain: cap.get(String(x.captainUserId)) ?? null,
      purse: x.purse.current, squad: x.squadCount })),
    bids: bids.map((b) => ({ id: String(b._id), team: tname(b.teamId), amount: b.amount })),
    sold: sold.map((p) => ({ id: String(p._id), name: p.displayName, teamId: String(p.teamId), price: p.soldPrice })),
    unsold: unsold.map((p) => ({ id: String(p._id), name: p.displayName })),
  };
}

export async function nextPlayer(tid: string) {
  const a = await Auction.findOne({ tournamentId: tid }).lean();
  if (a?.status !== "live") throw new ApiError(409, "Auction is not live");
  const p = await Player.findOne({ ...(await eligibleFilter(new Types.ObjectId(tid))), lotNumber: { $gt: a.currentOrder } }).sort({ lotNumber: 1 }).lean();
  if (!p) throw new ApiError(409, "No pending players left");
  const r = await Auction.updateOne(
    { _id: a._id, status: "live", currentPlayerId: null, currentOrder: a.currentOrder },
    { $set: { currentPlayerId: p._id, currentOrder: p.lotNumber, currentAmount: a.purseDetails.basePrice,
      currentTeamId: null, currentBidsEndAt: new Date(Date.now() + a.timer * 1000), bidRemainingMs: null } });
  if (!r.modifiedCount) throw new ApiError(409, "A player is already on the block");
}

export async function placeBid(tid: string, userId: string, playerId: string) {
  await mongoose.connection.transaction(async (session) => {
    const a = await Auction.findOne({ tournamentId: tid }).session(session).lean();
    if (a?.status !== "live") throw new ApiError(409, "Auction is not live");
    if (!a.currentPlayerId || String(a.currentPlayerId) !== playerId) throw new ApiError(409, "That player is no longer on the block");
    if (!a.currentBidsEndAt || a.currentBidsEndAt.getTime() <= Date.now()) throw new ApiError(409, "Bidding time is over");
    const team = await Team.findOne({ tournamentId: tid, captainUserId: userId }).session(session).lean();
    if (!team) throw new ApiError(403, "Only a team captain can bid");
    if (String(a.currentTeamId) === String(team._id)) throw new ApiError(409, "Your team is already leading");
    const t = await Tournament.findById(tid).session(session).lean();
    if (team.squadCount >= (t?.teamConfig?.maxPlayers ?? 0)) throw new ApiError(409, "Your squad is full");
    const amount = nextAmount(a.currentAmount, !!a.currentTeamId, a.bidIncrement);
    if (team.purse.current < amount) throw new ApiError(409, "Insufficient purse");
    const r = await Auction.updateOne(
      { _id: a._id, status: "live", currentPlayerId: a.currentPlayerId, currentAmount: a.currentAmount, currentTeamId: a.currentTeamId },
      { $set: { currentAmount: amount, currentTeamId: team._id, currentBidsEndAt: new Date(Date.now() + a.timer * 1000) } }, { session });
    if (!r.modifiedCount) throw new ApiError(409, "Outbid, try again");
    await Bid.create([{ tournamentId: new Types.ObjectId(tid), playerId: a.currentPlayerId, teamId: team._id, amount }], { session });
  });
}

export async function finalize(tid: string, playerId: string, result: "sold" | "unsold") {
  await mongoose.connection.transaction(async (session) => {
    const a = await Auction.findOneAndUpdate(
      { tournamentId: tid, status: "live", currentPlayerId: playerId },
      { $set: { currentPlayerId: null, currentTeamId: null, currentAmount: 0, currentBidsEndAt: null } },
      { session, new: false }).lean();
    if (!a) throw new ApiError(409, "This lot is already closed or the auction is not live");
    if ((result === "sold") !== !!a.currentTeamId) throw new ApiError(409, a.currentTeamId ? "This player has a bid: mark as sold" : "No bids: mark as unsold");
    if (result === "sold") {
      const t = await Tournament.findById(tid).session(session).lean();
      const r = await Team.updateOne(
        { _id: a.currentTeamId, tournamentId: tid, "purse.current": { $gte: a.currentAmount }, squadCount: { $lt: t?.teamConfig?.maxPlayers ?? 0 } },
        { $inc: { "purse.current": -a.currentAmount, squadCount: 1 } }, { session });
      if (!r.modifiedCount) throw new ApiError(409, "Team lacks purse or squad space");
    }
    const p = await Player.updateOne({ _id: playerId, tournamentId: tid, status: "pending" },
      { $set: result === "sold" ? { status: "sold", teamId: a.currentTeamId, soldPrice: a.currentAmount } : { status: "unsold" } }, { session });
    if (!p.modifiedCount) throw new ApiError(409, "Player is not pending");
  });
}
