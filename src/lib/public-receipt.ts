import { z } from "zod";
import { PUNDIT_IDS } from "./pundit/types";

export const receiptId = z.uuid();
export const publicReceipt = z.strictObject({
  id: receiptId,
  pundit_id: z.enum(PUNDIT_IDS),
  kickoff_at: z.iso.datetime({ offset: true }),
  locked_at: z.iso.datetime({ offset: true }),
  home: z.string().min(1),
  away: z.string().min(1),
  homeScore: z.number().int().nonnegative(),
  awayScore: z.number().int().nonnegative(),
  status: z.enum(["correct", "partly_correct", "wrong"]),
  call: z.string().min(1),
  observation: z.string().min(1),
  verdict: z.string().min(1),
});
export type PublicReceipt = z.infer<typeof publicReceipt>;
export const RECEIPT_PAGE_SIZE = 25;
