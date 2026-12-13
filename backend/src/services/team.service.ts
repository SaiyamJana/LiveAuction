import mongoose from "mongoose";
import type { ClientSession, Types } from "mongoose";
import { Auction, Bid, Match, Player, PlayerRegistration, Stage, Team, Tournament, User } from "../models/index.js";
import type { ITeam } from "../models/Team.js";
import type { TournamentDoc } from "../middleware/tournamentAccess.js";
import type { AuctionStatus, PlayerStatus } from "../types/enums.js";
import { ApiError } from "../utils/ApiError.js";
import { getDuplicateKeyField, isDuplicateKeyError } from "../utils/dbErrors.js";
import type { CreateTeamBody, UpdateTeamBody } from "../validators/team.validators.js";
import { createNotification } from "./notification.service.js";

export type TeamDoc = ITeam & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };

// Auction states in which the team list and captains are frozen.
// "Live" in the roadmap means bidding has begun; paused/completed are later points of the same run.
const AUCTION_STARTED: readonly AuctionStatus[] = ["live", "paused", "completed"];
const FINAL_TOURNAMENT = ["completed", "cancelled"] as const;

// ---------------------------------------------------------------------------------------------
// Purse
// ---------------------------------------------------------------------------------------------
// Decision (roadmap Step 25 "NEEDS DECISION"): the purse is OWNED by the Auction configuration.
// - If an Auction document exists, a new team gets purse.initial = purse.current = totalPurse.
// - Otherwise the team is created with 0 / 0 and the API reports purseAssigned=false.
//   0 is a "not yet assigned" placeholder, never shown to users as a real amount.
// - Phase 7 (Step 28) must call syncTeamPurses() when it saves the auction configuration.
export async function getAuctionPurse(tournamentId: Types.ObjectId, session?: ClientSession) {
  const auction = await Auction.findOne({ tournamentId })
    .select("status purseDetails")
    .session(session ?? null)
    .lean<{ status: AuctionStatus; purseDetails?: { totalPurse?: number } }>();
  const totalPurse = auction?.purseDetails?.totalPurse;
  return {
    auctionStatus: auction?.status ?? null,
    totalPurse: typeof totalPurse === "number" ? totalPurse : null,
  };
}

// For Phase 7: (re)assigns every team's purse from the auction config. Only teams that have not
// spent anything (squadCount 0) are touched, so it can never corrupt a purse mid-auction.
export async function syncTeamPurses(tournamentId: Types.ObjectId, totalPurse: number, session?: ClientSession) {
  const result = await Team.updateMany(
    { tournamentId, $or: [{ squadCount: 0 }, { squadCount: { $exists: false } }] },
    { $set: { "purse.initial": totalPurse, "purse.current": totalPurse } },
    session ? { session } : undefined
  );
  return result.modifiedCount;
}

// ---------------------------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------------------------
async function isAuctionStarted(t: TournamentDoc): Promise<boolean> {
  if (t.status === "tournament_in_progress" || t.status === "completed") return true;
  return (await Auction.exists({ tournamentId: t._id, status: { $in: AUCTION_STARTED } })) !== null;
}

function assertNotFinal(t: TournamentDoc, what: string) {
  if ((FINAL_TOURNAMENT as readonly string[]).includes(t.status)) {
    throw new ApiError(409, `${what} cannot be changed in a ${t.status} tournament`);
  }
}

async function assertTeamsEditable(t: TournamentDoc) {
  assertNotFinal(t, "Teams");
  if (await isAuctionStarted(t)) throw new ApiError(409, "Teams are locked because the auction has started");
}

