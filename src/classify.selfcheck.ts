import {
  backoffDelayMs,
  classifyFailure,
  isRetryable,
  resolveRetryPolicy,
} from "./classify.js";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

// APP_ASSERTION — no retry
{
  const c = classifyFailure({
    exitCode: 1,
    stdout: "Error: expect(received).toBe(expected)",
    stderr: "",
    timedOut: false,
  });
  assert(c.failureClass === "APP_ASSERTION", `got ${c.failureClass}`);
  const p = resolveRetryPolicy({ maxAttempts: 3 });
  assert(!isRetryable(c.failureClass, p, 1), "assertion should not retry");
}

// APP_NAV_TIMEOUT — retry
{
  const c = classifyFailure({
    exitCode: 1,
    stdout: 'page.goto: Timeout 30000ms exceeded. navigating to "x"',
    stderr: "",
    timedOut: false,
  });
  assert(c.failureClass === "APP_NAV_TIMEOUT", `got ${c.failureClass}`);
  const p = resolveRetryPolicy({ maxAttempts: 3 });
  assert(isRetryable(c.failureClass, p, 1), "nav timeout should retry");
  assert(!isRetryable(c.failureClass, p, 3), "exhausted attempts");
}

// INFRA_TIMEOUT
{
  const c = classifyFailure({
    exitCode: 124,
    stdout: "",
    stderr: "timed out",
    timedOut: true,
  });
  assert(c.failureClass === "INFRA_TIMEOUT", `got ${c.failureClass}`);
}

// backoff
{
  const p = resolveRetryPolicy({ backoffMs: 500, backoffFactor: 2, maxBackoffMs: 10_000 });
  assert(backoffDelayMs(p, 1) === 500, "a1");
  assert(backoffDelayMs(p, 2) === 1000, "a2");
  assert(backoffDelayMs(p, 3) === 2000, "a3");
}

console.log("classify self-check: ok");
