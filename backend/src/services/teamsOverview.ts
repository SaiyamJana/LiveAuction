import { Player, Team, Tournament, User } from "../models/index.js";
import { ApiError } from "../utils/ApiError.js";

export async function teamsOverview(slug: string, userId?: string) {
  const t = await Tournament.findOne({ slug }).select("name slug visibility status organizer_id").lean();
  if (!t) throw new ApiError(404, "Tournament not found");
  const teams = await Team.find({ tournamentId: t._id }).sort({ name: 1 }).lean();
  const isMember = !!userId && (String(t.organizer_id) === userId || teams.some((x) => String(x.captainUserId) === userId));
  if (!isMember && (t.visibility !== "public" || t.status === "draft")) throw new ApiError(404, "Tournament not found");
  const [users, players] = await Promise.all([
    User.find({ _id: { $in: teams.map((x) => x.captainUserId).filter(Boolean) } }).select("username").lean(),
    Player.find({ tournamentId: t._id, status: "sold" }).select("displayName teamId soldPrice").lean(),
  ]);
  const cap = new Map(users.map((u) => [String(u._id), u.username]));
  return {
    tournament: { id: String(t._id), name: t.name, slug: t.slug, status: t.status },
    teams: teams.map((x) => ({
      id: String(x._id), name: x.name, shortCode: x.shortCode, captain: cap.get(String(x.captainUserId)) ?? null,
      purse: x.purse.current, squadCount: x.squadCount,
      members: players.filter((p) => String(p.teamId) === String(x._id)).map((p) => ({ name: p.displayName, price: p.soldPrice })),
    })),
  };
}