function duplicateTeamError(err: unknown): ApiError | null {
  if (!isDuplicateKeyError(err)) return null;
  const field = getDuplicateKeyField(err);
  // Compound index keyPattern starts with tournamentId, so look at the whole pattern.
  const pattern = JSON.stringify((err as { keyPattern?: unknown }).keyPattern ?? {}) + String((err as Error).message ?? "");
  if (pattern.includes("shortCode")) return new ApiError(409, "Another team in this tournament already uses this short code", [{ field: "shortCode", message: "Short code already in use" }]);
  if (pattern.includes("name")) return new ApiError(409, "Another team in this tournament already has this name", [{ field: "name", message: "Name already in use" }]);
  if (pattern.includes("captainUserId")) return new ApiError(409, "This user is already captain of another team in this tournament");
  return new ApiError(409, `Duplicate value${field ? ` for ${field}` : ""}`);
}

// Friendly pre-check (case-insensitive name). The unique indexes remain the real guarantee.
async function assertUnique(tournamentId: Types.ObjectId, body: { name?: string; shortCode?: string }, exceptId?: Types.ObjectId | string) {
  const errors: { field: string; message: string }[] = [];
  const base: Record<string, unknown> = { tournamentId };
  if (exceptId) base._id = { $ne: exceptId };
  if (body.name !== undefined) {
    const nameTaken = await Team.exists({ ...base, name: body.name }).collation({ locale: "en", strength: 2 });
    if (nameTaken) errors.push({ field: "name", message: "Name already in use" });
  }
  if (body.shortCode !== undefined && (await Team.exists({ ...base, shortCode: body.shortCode }))) {
    errors.push({ field: "shortCode", message: "Short code already in use" });
  }
  if (errors.length > 0) {
    throw new ApiError(409, errors.length === 2 ? "Name and short code are already used by other teams" : errors[0].field === "name" ? "Another team in this tournament already has this name" : "Another team in this tournament already uses this short code", errors);
  }
}

// ---------------------------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------------------------
interface CaptainInfo {
  userId: string;
  displayName: string | null;
  username: string | null;
}

export function toTeamDto(team: TeamDoc, captain: CaptainInfo | null, purseAssigned: boolean) {
  return {
    id: String(team._id),
    name: team.name,
    shortCode: team.shortCode,
    purse: purseAssigned ? { initial: team.purse?.initial ?? 0, current: team.purse?.current ?? 0 } : null,
    purseAssigned,
    squadCount: team.squadCount ?? 0,
    captain,
    createdAt: team.createdAt,
    updatedAt: team.updatedAt,
  };
}

async function loadCaptains(tournamentId: Types.ObjectId, userIds: Types.ObjectId[]): Promise<Map<string, CaptainInfo>> {
  if (userIds.length === 0) return new Map();
  const [regs, users] = await Promise.all([
    PlayerRegistration.find({ tournamentId, userId: { $in: userIds } }).select("userId displayName").lean<{ userId: Types.ObjectId; displayName: string }[]>(),
    User.find({ _id: { $in: userIds } }).select("username").lean<{ _id: Types.ObjectId; username: string }[]>(),
  ]);
  const regBy = new Map(regs.map((r) => [String(r.userId), r.displayName]));
  const userBy = new Map(users.map((u) => [String(u._id), u.username]));
  return new Map(userIds.map((id) => [String(id), { userId: String(id), displayName: regBy.get(String(id)) ?? null, username: userBy.get(String(id)) ?? null }]));
}

async function toTeamDtos(t: TournamentDoc, teams: TeamDoc[], purseAssigned: boolean) {
  const captainIds = teams.map((x) => x.captainUserId).filter((id): id is Types.ObjectId => !!id);
  const captains = await loadCaptains(t._id, captainIds);
  return teams.map((team) => toTeamDto(team, team.captainUserId ? captains.get(String(team.captainUserId)) ?? null : null, purseAssigned));
}

async function toOneTeamDto(t: TournamentDoc, team: TeamDoc) {
  const { totalPurse } = await getAuctionPurse(t._id);
  return (await toTeamDtos(t, [team], totalPurse !== null))[0];
}

