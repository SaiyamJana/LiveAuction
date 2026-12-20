import { Schema, model, Types } from "mongoose";
import { PLAYER_STATUSES, PlayerStatus } from "../types/enums.js";


//This model will alter during auction
export interface IPlayer {
  tournamentId: Types.ObjectId;
  userId: Types.ObjectId;
  registrationId: Types.ObjectId;
  displayName: string;
  status: PlayerStatus;
  teamId: Types.ObjectId | null;
  soldPrice: number | null;
  // Set when the organizer withdraws the player. The PlayerRegistration stays "accepted":
  // acceptance and a later withdrawal are separate events, and the registration is history.
  withdrawnAt?: Date | null;
  // Position in the auction sequence (1-based). Absent until ordered; removed on withdrawal.
  lotNumber?: number;
}

const schema = new Schema<IPlayer>(
  {
    tournamentId: { type: Schema.Types.ObjectId, ref: "Tournament", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    registrationId: {
      type: Schema.Types.ObjectId,
      ref: "PlayerRegistration",
      required: true,
      unique: true,
    },
    displayName: { type: String, required: true, trim: true, maxlength: 50 },
    status: { type: String, enum: PLAYER_STATUSES, default: "pending", required: true },
    teamId: { type: Schema.Types.ObjectId, ref: "Team", default: null },
    soldPrice: { type: Number, default: null, min: 0 },
    withdrawnAt: { type: Date, default: null },
    lotNumber: { type: Number, min: 1 }, // no default, so unordered players are not indexed
  },
  { timestamps: true }
);

schema.index({ tournamentId: 1, userId: 1 }, { unique: true });// unique user per tournament
schema.index({ tournamentId: 1, status: 1 });// for finding players by status in a tournament
// Next lot on the block: pending players of a tournament in lot order (index-ordered, no in-memory sort).
schema.index({ tournamentId: 1, status: 1, lotNumber: 1 });
// "Recently sold" / unsold lists sorted by last change.
schema.index({ tournamentId: 1, status: 1, updatedAt: -1 });
schema.index({ teamId: 1 });// for finding players in a team
// Lot positions are unique within one tournament (only players that have one are indexed).
schema.index(
  { tournamentId: 1, lotNumber: 1 },
  { unique: true, partialFilterExpression: { lotNumber: { $type: "number" } } }
);

export const Player = model<IPlayer>("Player", schema);