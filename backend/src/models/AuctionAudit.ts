import { Schema, model, Types } from "mongoose";

export const AUDIT_OPS = [
  "config_update", "order_update", "status_change", "timer_restart", "player_moves", "lot_closed",
] as const;
export type AuditOp = (typeof AUDIT_OPS)[number];

// Append-only record of every organizer action on a running auction. Bids live in their own
// collection and are never touched by administrative edits.
export interface IAuctionAudit {
  tournamentId: Types.ObjectId;
  actorId: Types.ObjectId;
  actorName: string;
  op: AuditOp;
  summary: string;
  // Previous and new values, plus financial adjustments. Plain JSON, never secrets.
  details: Record<string, unknown>;
  createdAt: Date;
}

const schema = new Schema<IAuctionAudit>(
  {
    tournamentId: { type: Schema.Types.ObjectId, ref: "Tournament", required: true },
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actorName: { type: String, required: true, maxlength: 80 },
    op: { type: String, enum: AUDIT_OPS, required: true },
    summary: { type: String, required: true, maxlength: 500 },
    details: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

schema.index({ tournamentId: 1, _id: -1 }); // newest first, cursor pagination by _id

export const AuctionAudit = model<IAuctionAudit>("AuctionAudit", schema);
