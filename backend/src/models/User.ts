import { Schema, model } from "mongoose";
import { USER_ROLES, UserRole } from "../types/enums.js";
import { bustSessions } from "../utils/sessionStore.js";

export interface IUser {
  username: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  secureCodeHash: string;
  tokenVersion: number;
  failedAttempts: number;
  lockedUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    username: { type: String, required: true, trim: true, minlength: 2, maxlength: 50 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: USER_ROLES, default: "user", required: true },
    secureCodeHash: { type: String, required: true, select: false },
    tokenVersion: { type: Number, default: 0, min: 0 },
    failedAttempts: { type: Number, default: 0, min: 0 },
    lockedUntil: { type: Date, default: null }, // null = not locked
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.passwordHash;
        delete ret.secureCodeHash;
        return ret;
      },
    },
  }
);

// Only one owner account may exist
userSchema.index(
  { role: 1 },
  { unique: true, partialFilterExpression: { role: "owner" } }
);

// Any write to a user (logout and password reset bump tokenVersion, role changes, deletion)
// drops cached sessions BEFORE and AFTER the write, so revocation is immediate in this process.
for (const op of ["updateOne", "updateMany", "findOneAndUpdate", "findOneAndReplace", "findOneAndDelete", "deleteOne", "deleteMany"] as const) {
  userSchema.pre(op, bustSessions);
  userSchema.post(op, bustSessions);
}
userSchema.pre("save", bustSessions);
userSchema.post("save", bustSessions);

export const User = model<IUser>("User", userSchema);