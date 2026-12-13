import { z } from "zod";

const OBJECT_ID = /^[a-fA-F0-9]{24}$/;

const nameField = z
  .string({ message: "Team name is required" })
  .trim()
  .min(2, "Team name must be at least 2 characters")
  .max(60, "Team name must be at most 60 characters"); // matches Team.name maxlength

// Stored upper-case (the schema also upper-cases), so "csk" and "CSK" are the same code.
const shortCodeField = z
  .string({ message: "Short code is required" })
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{2,6}$/, "Short code must be 2-6 letters or digits"); // matches Team.shortCode maxlength

// .strict(): purse, squadCount, captainUserId, tournamentId sent by a client are REJECTED (400).
export const createTeamSchema = z.object({ name: nameField, shortCode: shortCodeField }).strict();

export const updateTeamSchema = z
  .object({ name: nameField.optional(), shortCode: shortCodeField.optional() })
  .strict()
  .refine((b) => b.name !== undefined || b.shortCode !== undefined, { message: "Nothing to update", path: ["body"] });

export const teamParamsSchema = z.object({
  id: z.string().regex(OBJECT_ID, "Invalid id"),
  teamId: z.string().regex(OBJECT_ID, "Invalid team id"),
});

// PUT /captain  { userId: "<id>" } assigns, { userId: null } removes.
export const assignCaptainSchema = z
  .object({
    userId: z.union([z.string().regex(OBJECT_ID, "Invalid user id"), z.null()], { message: "userId must be a user id or null" }),
  })
  .strict();

export type CreateTeamBody = z.infer<typeof createTeamSchema>;
export type UpdateTeamBody = z.infer<typeof updateTeamSchema>;
export type TeamParams = z.infer<typeof teamParamsSchema>;
export type AssignCaptainBody = z.infer<typeof assignCaptainSchema>;
