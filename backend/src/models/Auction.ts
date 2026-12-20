import { Schema, model, Types } from "mongoose";
import {
  AUCTION_STATUSES, AuctionStatus,
  AUTO_MANUAL, AutoManual,
} from "../types/enums.js";

export interface IAuction {
  tournamentId: Types.ObjectId;
  status: AuctionStatus;
  timeline: Date[];
  purseDetails: { totalPurse: number; basePrice: number };
  timer: number; // seconds between organizer's final call and "unsold" announcement
  bidIncrement: { currentPrice: number; increment: number }[];
  playerOrder: AutoManual;
  // The player sequence itself lives in Player.lotNumber.
  currentBidsEndAt: Date | null; // timestamp when the current bid ends
  bidRemainingMs: number | null; // countdown left while paused
  currentPlayerId: Types.ObjectId | null;
  currentOrder: number;
  currentAmount: number;
  currentTeamId: Types.ObjectId | null;
  // Bumped by EVERY state change (bid, lot start/close, pause/resume, config, admin edits).
  // A bid is only accepted if the version the client observed is still the current one.
  version?: number;
  // The last accepted bids of the lot on the block (newest last). Written in the same atomic
  // update as the bid itself, so the leading team, amount and history can never disagree.
  recentBids?: { seq: number; teamId: Types.ObjectId; amount: number; rid: string; at: Date }[];
}

const schema = new Schema<IAuction>(
  {
    tournamentId: {
      type: Schema.Types.ObjectId,
      ref: "Tournament",
      required: true,
      unique: true, // one auction per tournament
    },
    status: { type: String, enum: AUCTION_STATUSES, default: "draft", required: true },
    timeline: { type: [Date], default: [] },
    purseDetails: {
      totalPurse: { type: Number, required: true, min: 0 },
      basePrice: { type: Number, required: true, min: 0 },
    },
    timer: { type: Number, default: 10, min: 1 },
    bidIncrement: [
      {
        _id: false,
        currentPrice: { type: Number, required: true, min: 0 },
        increment: { type: Number, required: true, min: 1 },
      },
    ],
    playerOrder: { type: String, enum: AUTO_MANUAL, default: "auto" },
    currentBidsEndAt: { type: Date, default: null },
    bidRemainingMs: { type: Number, default: null },
    currentPlayerId: { type: Schema.Types.ObjectId, ref: "Player", default: null },
    currentOrder: { type: Number, default: 0, min: 0 },
    currentAmount: { type: Number, default: 0, min: 0 },
    currentTeamId: { type: Schema.Types.ObjectId, ref: "Team", default: null },
    version: { type: Number, default: 0, min: 0 },
    recentBids: {
      type: [{ _id: false, seq: Number, teamId: Schema.Types.ObjectId, amount: Number, rid: String, at: Date }],
      default: [],
    },
  },
  { timestamps: true }
);

export const Auction = model<IAuction>("Auction", schema);