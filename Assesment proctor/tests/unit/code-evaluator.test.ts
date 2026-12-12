import { describe, expect, it } from "vitest";
import { evaluateCodeWithTests } from "@/lib/code-evaluator";
import { POST as startRoute } from "@/app/api/sessions/start/route";
import { POST as runRoute } from "@/app/api/sessions/run/route";

const VALID_JS_SOLUTION = `
function createRateLimiter(maxRequests, windowMs) {
  const requestsByUser = new Map();
  return function allowRequest(userId, timestampMs) {
    const windowStart = timestampMs - windowMs;
    const list = (requestsByUser.get(userId) || []).filter((t) => t > windowStart);
    if (list.length >= maxRequests) {
      requestsByUser.set(userId, list);
      return false;
    }
    list.push(timestampMs);
    requestsByUser.set(userId, list);
    return true;
  };
}
`;

const VALID_TS_SOLUTION = `
export function createRateLimiter(
  maxRequests: number,
  windowMs: number
): (userId: string, timestampMs: number) => boolean {
  const requestsByUser = new Map<string, number[]>();
  return function allowRequest(userId: string, timestampMs: number): boolean {
    const list = (requestsByUser.get(userId) || []).filter((t: number) => t > timestampMs - windowMs);
    if (list.length >= maxRequests) {
      requestsByUser.set(userId, list);
      return false;
    }
    list.push(timestampMs);
    requestsByUser.set(userId, list);
    return true;
  };
}
`;

describe("Code Compiler & Test Case Evaluator", () => {
  it("executes valid JavaScript solution and passes all 5 test cases (100/100)", () => {
    const result = evaluateCodeWithTests(VALID_JS_SOLUTION, "javascript");
    expect(result.mode).toBe("executed");
    expect(result.compileError).toBeNull();
    expect(result.passedCount).toBe(5);
    expect(result.totalCount).toBe(5);
    expect(result.score).toBe(100);
  });

  it("executes valid TypeScript solution after type stripping (100/100)", () => {
    const result = evaluateCodeWithTests(VALID_TS_SOLUTION, "typescript");
    expect(result.mode).toBe("executed");
    expect(result.compileError).toBeNull();
    expect(result.passedCount).toBe(5);
    expect(result.score).toBe(100);
  });

  it("reports syntax/compile errors gracefully without throwing", () => {
    const result = evaluateCodeWithTests("function createRateLimiter( { broken", "javascript");
    expect(result.passedCount).toBe(0);
    expect(result.score).toBe(0);
    expect(result.compileError).toBeTruthy();
  });

  it("reports missing factory function error when createRateLimiter is absent", () => {
    const result = evaluateCodeWithTests("const x = 42;", "javascript");
    expect(result.score).toBe(0);
    expect(result.compileError).toContain("createRateLimiter");
  });

  it("safely handles infinite loops with sandbox timeout", () => {
    const result = evaluateCodeWithTests(
      "function createRateLimiter() { while (true) {} }",
      "javascript"
    );
    expect(result.passedCount).toBe(0);
    expect(result.score).toBe(0);
    expect(result.runtimeError).toMatch(/timed out/i);
  });

  it("executes valid Python solution against all 5 test cases (100/100)", () => {
    const pySolution = `
from collections import defaultdict, deque

def create_rate_limiter(max_requests: int, window_ms: int):
    requests_by_user = defaultdict(deque)
    def allow_request(user_id: str, timestamp_ms: int) -> bool:
        q = requests_by_user[user_id]
        while q and q[0] <= timestamp_ms - window_ms:
            q.popleft()
        if len(q) >= max_requests:
            return False
        q.append(timestamp_ms)
        return True
    return allow_request
`;
    const result = evaluateCodeWithTests(pySolution, "python");
    expect(result.mode).toBe("executed");
    expect(result.compileError).toBeNull();
    expect(result.passedCount).toBe(5);
    expect(result.score).toBe(100);
  });

  it("uses heuristic fallback for Java with an explanatory note", () => {
    const result = evaluateCodeWithTests(
      "public class RateLimiter { boolean allowRequest(String u, long t) { return false; } }",
      "java"
    );
    expect(result.mode).toBe("heuristic_fallback");
    expect(result.note).toBeTruthy();
  });

  it("protects POST /api/sessions/run with session token auth", async () => {
    const unauth = await runRoute(
      new Request("http://localhost/api/sessions/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: VALID_JS_SOLUTION, language: "javascript" }),
      })
    );
    expect(unauth.status).toBe(401);

    const startRes = await startRoute(
      new Request("http://localhost/api/sessions/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateName: "Grace",
          candidateEmail: "grace@example.com",
          consentAccepted: true,
        }),
      })
    );
    const { sessionToken } = await startRes.json();

    const authRun = await runRoute(
      new Request("http://localhost/api/sessions/run", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": sessionToken,
        },
        body: JSON.stringify({ code: VALID_JS_SOLUTION, language: "javascript" }),
      })
    );
    expect(authRun.status).toBe(200);
    const payload = await authRun.json();
    expect(payload.passedCount).toBe(5);
    expect(payload.score).toBe(100);
  });
});