// ---------------------------------------------------------------------------------------------
// Step 25 - CRUD
// ---------------------------------------------------------------------------------------------
export async function listTeams(t: TournamentDoc) {
  const [teams, purse, started] = await Promise.all([
    Team.find({ tournamentId: t._id }).sort({ createdAt: 1, _id: 1 }).lean<TeamDoc[]>(),
    getAuctionPurse(t._id),
    isAuctionStarted(t),
  ]);
  const final = (FINAL_TOURNAMENT as readonly string[]).includes(t.status);
  return {
    teams: await toTeamDtos(t, teams, purse.totalPurse !== null),
    totalTeams: t.teamConfig?.totalTeams ?? null,
    squad: { min: t.teamConfig?.minPlayers ?? null, max: t.teamConfig?.maxPlayers ?? null },
    purse: { assigned: purse.totalPurse !== null, totalPurse: purse.totalPurse },
    auctionStatus: purse.auctionStatus,
    locks: { teams: final || started, captains: final || started },
  };
}

export async function createTeam(t: TournamentDoc, body: CreateTeamBody) {
  await assertTeamsEditable(t);
  const totalTeams = t.teamConfig?.totalTeams;
  if (!totalTeams) {
    throw new ApiError(422, "Set the total number of teams in Settings → Teams before creating teams", [{ field: "teamConfig.totalTeams", message: "Not set" }]);
  }
  await assertUnique(t._id, body);

  const session = await mongoose.startSession();
  try {
    const holder: { team?: TeamDoc } = {};
    await session.withTransaction(async () => {
      holder.team = undefined;
      // Writing the tournament inside the transaction serialises concurrent team creations
      // for the same tournament (they write-conflict and one retries), so the count below is safe.
      const fresh = await Tournament.findOneAndUpdate({ _id: t._id }, { $set: { updatedAt: new Date() } }, { new: true, session, timestamps: false })
        .select("teamConfig status")
        .lean<Pick<TournamentDoc, "teamConfig" | "status">>();
      if (!fresh) throw new ApiError(404, "Tournament not found");
      const limit = fresh.teamConfig?.totalTeams ?? 0;
      const count = await Team.countDocuments({ tournamentId: t._id }).session(session);
      if (count >= limit) throw new ApiError(409, `This tournament already has the maximum of ${limit} teams`);

      const { totalPurse } = await getAuctionPurse(t._id, session);
      const purse = totalPurse ?? 0; // 0 = not yet assigned (see decision above)
      const [team] = await Team.create(
        [{ tournamentId: t._id, name: body.name, shortCode: body.shortCode, purse: { initial: purse, current: purse }, squadCount: 0, captainUserId: null }],
        { session }
      );
      holder.team = team.toObject() as unknown as TeamDoc;
    });
    if (!holder.team) throw new Error("Team was not created");
    return toOneTeamDto(t, holder.team);
  } catch (err) {
    throw duplicateTeamError(err) ?? err;
  } finally {
    await session.endSession();
  }
}

export async function updateTeam(t: TournamentDoc, teamId: string, body: UpdateTeamBody) {
  assertNotFinal(t, "Teams");
  // Renaming is allowed until the auction starts; afterwards names are shown in the bid log.
  if (await isAuctionStarted(t)) throw new ApiError(409, "Teams are locked because the auction has started");
  const exists = await Team.exists({ _id: teamId, tournamentId: t._id });
  if (!exists) throw new ApiError(404, "Team not found in this tournament");
  await assertUnique(t._id, body, teamId);

  const $set: Record<string, string> = {};
  if (body.name !== undefined) $set.name = body.name;
  if (body.shortCode !== undefined) $set.shortCode = body.shortCode;
  try {
    const team = await Team.findOneAndUpdate({ _id: teamId, tournamentId: t._id }, { $set }, { new: true, runValidators: true }).lean<TeamDoc>();
    if (!team) throw new ApiError(404, "Team not found in this tournament");
    return toOneTeamDto(t, team);
  } catch (err) {
    throw duplicateTeamError(err) ?? err;
  }
}

