import { getValidated } from "../middleware/validate.js";
import * as teamService from "../services/team.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import type { AssignCaptainBody, CreateTeamBody, TeamParams, UpdateTeamBody } from "../validators/team.validators.js";

// GET /api/tournaments/:id/teams   (organizer)
export const list = asyncHandler(async (req, res) => {
  res.status(200).json(await teamService.listTeams(req.tournament!));
});

// POST /api/tournaments/:id/teams   (organizer)
export const create = asyncHandler(async (req, res) => {
  const body = getValidated<CreateTeamBody>(res, "body");
  const team = await teamService.createTeam(req.tournament!, body);
  res.status(201).json({ message: "Team created.", team });
});

// PATCH /api/tournaments/:id/teams/:teamId   (organizer)
export const update = asyncHandler(async (req, res) => {
  const { teamId } = getValidated<TeamParams>(res, "params");
  const team = await teamService.updateTeam(req.tournament!, teamId, getValidated<UpdateTeamBody>(res, "body"));
  res.status(200).json({ message: "Team updated.", team });
});

// DELETE /api/tournaments/:id/teams/:teamId   (organizer)
export const remove = asyncHandler(async (req, res) => {
  const { teamId } = getValidated<TeamParams>(res, "params");
  await teamService.deleteTeam(req.tournament!, teamId);
  res.status(200).json({ message: "Team deleted." });
});

// GET /api/tournaments/:id/teams/captain-candidates   (organizer)
export const captainCandidates = asyncHandler(async (req, res) => {
  res.status(200).json({ candidates: await teamService.listCaptainCandidates(req.tournament!) });
});

// PUT /api/tournaments/:id/teams/:teamId/captain  { userId: string | null }   (organizer)
export const setCaptain = asyncHandler(async (req, res) => {
  const { teamId } = getValidated<TeamParams>(res, "params");
  const { userId } = getValidated<AssignCaptainBody>(res, "body");
  const team = await teamService.setCaptain(req.tournament!, teamId, userId);
  res.status(200).json({ message: userId ? "Captain assigned." : "Captain removed.", team });
});

// GET /api/tournaments/:id/my-team   (captain of a team in this tournament)
export const myTeam = asyncHandler(async (req, res) => {
  res.status(200).json(await teamService.getMyTeam(req.tournament!, req.user!.id));
});

// GET /api/tournaments/captaincies   (any logged-in user; drives the navbar link)
export const myCaptaincies = asyncHandler(async (req, res) => {
  res.status(200).json({ captaincies: await teamService.listMyCaptaincies(req.user!.id) });
});
