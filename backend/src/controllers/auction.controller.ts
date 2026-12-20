import { getValidated } from "../middleware/validate.js";
import * as admin from "../services/auctionAdmin.service.js";
import * as setup from "../services/auctionSetup.service.js";
import { changeAuctionStatus } from "../services/auctionState.js";
import type { Request } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import type { AuctionConfigBody, AuctionOrderBody, AuctionStatusBody, HistoryQuery, MovesBody } from "../validators/auction.validators.js";

const actor = (req: Request) => ({ id: req.user!.id, name: req.user!.username });

// Every handler returns the full overview so the client never shows stale state.

// GET /api/tournaments/:id/auction
export const get = asyncHandler(async (req, res) => {
  res.status(200).json(await setup.getOverview(req.tournament!));
});

// PUT /api/tournaments/:id/auction
export const saveConfig = asyncHandler(async (req, res) => {
  const effects = await setup.saveConfig(req.tournament!, getValidated<AuctionConfigBody>(res, "body"), actor(req));
  res.status(200).json({ message: "Auction configuration saved.", effects, ...(await setup.getOverview(req.tournament!)) });
});

// PUT /api/tournaments/:id/auction/order
export const saveOrder = asyncHandler(async (req, res) => {
  await setup.saveOrder(req.tournament!, getValidated<AuctionOrderBody>(res, "body"), actor(req));
  res.status(200).json({ message: "Player order saved.", ...(await setup.getOverview(req.tournament!)) });
});

// PATCH /api/tournaments/:id/auction/status
export const changeStatus = asyncHandler(async (req, res) => {
  const { status } = getValidated<AuctionStatusBody>(res, "body");
  const tournament = await changeAuctionStatus(req.tournament!, status, actor(req));
  res.status(200).json({ message: `Auction is now ${status}.`, ...(await setup.getOverview(tournament)) });
});

// GET /api/tournaments/:id/auction/admin/rosters
export const rosters = asyncHandler(async (req, res) => {
  res.status(200).json(await admin.getRosters(req.tournament!));
});

// POST /api/tournaments/:id/auction/admin/moves
export const moves = asyncHandler(async (req, res) => {
  res.status(200).json(await admin.applyMoves(req.tournament!, getValidated<MovesBody>(res, "body"), actor(req)));
});

// GET /api/tournaments/:id/auction/admin/history
export const history = asyncHandler(async (req, res) => {
  res.status(200).json(await admin.getHistory(req.tournament!, getValidated<HistoryQuery>(res, "query")));
});
