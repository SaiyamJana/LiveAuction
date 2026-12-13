import { Router } from "express";
import * as auction from "../controllers/auction.controller.js";
import { validate } from "../middleware/validate.js";
import { auctionConfigSchema, auctionOrderSchema, auctionStatusSchema } from "../validators/auction.validators.js";

// Mounted at /api/tournaments/:id/auction AFTER validate + loadTournament + requireOrganizer.
const router = Router({ mergeParams: true });

router.get("/", auction.get);
router.put("/", validate({ body: auctionConfigSchema }), auction.saveConfig);
router.put("/order", validate({ body: auctionOrderSchema }), auction.saveOrder);
router.patch("/status", validate({ body: auctionStatusSchema }), auction.changeStatus);

export default router;
