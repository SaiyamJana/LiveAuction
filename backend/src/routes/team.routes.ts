import { Router } from "express";
import * as teams from "../controllers/team.controller.js";
import { validate } from "../middleware/validate.js";
import { assignCaptainSchema, createTeamSchema, teamParamsSchema, updateTeamSchema } from "../validators/team.validators.js";

// Mounted at /api/tournaments/:id/teams AFTER validate + loadTournament + requireOrganizer
// (see tournament.routes.ts), so every route here is organizer-only for THIS tournament.
const router = Router({ mergeParams: true });

router.get("/", teams.list);
router.post("/", validate({ body: createTeamSchema }), teams.create);
// Declared before "/:teamId" so it is never read as an id.
router.get("/captain-candidates", teams.captainCandidates);
router.patch("/:teamId", validate({ params: teamParamsSchema, body: updateTeamSchema }), teams.update);
router.delete("/:teamId", validate({ params: teamParamsSchema }), teams.remove);
router.put("/:teamId/captain", validate({ params: teamParamsSchema, body: assignCaptainSchema }), teams.setCaptain);

export default router;
