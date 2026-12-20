import type { ClientSession, Types } from "mongoose";
import { AuctionAudit } from "../models/index.js";
import type { AuditOp } from "../models/AuctionAudit.js";

export interface Actor { id: string; name: string }

interface Entry {
  tournamentId: Types.ObjectId | string;
  actor: Actor;
  op: AuditOp;
  summary: string;
  details?: Record<string, unknown>;
}

const doc = (e: Entry) => ({
  tournamentId: e.tournamentId, actorId: e.actor.id, actorName: e.actor.name.slice(0, 80),
  op: e.op, summary: e.summary.slice(0, 500), details: e.details ?? {},
});

// Inside a transaction: the audit row commits or rolls back together with the change it describes.
export async function writeAudit(e: Entry, session: ClientSession): Promise<void> {
  await AuctionAudit.create([doc(e)], { session });
}

// For changes that are a single atomic write already (pause/resume): never blocks the response.
export function writeAuditQuiet(e: Entry): void {
  AuctionAudit.create([doc(e)]).catch((err: unknown) => console.error("audit write failed:", (err as Error).name));
}
