export type SupportedLanguage =
  | "javascript"
  | "typescript"
  | "python"
  | "java"
  | "cpp";

export interface LanguageOption {
  id: SupportedLanguage;
  label: string;
  filename: string;
  starterCode: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  {
    id: "javascript",
    label: "JavaScript",
    filename: "solution.js",
    starterCode: `/**
 * @param {number} maxRequests
 * @param {number} windowMs
 * @returns {(userId: string, timestampMs: number) => boolean}
 */
function createRateLimiter(maxRequests, windowMs) {
  const requestsByUser = new Map();

  return function allowRequest(userId, timestampMs) {
    // TODO: Implement sliding window check
    return false;
  };
}
`,
  },
  {
    id: "typescript",
    label: "TypeScript",
    filename: "solution.ts",
    starterCode: `export function createRateLimiter(
  maxRequests: number,
  windowMs: number
): (userId: string, timestampMs: number) => boolean {
  const requestsByUser = new Map<string, number[]>();

  return function allowRequest(userId: string, timestampMs: number): boolean {
    // TODO: Implement sliding window check
    return false;
  };
}
`,
  },
  {
    id: "python",
    label: "Python",
    filename: "solution.py",
    starterCode: `from collections import defaultdict, deque

def create_rate_limiter(max_requests: int, window_ms: int):
    requests_by_user = defaultdict(deque)

    def allow_request(user_id: str, timestamp_ms: int) -> bool:
        # TODO: Implement sliding window check
        return False

    return allow_request
`,
  },
  {
    id: "java",
    label: "Java",
    filename: "Solution.java",
    starterCode: `import java.util.*;

public class RateLimiter {
    private final int maxRequests;
    private final long windowMs;
    private final Map<String, Deque<Long>> requestsByUser = new HashMap<>();

    public RateLimiter(int maxRequests, long windowMs) {
        this.maxRequests = maxRequests;
        this.windowMs = windowMs;
    }

    public boolean allowRequest(String userId, long timestampMs) {
        // TODO: Implement sliding window check
        return false;
    }
}
`,
  },
  {
    id: "cpp",
    label: "C++",
    filename: "solution.cpp",
    starterCode: `#include <deque>
#include <string>
#include <unordered_map>

class RateLimiter {
public:
    RateLimiter(int maxRequests, long long windowMs)
        : maxRequests_(maxRequests), windowMs_(windowMs) {}

    bool allowRequest(const std::string& userId, long long timestampMs) {
        // TODO: Implement sliding window check
        return false;
    }

private:
    int maxRequests_;
    long long windowMs_;
    std::unordered_map<std::string, std::deque<long long>> requestsByUser_;
};
`,
  },
];

export interface QuestionExample {
  input: string;
  output: string;
  explanation: string;
}

export interface QuestionTestCase {
  id: string;
  name: string;
  args: unknown[];
  expected: unknown;
}

export interface AssessmentQuestion {
  id: string;
  title: string;
  difficulty: "Easy" | "Medium" | "Hard";
  timeLimitMinutes: number;
  language: string;
  prompt: string;
  examples: QuestionExample[];
  constraints: string[];
  starterCode: string;
  starterCodeByLanguage?: Partial<Record<SupportedLanguage, string>>;
  entryFunction?: {
    js?: string;
    python?: string;
  };
  testCases?: QuestionTestCase[];
}

export const DEFAULT_ASSESSMENT_QUESTION: AssessmentQuestion = {
  id: "q-rate-limiter-01",
  title: "Sliding Window Rate Limiter",
  difficulty: "Medium",
  timeLimitMinutes: 15,
  language: "JavaScript / TypeScript / Python / Java / C++",
  prompt:
    "Implement a sliding window rate limiter (`createRateLimiter(maxRequests, windowMs)` or `RateLimiter`) that exposes `allowRequest(userId, timestampMs)`. For a given `userId`, `allowRequest` should return `true` if the user has made strictly fewer than `maxRequests` allowed requests in the half-open time window `(timestampMs - windowMs, timestampMs]`, and record the request. Otherwise it should return `false` without recording the request.",
  examples: [
    {
      input:
        "const allow = createRateLimiter(2, 1000);\nallow('u1', 100); // true\nallow('u1', 500); // true\nallow('u1', 900); // false\nallow('u1', 1100); // true (request at 100ms expired)",
      output: "true, true, false, true",
      explanation:
        "At t=1100, the window is (100, 1100]. The request at t=100 is outside the window, leaving only t=500 (1 < 2).",
    },
  ],
  constraints: [
    "1 <= maxRequests <= 10^4",
    "1 <= windowMs <= 10^7",
    "Timestamps for a given userId are monotonically non-decreasing.",
    "Aim for O(1) amortized time per call.",
  ],
  starterCode: LANGUAGE_OPTIONS[0].starterCode,
};