export async function deleteTeam(t: TournamentDoc, teamId: string) {
  await assertTeamsEditable(t);
  const team = await Team.findOne({ _id: teamId, tournamentId: t._id }).lean<TeamDoc>();
  if (!team) throw new ApiError(404, "Team not found in this tournament");

  const [hasPlayers, inStage, inMatch, hasBids] = await Promise.all([
    Player.exists({ tournamentId: t._id, teamId: team._id }),
    Stage.exists({ tournamentId: t._id, $or: [{ teamIds: team._id }, { "groups.teamIds": team._id }] }),
    Match.exists({ $or: [{ teamA_id: team._id }, { teamB_id: team._id }] }),
    Bid.exists({ teamId: team._id }),
  ]);
  if (hasPlayers || (team.squadCount ?? 0) > 0) throw new ApiError(409, "This team has players and cannot be deleted");
  if (inStage) throw new ApiError(409, "This team is used in a tournament stage and cannot be deleted");
  if (inMatch || hasBids) throw new ApiError(409, "This team has auction or match history and cannot be deleted");

  // Conditional delete: a player bought in the meantime makes squadCount > 0 and the delete a no-op.
  const result = await Team.deleteOne({ _id: team._id, tournamentId: t._id, squadCount: { $in: [0, null] } });
  if (result.deletedCount === 0) throw new ApiError(409, "This team changed while deleting. Refresh and try again.");
}

// ---------------------------------------------------------------------------------------------
// Step 26 - Captains
// ---------------------------------------------------------------------------------------------
export interface CaptainCandidateDto {
  userId: string;
  username: string | null;
  displayName: string;
  wantsCaptain: boolean;
  playerStatus: PlayerStatus | null;
  captainOf: { teamId: string; name: string; shortCode: string } | null;
}

// Every user with an ACCEPTED registration (the only people who may become captain),
// wantsCaptain first, with the team they already captain (if any).
export async function listCaptainCandidates(t: TournamentDoc): Promise<CaptainCandidateDto[]> {
  const regs = await PlayerRegistration.find({ tournamentId: t._id, status: "accepted" })
    .select("userId displayName wantsCaptain")
    .sort({ wantsCaptain: -1, displayName: 1 })
    .lean<{ userId: Types.ObjectId; displayName: string; wantsCaptain: boolean }[]>();
  const userIds = regs.map((r) => r.userId);
  const [users, players, teams] = await Promise.all([
    userIds.length ? User.find({ _id: { $in: userIds } }).select("username").lean<{ _id: Types.ObjectId; username: string }[]>() : [],
    userIds.length ? Player.find({ tournamentId: t._id, userId: { $in: userIds } }).select("userId status").lean<{ userId: Types.ObjectId; status: PlayerStatus }[]>() : [],
    Team.find({ tournamentId: t._id, captainUserId: { $ne: null } }).select("name shortCode captainUserId").lean<TeamDoc[]>(),
  ]);
  const userBy = new Map(users.map((u) => [String(u._id), u.username]));
  const playerBy = new Map(players.map((p) => [String(p.userId), p.status]));
  const teamBy = new Map(teams.map((x) => [String(x.captainUserId), x]));
  return regs
    // A deleted account cannot be a captain; withdrawn players are not eligible either.
    .filter((r) => userBy.has(String(r.userId)) && playerBy.get(String(r.userId)) !== "withdrawn")
    .map((r) => {
      const team = teamBy.get(String(r.userId));
      return {
        userId: String(r.userId),
        username: userBy.get(String(r.userId)) ?? null,
        displayName: r.displayName,
        wantsCaptain: !!r.wantsCaptain,
        playerStatus: playerBy.get(String(r.userId)) ?? null,
        captainOf: team ? { teamId: String(team._id), name: team.name, shortCode: team.shortCode } : null,
      };
    });
}

