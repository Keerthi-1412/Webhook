import { randomUUID } from "node:crypto";
import type { DeliveryKind } from "@webhook-lab/shared";
import type { Db } from "../db/client.js";
import { deliveryJobs } from "../db/schema.js";

// Adds a job to the queue, due now unless runAt is set.
export function enqueueDeliveryJob(
  db: Db,
  params: {
    eventId: string;
    endpointId: string;
    kind: DeliveryKind;
    targetUrl: string;
    attemptNumber: number;
    runAt?: string;
  },
): string {
  const id = randomUUID();
  db
    .insert(deliveryJobs)
    .values({
      id,
      eventId: params.eventId,
      endpointId: params.endpointId,
      kind: params.kind,
      targetUrl: params.targetUrl,
      attemptNumber: params.attemptNumber,
      runAt: params.runAt ?? new Date().toISOString(),
      lockedAt: null,
      lockedBy: null,
      state: "queued",
    })
    .run();
  return id;
}
