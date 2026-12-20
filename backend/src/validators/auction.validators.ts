import { z } from "zod";
import { AUCTION_STATUSES, AUTO_MANUAL } from "../types/enums.js";

const MAX_AMOUNT = 1_000_000_000_000;

const amount = (label: string, min = 1) =>
  z
    .number({ message: `${label} must be a number` })
    .int(`${label} must be a whole number`)
    .min(min, `${label} must be at least ${min}`)
    .max(MAX_AMOUNT, `${label} is too large`);

export const auctionConfigSchema = z
  .object({
    totalPurse: amount("Total purse"),
    basePrice: amount("Base price"),
    timer: amount("Timer").max(3600, "Timer cannot exceed 3600 seconds"),
    bidIncrement: z
      .array(z.object({ currentPrice: amount("From price", 0), increment: amount("Increment") }).strict())
      .min(1, "Add at least one bid increment row")
      .max(20, "At most 20 increment rows"),
    timeline: z
      .array(z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Enter a valid date and time"))
      .max(20, "At most 20 timeline entries"),
    playerOrder: z.enum(AUTO_MANUAL),
    // Only used while the auction is live or paused: what happens to the countdown of the lot on the block.
    //   keep    (default) the running countdown is untouched; the new timer applies to the next bid / lot.
    //   restart the current lot gets the full new timer right now.
    timerPolicy: z.enum(["keep", "restart"]).optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    const fail = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });

    if (body.basePrice > body.totalPurse) fail(["basePrice"], "Base price cannot exceed the total purse");

    // "From price" rows define the ranges [from, next from). Strictly ascending = no overlap.
    body.bidIncrement.forEach((row, i) => {
      if (i === 0 && row.currentPrice !== body.basePrice) {
        fail(["bidIncrement", 0, "currentPrice"], "The first row must start at the base price");
      }
      if (i > 0 && row.currentPrice <= body.bidIncrement[i - 1].currentPrice) {
        fail(["bidIncrement", i, "currentPrice"], "Must be higher than the row above (ranges cannot overlap)");
      }
      if (row.currentPrice > body.totalPurse) fail(["bidIncrement", i, "currentPrice"], "Cannot exceed the total purse");
    });

    const seen = new Set<number>();
    body.timeline.forEach((value, i) => {
      const time = Date.parse(value);
      if (seen.has(time)) fail(["timeline", i], "Duplicate timeline entry");
      seen.add(time);
    });
  });

export const auctionOrderSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("auto") }).strict(), // the server shuffles
  z
    .object({
      mode: z.literal("manual"),
      playerIds: z.array(z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid player id")).max(5000),
    })
    .strict(),
]);

const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid id");

// One organizer correction. Several can be sent together and are applied all-or-nothing.
export const roleMoveSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("transfer"), playerId: objectId, toTeamId: objectId }).strict(),
  z.object({ action: z.literal("release"), playerId: objectId, to: z.enum(["unsold", "pending"]) }).strict(),
  z.object({ action: z.literal("assign"), playerId: objectId, toTeamId: objectId, price: amount("Price", 0) }).strict(),
  z.object({ action: z.literal("setPrice"), playerId: objectId, price: amount("Price", 0) }).strict(),
]);

export const movesSchema = z
  .object({
    moves: z.array(roleMoveSchema).min(1, "Choose at least one change").max(50, "At most 50 changes at once"),
    note: z.string().trim().max(200, "Note is too long").optional(),
    // Optional guard: refuse if the auction changed since the organizer loaded the rosters.
    expectedVersion: z.number().int().min(0).optional(),
  })
  .strict();

export const historyQuerySchema = z
  .object({
    before: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict();

export const auctionStatusSchema = z.object({ status: z.enum(AUCTION_STATUSES) }).strict();

export type AuctionConfigBody = z.infer<typeof auctionConfigSchema>;
export type AuctionOrderBody = z.infer<typeof auctionOrderSchema>;
export type MovesBody = z.infer<typeof movesSchema>;
export type HistoryQuery = z.infer<typeof historyQuerySchema>;
export type AuctionStatusBody = z.infer<typeof auctionStatusSchema>;
