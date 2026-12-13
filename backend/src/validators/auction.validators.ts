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

export const auctionStatusSchema = z.object({ status: z.enum(AUCTION_STATUSES) }).strict();

export type AuctionConfigBody = z.infer<typeof auctionConfigSchema>;
export type AuctionOrderBody = z.infer<typeof auctionOrderSchema>;
export type AuctionStatusBody = z.infer<typeof auctionStatusSchema>;
