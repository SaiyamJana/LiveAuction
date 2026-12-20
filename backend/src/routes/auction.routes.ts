import { Router } from "express";
import * as auction from "../controllers/auction.controller.js";
import { validate } from "../middleware/validate.js";
import { auctionConfigSchema, auctionOrderSchema, auctionStatusSchema, historyQuerySchema, movesSchema } from "../validators/auction.validators.js";

// Mounted at /api/tournaments/:id/auction AFTER validate + loadTournament + requireOrganizer.
const router = Router({ mergeParams: true });

router.get("/", auction.get);
router.put("/", validate({ body: auctionConfigSchema }), auction.saveConfig);
router.put("/order", validate({ body: auctionOrderSchema }), auction.saveOrder);
// Organizer console: roster corrections and the administrative history.
router.get("/admin/rosters", auction.rosters);
router.post("/admin/moves", validate({ body: movesSchema }), auction.moves);
router.get("/admin/history", validate({ query: historyQuerySchema }), auction.history);
router.patch("/status", validate({ body: auctionStatusSchema }), auction.changeStatus);

export default router;
