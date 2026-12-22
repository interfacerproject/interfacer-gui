// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AcceptContributionResult, InterfacerClient } from "@dyne/interfacer-client";

function unsupported(): Error & { code: string } {
  return Object.assign(new Error("This service cannot accept contributions atomically yet."), { code: "UNSUPPORTED" });
}

/**
 * Accept a contribution with the backend's one-transaction mutation. Fails
 * closed when the SDK lacks it: the legacy events-then-satisfactions sequence
 * can partially commit and duplicate on retry, so it is never a fallback. No
 * automatic retry; the backend returns the same events for an accepted proposal.
 */
export async function acceptContribution(
  client: Pick<InterfacerClient, "resources"> | null | undefined,
  proposalId: string
): Promise<AcceptContributionResult> {
  const resources = client?.resources as Partial<InterfacerClient["resources"]> | undefined;
  if (typeof resources?.acceptContribution !== "function") throw unsupported();
  return resources.acceptContribution(proposalId);
}

/**
 * Which accept conflict Zenflows reported (zenflows #91), when it is one the
 * owner can act on: a sold-out origin, or a proposal already decided.
 */
export type AcceptConflict = "origin_not_on_hand" | "proposal_not_pending";
export function acceptConflict(error: unknown): AcceptConflict | undefined {
  const reason = (error as { graphQLErrors?: Array<{ extensions?: { reason?: unknown } }> } | null)?.graphQLErrors?.[0]
    ?.extensions?.reason;
  return reason === "origin_not_on_hand" || reason === "proposal_not_pending" ? reason : undefined;
}

export interface FollowUp {
  name: string;
  run: () => Promise<unknown>;
}

/** Run every step after a confirmed write; returns the names of the failed ones. */
export async function runFollowUps(steps: FollowUp[]): Promise<string[]> {
  const failed: string[] = [];
  for (const step of steps) {
    try {
      await step.run();
    } catch (error) {
      console.error(`Follow-up "${step.name}" failed:`, error);
      failed.push(step.name);
    }
  }
  return failed;
}
