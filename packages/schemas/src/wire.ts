import { z } from "zod";
import { change, nodeId } from "./rows.js";

const serverTime = z.number().int().nonnegative();

/** A client's unpushed batch, sent to POST /push. */
export const pushRequest = z.strictObject({
  node: nodeId,
  changes: z.array(change),
});
export type PushRequest = z.infer<typeof pushRequest>;

/** The push reply, with the server's clock in epoch milliseconds. */
export const pushResponse = z.strictObject({
  accepted: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
  now: serverTime,
});
export type PushResponse = z.infer<typeof pushResponse>;

/** The query for GET /pull. */
export const pullRequest = z.strictObject({
  since: z.coerce.number().int().nonnegative().default(0),
  node: nodeId,
});
export type PullRequest = z.infer<typeof pullRequest>;

/** The pull reply, with the feed after `since` and the server's clock. */
export const pullResponse = z.strictObject({
  changes: z.array(change),
  seq: z.number().int().nonnegative(),
  now: serverTime,
});
export type PullResponse = z.infer<typeof pullResponse>;
