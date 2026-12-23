// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.

import assert from "node:assert/strict";
import { test } from "node:test";
import { isIdentityRejected, restoreSession } from "../../lib/sessionRestore";

const gqlError = (message: string, extensions?: object, path?: string[]) =>
  Object.assign(new Error(message), { graphQLErrors: [{ message, extensions, path }] });
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function fixture(answers: (() => Promise<object | null>)[]) {
  const calls: string[] = [];
  const timers: { run: () => void; ms: number }[] = [];
  const state = { current: true, verified: 0 };
  const session = restoreSession<object>({
    verify: () => answers[Math.min(state.verified++, answers.length - 1)](),
    isCurrent: () => state.current,
    onRestored: () => calls.push("restored"),
    onRejected: () => calls.push("rejected"),
    onOffline: () => calls.push("offline"),
    schedule: (run, ms) => {
      const t = { run, ms };
      timers.push(t);
      return () => void timers.splice(timers.indexOf(t) >>> 0, 1);
    },
  });
  return { calls, timers, state, session };
}
const fails = (error: unknown) => async () => {
  throw error;
};

test("only Zenflows' 'not found' rejects an identity", () => {
  assert.equal(isIdentityRejected(gqlError("not found", undefined, ["personCheck"])), true);
  assert.equal(isIdentityRejected(gqlError("not found")), true);
  for (const error of [
    gqlError("Unable to reach the service.", { code: "NETWORK_ERROR" }),
    gqlError("HTTP 502", { code: "HTTP_ERROR", httpStatus: 502 }),
    gqlError("HTTP 404", { code: "HTTP_ERROR", httpStatus: 404 }),
    gqlError("HTTP 401", { code: "UNAUTHENTICATED", httpStatus: 401 }),
    gqlError("not found", undefined, ["somethingElse"]),
    new TypeError("Failed to fetch"),
    new DOMException("aborted", "AbortError"),
    undefined,
  ])
    assert.equal(isIdentityRejected(error), false, String(error));
});

test("a failed request keeps the session and retries until it is restored", async () => {
  const down = gqlError("HTTP 502", { code: "HTTP_ERROR", httpStatus: 502 });
  const { calls, timers } = fixture([fails(down), fails(new TypeError("Failed to fetch")), async () => ({})]);
  await flush();
  assert.deepEqual(calls, ["offline"]);
  const first = timers[0].ms;
  timers[0].run();
  await flush();
  assert.deepEqual(calls, ["offline", "offline"]);
  assert.ok(timers[0].ms > first);
  timers[0].run();
  await flush();
  assert.deepEqual(calls, ["offline", "offline", "restored"]);
  assert.equal(timers.length, 0);
});

test("an unknown person is rejected, and not asked about again", async () => {
  for (const answer of [fails(gqlError("not found", undefined, ["personCheck"])), async () => null]) {
    const { calls, timers, session, state } = fixture([answer]);
    await flush();
    session.retryNow();
    await flush();
    assert.deepEqual(calls, ["rejected"]);
    assert.equal(timers.length, 0);
    assert.equal(state.verified, 1);
  }
});

test("coming back online retries at once, one request at a time", async () => {
  const { calls, state, session, timers } = fixture([fails(new TypeError("offline")), async () => ({})]);
  await flush();
  session.retryNow();
  session.retryNow();
  await flush();
  assert.deepEqual(calls, ["offline", "restored"]);
  assert.equal(state.verified, 2);
  assert.equal(timers.length, 0);
});

test("a late answer never touches a session that was stopped or replaced", async () => {
  const stopped = fixture([async () => null]);
  stopped.session.stop();
  const replaced = fixture([async () => null]);
  replaced.state.current = false;
  await flush();
  assert.deepEqual([...stopped.calls, ...replaced.calls], []);
});
