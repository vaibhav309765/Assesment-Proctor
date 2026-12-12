import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DELETE as deleteQuestionsRoute,
  GET as getQuestionsRoute,
  POST as uploadQuestionsRoute,
} from "@/app/api/questions/route";
import { POST as startRoute } from "@/app/api/sessions/start/route";
import { POST as runRoute } from "@/app/api/sessions/run/route";
import { POST as submitRoute } from "@/app/api/sessions/submit/route";
import { GET as getSessionRoute } from "@/app/api/sessions/[id]/route";
import { DEFAULT_ASSESSMENT_QUESTION } from "@/lib/assessment-prompt";
import { resetQuestionBank } from "@/lib/question-store";

describe("Integration: Question Set Upload -> Session -> Run Tests -> Submit", () => {
  let prevPath: string | undefined;

  beforeEach(() => {
    prevPath = process.env.QUESTIONS_FILE_PATH;
    process.env.QUESTIONS_FILE_PATH = path.join(
      os.tmpdir(),
      `proctor-questions-${crypto.randomUUID()}.json`
    );
  });

  afterEach(() => {
    resetQuestionBank();
    if (prevPath === undefined) {
      delete process.env.QUESTIONS_FILE_PATH;
    } else {
      process.env.QUESTIONS_FILE_PATH = prevPath;
    }
  });

  it("returns default question when no custom set is uploaded", async () => {
    const res = await getQuestionsRoute();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.source).toBe("default");
    expect(data.questions).toHaveLength(1);
    expect(data.questions[0].id).toBe(DEFAULT_ASSESSMENT_QUESTION.id);
  });

  it("rejects invalid question upload payloads with 400", async () => {
    const emptyRes = await uploadQuestionsRoute(
      new Request("http://localhost/api/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questions: [] }),
      })
    );
    expect(emptyRes.status).toBe(400);

    const missingTitleRes = await uploadQuestionsRoute(
      new Request("http://localhost/api/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questions: [{ prompt: "Missing title" }],
        }),
      })
    );
    expect(missingTitleRes.status).toBe(400);

    const invalidShapeRes = await uploadQuestionsRoute(
      new Request("http://localhost/api/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ foo: "bar" }),
      })
    );
    expect(invalidShapeRes.status).toBe(400);
  });

  it("uploads a custom question set, runs JS and Python test cases, submits, and resets", async () => {
    const uploadPayload = {
      questions: [
        {
          id: "q-two-sum-test",
          title: "Two Sum",
          difficulty: "Easy",
          timeLimitMinutes: 20,
          prompt: "Return indices of two numbers that add up to target.",
          examples: [
            {
              input: "nums = [2, 7, 11, 15], target = 9",
              output: "[0, 1]",
              explanation: "2 + 7 = 9",
            },
          ],
          constraints: ["2 <= nums.length <= 10^4"],
          entryFunction: {
            js: "twoSum",
            python: "two_sum",
          },
          starterCode: {
            javascript: "function twoSum(nums, target) { return []; }",
            python: "def two_sum(nums, target):\n    return []\n",
          },
          testCases: [
            {
              id: "tc-1",
              name: "Basic pair",
              args: [[2, 7, 11, 15], 9],
              expected: [0, 1],
            },
            {
              id: "tc-2",
              name: "Middle pair",
              args: [[3, 2, 4], 6],
              expected: [1, 2],
            },
          ],
        },
        {
          id: "q-reverse-str",
          title: "Reverse String",
          difficulty: "Easy",
          timeLimitMinutes: 10,
          prompt: "Reverse the input string.",
          entryFunction: { js: "reverseStr" },
          starterCode: "function reverseStr(s) { return s; }",
          testCases: [
            { id: "tc-r1", name: "hello", args: ["hello"], expected: "olleh" },
          ],
        },
      ],
    };

    // 1. Upload
    const uploadRes = await uploadQuestionsRoute(
      new Request("http://localhost/api/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(uploadPayload),
      })
    );
    expect(uploadRes.status).toBe(201);
    const uploadData = await uploadRes.json();
    expect(uploadData.source).toBe("uploaded");
    expect(uploadData.count).toBe(2);

    // 2. Verify GET returns uploaded questions
    const listRes = await getQuestionsRoute();
    const listData = await listRes.json();
    expect(listData.source).toBe("uploaded");
    expect(listData.questions.map((q: { id: string }) => q.id)).toEqual([
      "q-two-sum-test",
      "q-reverse-str",
    ]);

    // 3. Start session with specific uploaded questionId
    const startRes = await startRoute(
      new Request("http://localhost/api/sessions/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateName: "Linus Torvalds",
          candidateEmail: "linus@kernel.org",
          consentAccepted: true,
          questionId: "q-two-sum-test",
        }),
      })
    );
    expect(startRes.status).toBe(201);
    const startData = await startRes.json();
    expect(startData.question.id).toBe("q-two-sum-test");
    expect(startData.durationSeconds).toBe(20 * 60);

    // 4. Verify session restore returns the uploaded question
    const restoreRes = await getSessionRoute(
      new Request(`http://localhost/api/sessions/${startData.sessionId}`, {
        headers: { "x-session-token": startData.sessionToken },
      }),
      { params: Promise.resolve({ id: startData.sessionId }) }
    );
    expect(restoreRes.status).toBe(200);
    const restoreData = await restoreRes.json();
    expect(restoreData.question.id).toBe("q-two-sum-test");
    expect(restoreData.question.title).toBe("Two Sum");

    // 5. Run JavaScript tests (partial pass)
    const partialJsRes = await runRoute(
      new Request("http://localhost/api/sessions/run", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": startData.sessionToken,
        },
        body: JSON.stringify({
          language: "javascript",
          code: "function twoSum(nums, target) { return [0, 1]; }",
        }),
      })
    );
    expect(partialJsRes.status).toBe(200);
    const partialJs = await partialJsRes.json();
    expect(partialJs.mode).toBe("executed");
    expect(partialJs.passedCount).toBe(1);
    expect(partialJs.totalCount).toBe(2);
    expect(partialJs.score).toBe(50);

    // 6. Run JavaScript tests (full pass)
    const fullJsCode = `function twoSum(nums, target) {
      const seen = new Map();
      for (let i = 0; i < nums.length; i++) {
        const diff = target - nums[i];
        if (seen.has(diff)) return [seen.get(diff), i];
        seen.set(nums[i], i);
      }
      return [];
    }`;
    const fullJsRes = await runRoute(
      new Request("http://localhost/api/sessions/run", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": startData.sessionToken,
        },
        body: JSON.stringify({ language: "javascript", code: fullJsCode }),
      })
    );
    expect(fullJsRes.status).toBe(200);
    const fullJs = await fullJsRes.json();
    expect(fullJs.score).toBe(100);
    expect(fullJs.passedCount).toBe(2);

    // 7. Submit with Python solution against custom test cases
    const pyCode = `def two_sum(nums, target):
    seen = {}
    for i, num in enumerate(nums):
        diff = target - num
        if diff in seen:
            return [seen[diff], i]
        seen[num] = i
    return []
`;
    const submitRes = await submitRoute(
      new Request("http://localhost/api/sessions/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": startData.sessionToken,
        },
        body: JSON.stringify({
          language: "python",
          code: pyCode,
          submissionType: "manual",
        }),
      })
    );
    expect(submitRes.status).toBe(200);
    const submitData = await submitRes.json();
    expect(submitData.status).toBe("Submitted");
    expect(submitData.score).toBe(100);

    // 8. Delete / reset back to default question
    const resetRes = await deleteQuestionsRoute();
    expect(resetRes.status).toBe(200);
    const resetData = await resetRes.json();
    expect(resetData.source).toBe("default");
    expect(resetData.questions[0].id).toBe(DEFAULT_ASSESSMENT_QUESTION.id);
  });
});
