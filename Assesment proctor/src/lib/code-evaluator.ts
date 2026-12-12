import vm from "node:vm";
import { execFileSync } from "node:child_process";
import {
  AssessmentQuestion,
  DEFAULT_ASSESSMENT_QUESTION,
  QuestionTestCase,
  SupportedLanguage,
} from "./assessment-prompt";
import { evaluateSubmissionScore } from "./proctoring-logic";

export interface RateLimiterTestCase {
  id: string;
  name: string;
  maxRequests: number;
  windowMs: number;
  calls: Array<{ userId: string; timestampMs: number }>;
  expected: boolean[];
}

export interface TestCaseResult {
  id: string;
  name: string;
  passed: boolean;
  expected: string;
  actual: string;
  error?: string;
}

export interface CodeEvaluationResult {
  language: SupportedLanguage;
  mode: "executed" | "heuristic_fallback";
  passedCount: number;
  totalCount: number;
  score: number;
  compileError: string | null;
  runtimeError: string | null;
  results: TestCaseResult[];
  note?: string;
}

export const RATE_LIMITER_TEST_CASES: RateLimiterTestCase[] = [
  {
    id: "tc-1",
    name: "Allows requests within maxRequests",
    maxRequests: 2,
    windowMs: 1000,
    calls: [
      { userId: "u1", timestampMs: 100 },
      { userId: "u1", timestampMs: 500 },
    ],
    expected: [true, true],
  },
  {
    id: "tc-2",
    name: "Blocks request exceeding limit in window",
    maxRequests: 2,
    windowMs: 1000,
    calls: [
      { userId: "u1", timestampMs: 100 },
      { userId: "u1", timestampMs: 500 },
      { userId: "u1", timestampMs: 900 },
    ],
    expected: [true, true, false],
  },
  {
    id: "tc-3",
    name: "Allows request after oldest expires",
    maxRequests: 2,
    windowMs: 1000,
    calls: [
      { userId: "u1", timestampMs: 100 },
      { userId: "u1", timestampMs: 500 },
      { userId: "u1", timestampMs: 900 },
      { userId: "u1", timestampMs: 1100 },
    ],
    expected: [true, true, false, true],
  },
  {
    id: "tc-4",
    name: "Respects half-open boundary (t - windowMs, t]",
    maxRequests: 1,
    windowMs: 1000,
    calls: [
      { userId: "u1", timestampMs: 0 },
      { userId: "u1", timestampMs: 999 },
      { userId: "u1", timestampMs: 1000 },
    ],
    expected: [true, false, true],
  },
  {
    id: "tc-5",
    name: "Isolates quotas across different users",
    maxRequests: 1,
    windowMs: 1000,
    calls: [
      { userId: "alice", timestampMs: 100 },
      { userId: "alice", timestampMs: 200 },
      { userId: "bob", timestampMs: 200 },
      { userId: "bob", timestampMs: 300 },
    ],
    expected: [true, false, true, false],
  },
];

/**
 * Lightweight TypeScript syntax strip for simple single-function submissions
 * so TS solutions can execute in the Node vm sandbox without a separate tsc step.
 */
function stripBasicTypeScript(code: string): string {
  return code
    .replace(/^\s*export\s+/gm, "")
    .replace(/:\s*\([^)]*\)\s*=>\s*boolean/g, "")
    .replace(/:\s*(number|string|boolean|void|any)(\[\])?/g, "")
    .replace(/Map<[^>]+>/g, "Map");
}

