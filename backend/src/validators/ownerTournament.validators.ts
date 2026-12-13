import { z } from "zod";
import { TOURNAMENT_STATUSES } from "../types/enums.js";
import { paginationSchema } from "./common.validators.js";

// GET /api/owner/tournaments?search=&status=&page=&limit=   (every status, drafts included)
export const ownerTournamentsQuerySchema = paginationSchema(20, 100).extend({
  search: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() : v),
    z.string().max(100, "Search must be at most 100 characters").optional()
  ),
  status: z.preprocess((v) => (v === "" ? undefined : v), z.enum(TOURNAMENT_STATUSES, { message: "Unknown status" }).optional()),
});

// DELETE /api/owner/tournaments/:id   body: { confirmName }
// The owner must type the tournament's exact name: the server checks it, not only the UI.
export const deleteTournamentBodySchema = z
  .object({
    confirmName: z.string({ message: "Type the tournament name to confirm" }).trim().min(1, "Type the tournament name to confirm").max(100),
  })
  .strict();

export type OwnerTournamentsQuery = z.infer<typeof ownerTournamentsQuerySchema>;
export type DeleteTournamentBody = z.infer<typeof deleteTournamentBodySchema>;