export async function setCaptain(t: TournamentDoc, teamId: string, userId: string | null) {
  assertNotFinal(t, "Captains");
  if (await isAuctionStarted(t)) throw new ApiError(409, "Captains are locked because the auction has started");

  const team = await Team.findOne({ _id: teamId, tournamentId: t._id }).lean<TeamDoc>();
  if (!team) throw new ApiError(404, "Team not found in this tournament");

  if (userId !== null) {
    if (team.captainUserId && String(team.captainUserId) === userId) {
      throw new ApiError(409, "This user is already the captain of this team");
    }
    const [reg, user, player] = await Promise.all([
      PlayerRegistration.findOne({ tournamentId: t._id, userId }).select("status").lean<{ status: string }>(),
      User.exists({ _id: userId }),
      Player.findOne({ tournamentId: t._id, userId }).select("status").lean<{ status: PlayerStatus }>(),
    ]);
    if (!user) throw new ApiError(404, "User not found");
    if (!reg || reg.status !== "accepted") {
      throw new ApiError(422, "Only users with an accepted registration in this tournament can be captain", [{ field: "userId", message: "No accepted registration" }]);
    }
    if (player?.status === "withdrawn") {
      throw new ApiError(422, "A withdrawn player cannot be captain", [{ field: "userId", message: "Player withdrawn" }]);
    }
    const elsewhere = await Team.findOne({ tournamentId: t._id, captainUserId: userId, _id: { $ne: team._id } }).select("name").lean<{ name: string }>();
    if (elsewhere) throw new ApiError(409, `This user is already captain of ${elsewhere.name}`);
  } else if (!team.captainUserId) {
    throw new ApiError(409, "This team has no captain to remove");
  }

  const previous = team.captainUserId ? String(team.captainUserId) : null;
  const session = await mongoose.startSession();
  try {
    const holder: { team?: TeamDoc } = {};
    await session.withTransaction(async () => {
      holder.team = undefined;
      // Re-check the auction inside the transaction so a concurrent "go live" is respected.
      const started = await Auction.exists({ tournamentId: t._id, status: { $in: AUCTION_STARTED } }).session(session);
      if (started) throw new ApiError(409, "Captains are locked because the auction has started");

      // Compare-and-set on the previous captain: a concurrent change to THIS team makes this a no-op.
      // The partial unique index (tournamentId, captainUserId) stops the same user on two teams.
      const updated = await Team.findOneAndUpdate(
        { _id: team._id, tournamentId: t._id, captainUserId: team.captainUserId ?? null },
        { $set: { captainUserId: userId } },
        { new: true, session }
      ).lean<TeamDoc>();
      if (!updated) throw new ApiError(409, "This team's captain was changed by someone else. Refresh and try again.");

      if (userId) {
        await createNotification(userId, "captain_assigned", `You are now the captain of ${updated.name} (${updated.shortCode}) in "${t.name}".`, session);
      }
      if (previous && previous !== userId) {
        await createNotification(previous, "captain_removed", `You are no longer the captain of ${updated.name} (${updated.shortCode}) in "${t.name}".`, session);
      }
      holder.team = updated;
    });
    if (!holder.team) throw new Error("Captain change did not complete");
    return toOneTeamDto(t, holder.team);
  } catch (err) {
    throw duplicateTeamError(err) ?? err;
  } finally {
    await session.endSession();
  }
}

