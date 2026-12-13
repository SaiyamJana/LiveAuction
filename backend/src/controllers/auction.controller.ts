import { getValidated } from "../middleware/validate.js";
import * as setup from "../services/auctionSetup.service.js";
import { changeAuctionStatus } from "../services/auctionState.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import type { AuctionConfigBody, AuctionOrderBody, AuctionStatusBody } from "../validators/auction.validators.js";

// Every handler returns the full overview so the client never shows stale state.

// GET /api/tournaments/:id/auction
export const get = asyncHandler(async (req, res) => {
  res.status(200).json(await setup.getOverview(req.tournament!));
});

// PUT /api/tournaments/:id/auction
export const saveConfig = asyncHandler(async (req, res) => {
  await setup.saveConfig(req.tournament!, getValidated<AuctionConfigBody>(res, "body"));
  res.status(200).json({ message: "Auction configuration saved.", ...(await setup.getOverview(req.tournament!)) });
});

// PUT /api/tournaments/:id/auction/order
export const saveOrder = asyncHandler(async (req, res) => {
  await setup.saveOrder(req.tournament!, getValidated<AuctionOrderBody>(res, "body"));
  res.status(200).json({ message: "Player order saved.", ...(await setup.getOverview(req.tournament!)) });
});

// PATCH /api/tournaments/:id/auction/status
export const changeStatus = asyncHandler(async (req, res) => {
  const { status } = getValidated<AuctionStatusBody>(res, "body");
  const tournament = await changeAuctionStatus(req.tournament!, status);
  res.status(200).json({ message: `Auction is now ${status}.`, ...(await setup.getOverview(tournament)) });
});
