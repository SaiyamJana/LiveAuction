import type { Types } from "mongoose";
import { Player, PlayerRegistration, Team, Tournament, User } from "../models/index.js";
import type { TournamentDoc } from "../middleware/tournamentAccess.js";
import { getValidated } from "../middleware/validate.js";
import { deleteTournamentPermanently } from "../services/tournamentDeletion.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import type { ObjectIdParams } from "../validators/common.validators.js";
import type { DeleteTournamentBody, OwnerTournamentsQuery } from "../validators/ownerTournament.validators.js";

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// GET /api/owner/tournaments?search=&status=&page=&limit=   (owner only)
export const listTournaments = asyncHandler(async (_req, res) => {
  const { search, status, page, limit } = getValidated<OwnerTournamentsQuery>(res, "query");
  const filter: Record<string, unknown> = {};
  if (status) filter.status = status;
  if (search) filter.name = { $regex: escapeRegex(search), $options: "i" }; // escaped: no regex injection

  const [docs, total, grouped] = await Promise.all([
    Tournament.find(filter)
      .select("name slug visibility status organizer_id createdAt updatedAt")
      .sort({ updatedAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean<TournamentDoc[]>(),
    Tournament.countDocuments(filter),
    Tournament.aggregate<{ _id: string; count: number }>([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
  ]);

  const ids = docs.map((d) => d._id);
  const organizerIds = [...new Set(docs.map((d) => String(d.organizer_id)))];
  const [organizers, regCounts, playerCounts, teamCounts] = await Promise.all([
    organizerIds.length ? User.find({ _id: { $in: organizerIds } }).select("username email").lean<{ _id: Types.ObjectId; username: string; email: string }[]>() : [],
    ids.length ? PlayerRegistration.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { tournamentId: { $in: ids } } }, { $group: { _id: "$tournamentId", n: { $sum: 1 } } }]) : [],
    ids.length ? Player.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { tournamentId: { $in: ids } } }, { $group: { _id: "$tournamentId", n: { $sum: 1 } } }]) : [],
    ids.length ? Team.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { tournamentId: { $in: ids } } }, { $group: { _id: "$tournamentId", n: { $sum: 1 } } }]) : [],
  ]);
  const orgBy = new Map(organizers.map((o) => [String(o._id), o]));
  const count = (rows: { _id: Types.ObjectId; n: number }[]) => new Map(rows.map((r) => [String(r._id), r.n]));
  const regBy = count(regCounts);
  const playerBy = count(playerCounts);
  const teamBy = count(teamCounts);

  const counts: Record<string, number> = { total: 0 };
  for (const row of grouped) {
    counts[row._id] = row.count;
    counts.total += row.count;
  }

  res.status(200).json({
    tournaments: docs.map((d) => {
      const org = orgBy.get(String(d.organizer_id));
      return {
        id: String(d._id),
        name: d.name,
        slug: d.slug,
        visibility: d.visibility,
        status: d.status,
        // null when the organizer deleted their account
        organizer: org ? { id: String(org._id), username: org.username, email: org.email } : null,
        stats: { registrations: regBy.get(String(d._id)) ?? 0, players: playerBy.get(String(d._id)) ?? 0, teams: teamBy.get(String(d._id)) ?? 0 },
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
      };
    }),
    counts,
    page,
    limit,
    total,
    hasMore: page * limit < total,
  });
});

// DELETE /api/owner/tournaments/:id   body { confirmName }   (owner only, permanent)
export const deleteTournament = asyncHandler(async (_req, res) => {
  const { id } = getValidated<ObjectIdParams>(res, "params");
  const { confirmName } = getValidated<DeleteTournamentBody>(res, "body");
  const summary = await deleteTournamentPermanently(id, confirmName);
  res.status(200).json({ message: `"${summary.tournament.name}" was permanently deleted.`, ...summary });
});
