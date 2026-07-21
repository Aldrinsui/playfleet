import type { FailureClass, RetryPolicy } from "./db/schema.js";

export type ClassifyInput = {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
};

export type Classification = {
  failureClass: FailureClass;
  /** One-line explanation (interview-friendly). */
  reason: string;
  /** Confidence 0–1 for debugging / future ML — heuristics only for now. */
  confidence: number;
};

export type ResolvedRetryPolicy = {
  maxAttempts: number;
  backoffMs: number;
  backoffFactor: number;
  maxBackoffMs: number;
};

export const DEFAULT_RETRY_POLICY: ResolvedRetryPolicy = {
  maxAttempts: 3,
  backoffMs: 500,
  backoffFactor: 2,
  maxBackoffMs: 30_000,
};

/**
 * Which classes are retryable by default.
 * APP_ASSERTION is NOT retried — that is the product differentiator vs blind CI retry.
 */
export const RETRYABLE_BY_DEFAULT: ReadonlySet<FailureClass> = new Set<FailureClass>([
  "INFRA_BROWSER_CRASH",
  "INFRA_TIMEOUT",
  "INFRA_WORKER",
  "APP_NAV_TIMEOUT",
  "UNKNOWN",
]);

export function resolveRetryPolicy(
  override?: RetryPolicy | null,
): ResolvedRetryPolicy {
  return {
    maxAttempts: clampInt(override?.maxAttempts, 1, 20, DEFAULT_RETRY_POLICY.maxAttempts),
    backoffMs: clampInt(override?.backoffMs, 0, 300_000, DEFAULT_RETRY_POLICY.backoffMs),
    backoffFactor: override?.backoffFactor && override.backoffFactor > 0
      ? override.backoffFactor
      : DEFAULT_RETRY_POLICY.backoffFactor,
    maxBackoffMs: clampInt(
      override?.maxBackoffMs,
      0,
      600_000,
      DEFAULT_RETRY_POLICY.maxBackoffMs,
    ),
  };
}

export function backoffDelayMs(
  policy: ResolvedRetryPolicy,
  /** attemptNumber that just failed (1-based). */
  failedAttemptNumber: number,
): number {
  // Delay before starting the *next* attempt.
  const exp = Math.max(0, failedAttemptNumber - 1);
  const raw = policy.backoffMs * policy.backoffFactor ** exp;
  return Math.min(policy.maxBackoffMs, Math.round(raw));
}

export function isRetryable(
  failureClass: FailureClass,
  policy: ResolvedRetryPolicy,
  attemptCountAfterThis: number,
): boolean {
  if (attemptCountAfterThis >= policy.maxAttempts) return false;
  return RETRYABLE_BY_DEFAULT.has(failureClass);
}

/**
 * Heuristic classifier — rule order matters (first match wins).
 * Keep this boring and explainable in a 60s interview whiteboard.
 */
export function classifyFailure(input: ClassifyInput): Classification {
  const blob = `${input.stdout}\n${input.stderr}`.toLowerCase();

  if (input.timedOut || input.exitCode === 124) {
    return {
      failureClass: "INFRA_TIMEOUT",
      reason: "Worker wall-clock timeout or exit 124",
      confidence: 0.95,
    };
  }

  if (
    /tenant.?quota|quota.?exceeded|rate limit|429/.test(blob)
  ) {
    return {
      failureClass: "TENANT_QUOTA",
      reason: "Quota or rate limit signal in output",
      confidence: 0.8,
    };
  }

  if (
    /auth(entication|orization)? failed|login failed|401 unauthorized|invalid credentials|not logged in/.test(
      blob,
    )
  ) {
    return {
      failureClass: "AUTH_FAILED",
      reason: "Auth/login failure pattern in output",
      confidence: 0.85,
    };
  }

  if (
    /browser.*(closed|crashed|disconnected)|target closed|browser has been closed|playwright.*crash|sigsegv|oom|out of memory/.test(
      blob,
    )
  ) {
    return {
      failureClass: "INFRA_BROWSER_CRASH",
      reason: "Browser crash / disconnect pattern",
      confidence: 0.9,
    };
  }

  if (
    /net::err_|ns_error_|navigation timeout|timeout \d+ms exceeded.*goto|page\.goto:.*timeout|waiting for (navigation|.*url)/.test(
      blob,
    )
  ) {
    return {
      failureClass: "APP_NAV_TIMEOUT",
      reason: "Navigation / network timeout (often flake)",
      confidence: 0.8,
    };
  }

  if (
    /error: expect\(|expect\(.*\)\.|assertionerror|test timeout|failed to find|strict mode violation|tobe\(|toequal\(|tohavetext|tobevisible/.test(
      blob,
    ) ||
    /forced failure for playfleet demo|@expect-fail/.test(blob)
  ) {
    return {
      failureClass: "APP_ASSERTION",
      reason: "Test assertion / expect failure",
      confidence: 0.85,
    };
  }

  if (
    /spawn error|enoent|eacces|playwright project not found|cannot find module/.test(
      blob,
    )
  ) {
    return {
      failureClass: "INFRA_WORKER",
      reason: "Worker/runtime infrastructure error",
      confidence: 0.9,
    };
  }

  if (input.exitCode === 0) {
    // Should not be called on success; guard anyway.
    return {
      failureClass: "UNKNOWN",
      reason: "classifyFailure called on exit 0",
      confidence: 0.1,
    };
  }

  return {
    failureClass: "UNKNOWN",
    reason: `Unclassified non-zero exit ${input.exitCode}`,
    confidence: 0.4,
  };
}

function clampInt(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined || Number.isNaN(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
