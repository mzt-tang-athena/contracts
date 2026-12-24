import { z } from "zod";
import { changeKey } from "./change-key.js";
import { nodeId } from "./rows.js";

const serverTime = z.number().int().nonnegative();

export const rejectReasons = ["ahead", "rule", "schema"] as const;
export type RejectReason = (typeof rejectReasons)[number];

export const rejection = z.object({
  change: z.unknown().refine((value) => changeKey(value) !== null, {
    message: "a rejection names the change it refused by stamp, table, row and column",
  }),
  reason: z.string(),
  message: z.string(),
});
export type Rejection = z.infer<typeof rejection>;

/** A client's unpushed batch, sent to POST /push. */
export const pushRequest = z.strictObject({
  node: nodeId,
  changes: z.array(z.unknown()),
});
export type PushRequest = z.infer<typeof pushRequest>;

/** The push reply, with the server's clock in epoch milliseconds. */
export const pushResponse = z.strictObject({
  accepted: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
  now: serverTime,
  rejected: z.array(rejection).default([]),
});
export type PushResponse = z.input<typeof pushResponse>;

/** The query for GET /pull. */
export const pullRequest = z.strictObject({
  since: z.coerce.number().int().nonnegative().default(0),
  node: nodeId,
});
export type PullRequest = z.infer<typeof pullRequest>;

/** The pull reply, with the feed after `since` and the server's clock. */
export const pullResponse = z.strictObject({
  changes: z.array(z.unknown()),
  seq: z.number().int().nonnegative(),
  now: serverTime,
});
export type PullResponse = z.infer<typeof pullResponse>;
