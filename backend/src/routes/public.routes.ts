import { Router } from "express";
import * as publicTournaments from "../controllers/public.controller.js";
import { validate } from "../middleware/validate.js";
import { publicListQuerySchema } from "../validators/tournament.validators.js";

import { userFromCookie } from "../services/eligibility.js";
import { teamsOverview } from "../services/teamsOverview.js";

const router = Router();

// No requireAuth: anyone may call these. Responses use explicit safe DTOs only.
router.get("/tournaments", validate({ query: publicListQuerySchema }), publicTournaments.listPublicTournaments);
router.get("/tournaments/:slug", publicTournaments.getPublicTournament);

router.get("/tournaments/:slug/teams", async (req, res, next) => {
  try {
    res.json(await teamsOverview(String(req.params.slug), await userFromCookie(req.headers.cookie)));
  } catch (e) {
    next(e);
  }
});

export default router;
