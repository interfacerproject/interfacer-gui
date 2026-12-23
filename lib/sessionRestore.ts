// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// Re-validates a stored session on page load. The signing keys live only in this
// browser: they are dropped ONLY when Zenflows says that no person has this
// email and key. Anything else (network error, 5xx, a request aborted because
// the user left the page) says nothing about the keys: keep them and retry.

/** Everything a sign-in writes. A rejected session removes these, nothing else. */
export const SESSION_KEYS = [
  "eddsaPrivateKey",
  "ethereumPrivateKey",
  "reflowPrivateKey",
  "bitcoinPrivateKey",
  "ecdhPrivateKey",
  "seed",
  "ecdhPublicKey",
  "bitcoinPublicKey",
  "eddsaPublicKey",
  "reflowPublicKey",
  "ethereumAddress",
  "authId",
  "authName",
  "authUsername",
  "authEmail",
];

const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000];

/** Zenflows answered, and the answer is that this email + key is nobody's. */
export function isIdentityRejected(error: unknown): boolean {
  const errors = (error as { graphQLErrors?: { message?: string; path?: unknown[] }[] } | null)?.graphQLErrors;
  if (!Array.isArray(errors)) return false;
  return errors.some(
    e => e?.message?.trim().toLowerCase() === "not found" && (!e.path?.length || e.path[0] === "personCheck")
  );
}

export interface SessionRestoreDeps<Profile> {
  /** Resolves to null when the person does not exist. Must not write to storage. */
  verify: () => Promise<Profile | null>;
  /** False once the stored identity is no longer the one being verified. */
  isCurrent: () => boolean;
  onRestored: (profile: Profile) => void;
  onRejected: () => void;
  /** Called after each failed attempt; the keys are untouched. */
  onOffline: () => void;
  schedule?: (run: () => void, ms: number) => () => void;
}

const timer = (run: () => void, ms: number) => {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
};

/** Verifies now, then again with growing pauses until there is an answer. */
export function restoreSession<Profile>(deps: SessionRestoreDeps<Profile>) {
  const schedule = deps.schedule ?? timer;
  let done = false;
  let running = false;
  let failures = 0;
  let cancelTimer: (() => void) | undefined;

  const attempt = async () => {
    if (done || running) return;
    running = true;
    cancelTimer?.();
    let profile: Profile | null = null;
    let failure: { error: unknown } | undefined;
    try {
      profile = await deps.verify();
    } catch (error) {
      failure = { error };
    }
    running = false;
    // Signed out, or signed in as someone else, while the request was in flight.
    if (done || !deps.isCurrent()) return;

    if (failure && !isIdentityRejected(failure.error)) {
      const delay = RETRY_DELAYS_MS[Math.min(failures++, RETRY_DELAYS_MS.length - 1)];
      cancelTimer = schedule(attempt, delay);
      deps.onOffline();
      return;
    }
    done = true;
    if (profile) deps.onRestored(profile);
    else deps.onRejected();
  };

  attempt();
  return {
    retryNow: attempt,
    stop: () => {
      done = true;
      cancelTimer?.();
    },
  };
}