// ---------------------------------------------------------------------------------------------
// Step 27 - My Team (shared by captains and registered players)
// ---------------------------------------------------------------------------------------------
// Returns ONLY the caller's own team. Access: the captain of a team in this tournament, or a user
// with a registration in this tournament. Everyone else (including the organizer, who is not a
// player) gets 403. A registered player without a team gets team: null plus their own status,
// never another team's data. A withdrawn player is never shown as a team member.
export async function getMyTeam(t: TournamentDoc, userId: string) {
  const [captainTeam, reg, player, purse] = await Promise.all([
    Team.findOne({ tournamentId: t._id, captainUserId: userId }).lean<TeamDoc>(),
    PlayerRegistration.findOne({ tournamentId: t._id, userId }).select("status displayName wantsCaptain").lean<{ status: string; displayName: string; wantsCaptain: boolean }>(),
    Player.findOne({ tournamentId: t._id, userId }).select("status teamId soldPrice withdrawnAt").lean<{ status: PlayerStatus; teamId: Types.ObjectId | null; soldPrice: number | null; withdrawnAt?: Date | null }>(),
    getAuctionPurse(t._id),
  ]);
  if (!captainTeam && !reg) throw new ApiError(403, "You are not registered in this tournament");

  let team: TeamDoc | null = captainTeam;
  if (!team && player && player.status !== "withdrawn" && player.teamId) {
    // Ownership check: the team must belong to THIS tournament.
    team = await Team.findOne({ _id: player.teamId, tournamentId: t._id }).lean<TeamDoc>();
  }

  const assigned = purse.totalPurse !== null;
  let players: { id: string; displayName: string; soldPrice: number | null; status: PlayerStatus; isYou: boolean }[] = [];
  let captain: CaptainInfo | null = null;
  if (team) {
    const [squad, captains] = await Promise.all([
      // Only players actually bought by THIS team.
      Player.find({ tournamentId: t._id, teamId: team._id, status: "sold" })
        .select("displayName soldPrice status userId")
        .sort({ updatedAt: 1, _id: 1 })
        .lean<{ _id: Types.ObjectId; userId: Types.ObjectId; displayName: string; soldPrice: number | null; status: PlayerStatus }[]>(),
      team.captainUserId ? loadCaptains(t._id, [team.captainUserId]) : Promise.resolve(new Map<string, CaptainInfo>()),
    ]);
    players = squad.map((p) => ({ id: String(p._id), displayName: p.displayName, soldPrice: p.soldPrice, status: p.status, isYou: String(p.userId) === userId }));
    captain = team.captainUserId ? captains.get(String(team.captainUserId)) ?? null : null;
  }

  return {
    tournament: { id: String(t._id), name: t.name, slug: t.slug, status: t.status },
    role: captainTeam ? ("captain" as const) : ("player" as const),
    registration: reg ? { status: reg.status, displayName: reg.displayName, wantsCaptain: !!reg.wantsCaptain } : null,
    player: player
      ? { status: player.status, soldPrice: player.status === "sold" ? player.soldPrice : null, withdrawnAt: player.withdrawnAt ?? null }
      : null,
    team: team
      ? {
          id: String(team._id),
          name: team.name,
          shortCode: team.shortCode,
          purse: assigned ? { initial: team.purse?.initial ?? 0, current: team.purse?.current ?? 0 } : null,
          purseAssigned: assigned,
          squadCount: team.squadCount ?? 0,
          captain,
        }
      : null,
    squad: { min: t.teamConfig?.minPlayers ?? null, max: t.teamConfig?.maxPlayers ?? null },
    auctionStatus: purse.auctionStatus,
    players,
  };
}

// Navbar: tournaments where the user captains a team.
export async function listMyCaptaincies(userId: string) {
  const teams = await Team.find({ captainUserId: userId }).select("tournamentId name shortCode").lean<TeamDoc[]>();
  if (teams.length === 0) return [];
  const tournaments = await Tournament.find({ _id: { $in: teams.map((x) => x.tournamentId) } })
    .select("name status")
    .lean<{ _id: Types.ObjectId; name: string; status: string }[]>();
  const byId = new Map(tournaments.map((x) => [String(x._id), x]));
  return teams
    .filter((x) => byId.has(String(x.tournamentId)))
    .map((x) => {
      const tt = byId.get(String(x.tournamentId))!;
      return { tournamentId: String(tt._id), tournamentName: tt.name, tournamentStatus: tt.status, teamId: String(x._id), teamName: x.name, shortCode: x.shortCode };
    });
}