function runJavaScriptInSandbox(
  rawCode: string,
  language: SupportedLanguage
): CodeEvaluationResult {
  const code = language === "typescript" ? stripBasicTypeScript(rawCode) : rawCode;
  const results: TestCaseResult[] = [];

  if (!code.trim()) {
    return {
      language,
      mode: "executed",
      passedCount: 0,
      totalCount: RATE_LIMITER_TEST_CASES.length,
      score: 0,
      compileError: "No code provided.",
      runtimeError: null,
      results: RATE_LIMITER_TEST_CASES.map((tc) => ({
        id: tc.id,
        name: tc.name,
        passed: false,
        expected: JSON.stringify(tc.expected),
        actual: "[]",
        error: "No code provided",
      })),
    };
  }

  try {
    const sandbox = {
      Map,
      Set,
      Object,
      Array,
      Math,
      Number,
      String,
      Boolean,
      __exportedFactory: null as unknown,
    };
    const wrapped = `
      ${code}
      if (typeof createRateLimiter === "function") {
        __exportedFactory = createRateLimiter;
      }
    `;
    const script = new vm.Script(wrapped, { filename: "solution.js" });
    const ctx = vm.createContext(sandbox);
    script.runInContext(ctx, { timeout: 1000 });

    if (typeof sandbox.__exportedFactory !== "function") {
      return {
        language,
        mode: "executed",
        passedCount: 0,
        totalCount: RATE_LIMITER_TEST_CASES.length,
        score: 0,
        compileError: "Expected function `createRateLimiter(maxRequests, windowMs)` to be defined.",
        runtimeError: null,
        results: RATE_LIMITER_TEST_CASES.map((tc) => ({
          id: tc.id,
          name: tc.name,
          passed: false,
          expected: JSON.stringify(tc.expected),
          actual: "undefined",
          error: "Missing createRateLimiter function",
        })),
      };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Syntax / compilation error";
    return {
      language,
      mode: "executed",
      passedCount: 0,
      totalCount: RATE_LIMITER_TEST_CASES.length,
      score: 0,
      compileError: message,
      runtimeError: null,
      results: RATE_LIMITER_TEST_CASES.map((tc) => ({
        id: tc.id,
        name: tc.name,
        passed: false,
        expected: JSON.stringify(tc.expected),
        actual: "error",
        error: message,
      })),
    };
  }

  let passedCount = 0;
  let lastRuntimeError: string | null = null;

  for (const tc of RATE_LIMITER_TEST_CASES) {
    try {
      const tcSandbox = {
        Map,
        Set,
        Object,
        Array,
        Math,
        Number,
        String,
        Boolean,
        __tc: tc,
        __result: [] as boolean[],
      };
      const tcCode = `
        ${code}
        if (typeof createRateLimiter !== "function") {
          throw new Error("Expected function createRateLimiter(maxRequests, windowMs).");
        }
        const __allow = createRateLimiter(__tc.maxRequests, __tc.windowMs);
        if (typeof __allow !== "function") {
          throw new Error("createRateLimiter must return a function allowRequest(userId, timestampMs).");
        }
        __result = __tc.calls.map((c) => Boolean(__allow(c.userId, c.timestampMs)));
      `;
      const tcScript = new vm.Script(tcCode, { filename: "solution.js" });
      const tcCtx = vm.createContext(tcSandbox);
      tcScript.runInContext(tcCtx, { timeout: 250 });

      const actual = tcSandbox.__result;
      const passed =
        actual.length === tc.expected.length &&
        actual.every((val, idx) => val === tc.expected[idx]);
      if (passed) passedCount += 1;
      results.push({
        id: tc.id,
        name: tc.name,
        passed,
        expected: JSON.stringify(tc.expected),
        actual: JSON.stringify(actual),
      });
    } catch (err) {
      const msg =
        err &&
        typeof err === "object" &&
        "message" in err &&
        typeof (err as { message: unknown }).message === "string"
          ? (err as { message: string }).message
          : String(err ?? "Runtime error");
      lastRuntimeError = msg;
      results.push({
        id: tc.id,
        name: tc.name,
        passed: false,
        expected: JSON.stringify(tc.expected),
        actual: "runtime error",
        error: msg,
      });
    }
  }

  const score = Math.round((passedCount / RATE_LIMITER_TEST_CASES.length) * 100);
  return {
    language,
    mode: "executed",
    passedCount,
    totalCount: RATE_LIMITER_TEST_CASES.length,
    score,
    compileError: null,
    runtimeError: lastRuntimeError,
    results,
  };
}

function runPythonInSubprocess(code: string): CodeEvaluationResult | null {
  if (!code.trim()) {
    return {
      language: "python",
      mode: "executed",
      passedCount: 0,
      totalCount: RATE_LIMITER_TEST_CASES.length,
      score: 0,
      compileError: "No code provided.",
      runtimeError: null,
      results: RATE_LIMITER_TEST_CASES.map((tc) => ({
        id: tc.id,
        name: tc.name,
        passed: false,
        expected: JSON.stringify(tc.expected),
        actual: "[]",
        error: "No code provided",
      })),
    };
  }

  const harness = `
import json, sys

namespace = {}
code = sys.stdin.read()
try:
    exec(compile(code, "solution.py", "exec"), namespace)
except Exception as e:
    print(json.dumps({"compileError": f"{type(e).__name__}: {e}", "results": []}))
    sys.exit(0)

factory = namespace.get("create_rate_limiter")
if not callable(factory):
    print(json.dumps({"compileError": "Expected function create_rate_limiter(max_requests, window_ms) to be defined.", "results": []}))
    sys.exit(0)

test_cases = json.loads(${JSON.stringify(JSON.stringify(RATE_LIMITER_TEST_CASES))})
results = []
for tc in test_cases:
    try:
        allow = factory(tc["maxRequests"], tc["windowMs"])
        actual = [bool(allow(c["userId"], c["timestampMs"])) for c in tc["calls"]]
        passed = actual == tc["expected"]
        results.append({
            "id": tc["id"],
            "name": tc["name"],
            "passed": passed,
            "expected": json.dumps(tc["expected"]),
            "actual": json.dumps(actual),
        })
    except Exception as e:
        results.append({
            "id": tc["id"],
            "name": tc["name"],
            "passed": False,
            "expected": json.dumps(tc["expected"]),
            "actual": "runtime error",
            "error": f"{type(e).__name__}: {e}",
        })

print(json.dumps({"compileError": None, "results": results}))
`;

  try {
    const raw = execFileSync("python", ["-c", harness], {
      input: code,
      timeout: 2500,
      encoding: "utf-8",
      maxBuffer: 1024 * 1024,
    });
    const parsed = JSON.parse(raw.trim()) as {
      compileError: string | null;
      results: TestCaseResult[];
    };

    if (parsed.compileError) {
      return {
        language: "python",
        mode: "executed",
        passedCount: 0,
        totalCount: RATE_LIMITER_TEST_CASES.length,
        score: 0,
        compileError: parsed.compileError,
        runtimeError: null,
        results: RATE_LIMITER_TEST_CASES.map((tc) => ({
          id: tc.id,
          name: tc.name,
          passed: false,
          expected: JSON.stringify(tc.expected),
          actual: "error",
          error: parsed.compileError ?? undefined,
        })),
      };
    }

    const passedCount = parsed.results.filter((r) => r.passed).length;
    const score = Math.round((passedCount / RATE_LIMITER_TEST_CASES.length) * 100);
    return {
      language: "python",
      mode: "executed",
      passedCount,
      totalCount: RATE_LIMITER_TEST_CASES.length,
      score,
      compileError: null,
      runtimeError: null,
      results: parsed.results,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/ENOENT/i.test(msg)) {
      return null; // Python not installed -> fall back to heuristic
    }
    return {
      language: "python",
      mode: "executed",
      passedCount: 0,
      totalCount: RATE_LIMITER_TEST_CASES.length,
      score: 0,
      compileError: null,
      runtimeError: /ETIMEDOUT|killed/i.test(msg)
        ? "Execution timed out (possible infinite loop)."
        : msg,
      results: RATE_LIMITER_TEST_CASES.map((tc) => ({
        id: tc.id,
        name: tc.name,
        passed: false,
        expected: JSON.stringify(tc.expected),
        actual: "timeout / error",
        error: "Execution timed out or failed",
      })),
    };
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runCustomJavaScriptTests(
  rawCode: string,
  language: SupportedLanguage,
  fnName: string,
  testCases: QuestionTestCase[]
): CodeEvaluationResult {
  const code = language === "typescript" ? stripBasicTypeScript(rawCode) : rawCode;
  if (!code.trim()) {
    return {
      language,
      mode: "executed",
      passedCount: 0,
      totalCount: testCases.length,
      score: 0,
      compileError: "No code provided.",
      runtimeError: null,
      results: testCases.map((tc) => ({
        id: tc.id,
        name: tc.name,
        passed: false,
        expected: JSON.stringify(tc.expected),
        actual: "[]",
        error: "No code provided",
      })),
    };
  }

  try {
    const checkSandbox = { Map, Set, Object, Array, Math, Number, String, Boolean, __fn: null as unknown };
    const checkScript = new vm.Script(
      `${code}\nif (typeof ${fnName} === "function") { __fn = ${fnName}; }`,
      { filename: "solution.js" }
    );
    checkScript.runInContext(vm.createContext(checkSandbox), { timeout: 1000 });
    if (typeof checkSandbox.__fn !== "function") {
      return {
        language,
        mode: "executed",
        passedCount: 0,
        totalCount: testCases.length,
        score: 0,
        compileError: `Expected function \`${fnName}\` to be defined.`,
        runtimeError: null,
        results: testCases.map((tc) => ({
          id: tc.id,
          name: tc.name,
          passed: false,
          expected: JSON.stringify(tc.expected),
          actual: "undefined",
          error: `Missing ${fnName} function`,
        })),
      };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Syntax / compilation error";
    return {
      language,
      mode: "executed",
      passedCount: 0,
      totalCount: testCases.length,
      score: 0,
      compileError: message,
      runtimeError: null,
      results: testCases.map((tc) => ({
        id: tc.id,
        name: tc.name,
        passed: false,
        expected: JSON.stringify(tc.expected),
        actual: "error",
        error: message,
      })),
    };
  }

  const results: TestCaseResult[] = [];
  let passedCount = 0;
  let lastRuntimeError: string | null = null;

  for (const tc of testCases) {
    try {
      const tcSandbox = {
        Map,
        Set,
        Object,
        Array,
        Math,
        Number,
        String,
        Boolean,
        __args: JSON.parse(JSON.stringify(tc.args)),
        __result: undefined as unknown,
      };
      const tcScript = new vm.Script(
        `${code}\n__result = ${fnName}(...__args);`,
        { filename: "solution.js" }
      );
      tcScript.runInContext(vm.createContext(tcSandbox), { timeout: 250 });

      const passed = deepEqual(tcSandbox.__result, tc.expected);
      if (passed) passedCount += 1;
      results.push({
        id: tc.id,
        name: tc.name,
        passed,
        expected: JSON.stringify(tc.expected),
        actual: JSON.stringify(tcSandbox.__result),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? "Runtime error");
      lastRuntimeError = msg;
      results.push({
        id: tc.id,
        name: tc.name,
        passed: false,
        expected: JSON.stringify(tc.expected),
        actual: "runtime error",
        error: msg,
      });
    }
  }

  return {
    language,
    mode: "executed",
    passedCount,
    totalCount: testCases.length,
    score: Math.round((passedCount / testCases.length) * 100),
    compileError: null,
    runtimeError: lastRuntimeError,
    results,
  };
}

function runCustomPythonTests(
  code: string,
  fnName: string,
  testCases: QuestionTestCase[]
): CodeEvaluationResult | null {
  const harness = `
import json, sys
namespace = {}
code = sys.stdin.read()
try:
    exec(compile(code, "solution.py", "exec"), namespace)
except Exception as e:
    print(json.dumps({"compileError": f"{type(e).__name__}: {e}", "results": []}))
    sys.exit(0)

fn = namespace.get(${JSON.stringify(fnName)})
if not callable(fn):
    print(json.dumps({"compileError": "Expected function ${fnName} to be defined.", "results": []}))
    sys.exit(0)

test_cases = json.loads(${JSON.stringify(JSON.stringify(testCases))})
results = []
for tc in test_cases:
    try:
        actual = fn(*tc["args"])
        passed = actual == tc["expected"]
        results.append({
            "id": tc["id"],
            "name": tc["name"],
            "passed": passed,
            "expected": json.dumps(tc["expected"]),
            "actual": json.dumps(actual),
        })
    except Exception as e:
        results.append({
            "id": tc["id"],
            "name": tc["name"],
            "passed": False,
            "expected": json.dumps(tc["expected"]),
            "actual": "runtime error",
            "error": f"{type(e).__name__}: {e}",
        })

print(json.dumps({"compileError": None, "results": results}))
`;

  try {
    const raw = execFileSync("python", ["-c", harness], {
      input: code,
      timeout: 2500,
      encoding: "utf-8",
      maxBuffer: 1024 * 1024,
    });
    const parsed = JSON.parse(raw.trim()) as {
      compileError: string | null;
      results: TestCaseResult[];
    };
    if (parsed.compileError) {
      return {
        language: "python",
        mode: "executed",
        passedCount: 0,
        totalCount: testCases.length,
        score: 0,
        compileError: parsed.compileError,
        runtimeError: null,
        results: testCases.map((tc) => ({
          id: tc.id,
          name: tc.name,
          passed: false,
          expected: JSON.stringify(tc.expected),
          actual: "error",
          error: parsed.compileError ?? undefined,
        })),
      };
    }
    const passedCount = parsed.results.filter((r) => r.passed).length;
    return {
      language: "python",
      mode: "executed",
      passedCount,
      totalCount: testCases.length,
      score: Math.round((passedCount / testCases.length) * 100),
      compileError: null,
      runtimeError: null,
      results: parsed.results,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/ENOENT/i.test(msg)) return null;
    return {
      language: "python",
      mode: "executed",
      passedCount: 0,
      totalCount: testCases.length,
      score: 0,
      compileError: null,
      runtimeError: /ETIMEDOUT|killed/i.test(msg)
        ? "Execution timed out (possible infinite loop)."
        : msg,
      results: testCases.map((tc) => ({
        id: tc.id,
        name: tc.name,
        passed: false,
        expected: JSON.stringify(tc.expected),
        actual: "timeout / error",
        error: "Execution timed out or failed",
      })),
    };
  }
}

export function evaluateCodeWithTests(
  code: string,
  language: SupportedLanguage = "javascript",
  question?: AssessmentQuestion
): CodeEvaluationResult {
  // Custom uploaded question evaluation path
  if (question && question.id !== DEFAULT_ASSESSMENT_QUESTION.id) {
    const customTests = question.testCases ?? [];
    const jsFn = question.entryFunction?.js;
    const pyFn = question.entryFunction?.python;

    if (customTests.length > 0) {
      if ((language === "javascript" || language === "typescript") && jsFn) {
        return runCustomJavaScriptTests(code, language, jsFn, customTests);
      }
      if (language === "python" && pyFn) {
        const pyResult = runCustomPythonTests(code, pyFn, customTests);
        if (pyResult) return pyResult;
      }
    }

    const score = evaluateSubmissionScore(code);
    const totalCount = customTests.length > 0 ? customTests.length : 1;
    const estimatedPassed = Math.round((score / 100) * totalCount);
    return {
      language,
      mode: "heuristic_fallback",
      passedCount: estimatedPassed,
      totalCount,
      score,
      compileError: null,
      runtimeError: null,
      note:
        customTests.length === 0
          ? "No automated test cases were included with this uploaded question. Score estimated using structural heuristics."
          : `Automated execution for "${question.title}" uses entryFunction (${jsFn || pyFn || "not set"}) in JS/TS/Python. ${language.toUpperCase()} code was evaluated with heuristics.`,
      results:
        customTests.length > 0
          ? customTests.map((tc, i) => ({
              id: tc.id,
              name: tc.name,
              passed: i < estimatedPassed,
              expected: JSON.stringify(tc.expected),
              actual: i < estimatedPassed ? "heuristic pass" : "heuristic incomplete",
            }))
          : [
              {
                id: "tc-heuristic",
                name: "Code submission review",
                passed: score >= 50,
                expected: "Manual review / valid solution",
                actual: `Heuristic score: ${score}/100`,
              },
            ],
    };
  }

  if (language === "javascript" || language === "typescript") {
    return runJavaScriptInSandbox(code, language);
  }

  if (language === "python") {
    const pyResult = runPythonInSubprocess(code);
    if (pyResult) return pyResult;
  }

  // Fallback heuristic evaluation when native compilers (Java/C++) are not bundled in the web runtime
  const score = evaluateSubmissionScore(code);
  const estimatedPassed = Math.round((score / 100) * RATE_LIMITER_TEST_CASES.length);
  return {
    language,
    mode: "heuristic_fallback",
    passedCount: estimatedPassed,
    totalCount: RATE_LIMITER_TEST_CASES.length,
    score,
    compileError: null,
    runtimeError: null,
    note: `JavaScript, TypeScript, and Python execute directly against all 5 test cases. ${language.toUpperCase()} code was evaluated with structural heuristics.`,
    results: RATE_LIMITER_TEST_CASES.map((tc, i) => ({
      id: tc.id,
      name: tc.name,
      passed: i < estimatedPassed,
      expected: JSON.stringify(tc.expected),
      actual: i < estimatedPassed ? "heuristic pass" : "heuristic incomplete",
    })),
  };
}
