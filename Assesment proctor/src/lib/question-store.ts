import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  AssessmentQuestion,
  DEFAULT_ASSESSMENT_QUESTION,
  QuestionExample,
  QuestionTestCase,
  SupportedLanguage,
} from "./assessment-prompt";

function getQuestionsFilePath(): string {
  return (
    process.env.QUESTIONS_FILE_PATH ||
    path.join(process.cwd(), "data", "questions.json")
  );
}

const VALID_DIFFICULTIES = new Set<AssessmentQuestion["difficulty"]>([
  "Easy",
  "Medium",
  "Hard",
]);

const VALID_LANGUAGES = new Set<SupportedLanguage>([
  "javascript",
  "typescript",
  "python",
  "java",
  "cpp",
]);

export interface QuestionBankResult {
  questions: AssessmentQuestion[];
  source: "uploaded" | "default";
}

function normalizeExample(raw: unknown): QuestionExample | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const input = typeof obj.input === "string" ? obj.input.trim() : "";
  const output =
    typeof obj.output === "string"
      ? obj.output.trim()
      : obj.output !== undefined
        ? JSON.stringify(obj.output)
        : "";
  const explanation = typeof obj.explanation === "string" ? obj.explanation.trim() : "";
  if (!input && !output) return null;
  return { input, output, explanation };
}

function normalizeTestCase(raw: unknown, index: number): QuestionTestCase | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const id =
    typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : `tc-${index + 1}`;
  const name =
    typeof obj.name === "string" && obj.name.trim()
      ? obj.name.trim()
      : `Test case ${index + 1}`;
  const args = Array.isArray(obj.args) ? obj.args : [];
  if (!("expected" in obj)) return null;
  return { id, name, args, expected: obj.expected };
}

function normalizeStarterCodeByLanguage(
  raw: unknown
): Partial<Record<SupportedLanguage, string>> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  const result: Partial<Record<SupportedLanguage, string>> = {};
  for (const [key, value] of Object.entries(obj)) {
    const lang = key.toLowerCase() as SupportedLanguage;
    if (VALID_LANGUAGES.has(lang) && typeof value === "string") {
      result[lang] = value;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export function validateAndNormalizeQuestionSet(
  raw: unknown
): { ok: true; questions: AssessmentQuestion[] } | { ok: false; error: string } {
  let list: unknown[];

  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === "object" && "questions" in raw) {
    const qs = (raw as { questions?: unknown }).questions;
    if (!Array.isArray(qs)) {
      return { ok: false, error: "`questions` must be an array." };
    }
    list = qs;
  } else if (raw && typeof raw === "object" && "title" in raw && "prompt" in raw) {
    list = [raw];
  } else {
    return {
      ok: false,
      error:
        "Expected a JSON array of questions, an object with a `questions` array, or a single question object with `title` and `prompt`.",
    };
  }

  if (list.length === 0) {
    return { ok: false, error: "Question set cannot be empty." };
  }

  const normalized: AssessmentQuestion[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== "object") {
      return { ok: false, error: `Question at index ${i} must be an object.` };
    }
    const obj = item as Record<string, unknown>;

    const title = typeof obj.title === "string" ? obj.title.trim() : "";
    const prompt = typeof obj.prompt === "string" ? obj.prompt.trim() : "";
    if (!title) {
      return { ok: false, error: `Question #${i + 1} is missing a non-empty "title".` };
    }
    if (!prompt) {
      return { ok: false, error: `Question "${title}" is missing a non-empty "prompt".` };
    }

    let id =
      typeof obj.id === "string" && obj.id.trim()
        ? obj.id.trim()
        : `q-${crypto.randomUUID().slice(0, 8)}`;
    if (seenIds.has(id)) {
      id = `${id}-${i + 1}`;
    }
    seenIds.add(id);

    const rawDiff =
      typeof obj.difficulty === "string" ? obj.difficulty.trim() : "Medium";
    const difficulty: AssessmentQuestion["difficulty"] = VALID_DIFFICULTIES.has(
      rawDiff as AssessmentQuestion["difficulty"]
    )
      ? (rawDiff as AssessmentQuestion["difficulty"])
      : "Medium";

    const rawMinutes = Number(obj.timeLimitMinutes);
    const timeLimitMinutes =
      Number.isFinite(rawMinutes) && rawMinutes >= 1 && rawMinutes <= 180
        ? Math.round(rawMinutes)
        : 15;

    const language =
      typeof obj.language === "string" && obj.language.trim()
        ? obj.language.trim()
        : "JavaScript / TypeScript / Python / Java / C++";

    const examples: QuestionExample[] = Array.isArray(obj.examples)
      ? obj.examples
          .map(normalizeExample)
          .filter((ex): ex is QuestionExample => ex !== null)
      : [];

    const constraints: string[] = Array.isArray(obj.constraints)
      ? obj.constraints
          .map((c) => (typeof c === "string" ? c.trim() : ""))
          .filter(Boolean)
      : [];

    const starterCodeByLanguage = normalizeStarterCodeByLanguage(
      obj.starterCodeByLanguage ??
        (obj.starterCode && typeof obj.starterCode === "object"
          ? obj.starterCode
          : undefined)
    );

    const starterCode =
      typeof obj.starterCode === "string"
        ? obj.starterCode
        : starterCodeByLanguage?.javascript ??
          starterCodeByLanguage?.python ??
          starterCodeByLanguage?.typescript ??
          starterCodeByLanguage?.java ??
          starterCodeByLanguage?.cpp ??
          `// Write your solution for "${title}" here\n`;

    let entryFunction: AssessmentQuestion["entryFunction"];
    if (obj.entryFunction && typeof obj.entryFunction === "object") {
      const ef = obj.entryFunction as Record<string, unknown>;
      const js = typeof ef.js === "string" && ef.js.trim() ? ef.js.trim() : undefined;
      const python =
        typeof ef.python === "string" && ef.python.trim() ? ef.python.trim() : undefined;
      if (js || python) {
        entryFunction = { js, python };
      }
    } else if (typeof obj.entryFunction === "string" && obj.entryFunction.trim()) {
      entryFunction = { js: obj.entryFunction.trim(), python: obj.entryFunction.trim() };
    }

    const testCases: QuestionTestCase[] | undefined = Array.isArray(obj.testCases)
      ? obj.testCases
          .map((tc, idx) => normalizeTestCase(tc, idx))
          .filter((tc): tc is QuestionTestCase => tc !== null)
      : undefined;

    normalized.push({
      id,
      title,
      difficulty,
      timeLimitMinutes,
      language,
      prompt,
      examples,
      constraints,
      starterCode,
      ...(starterCodeByLanguage ? { starterCodeByLanguage } : {}),
      ...(entryFunction ? { entryFunction } : {}),
      ...(testCases && testCases.length > 0 ? { testCases } : {}),
    });
  }

  return { ok: true, questions: normalized };
}

export function getQuestionBank(): QuestionBankResult {
  try {
    const filePath = getQuestionsFilePath();
    if (!fs.existsSync(filePath)) {
      return { questions: [DEFAULT_ASSESSMENT_QUESTION], source: "default" };
    }
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw);
    const validation = validateAndNormalizeQuestionSet(parsed);
    if (!validation.ok) {
      return { questions: [DEFAULT_ASSESSMENT_QUESTION], source: "default" };
    }
    return { questions: validation.questions, source: "uploaded" };
  } catch {
    return { questions: [DEFAULT_ASSESSMENT_QUESTION], source: "default" };
  }
}

export function getQuestionById(id?: string | null): AssessmentQuestion {
  const { questions } = getQuestionBank();
  if (id) {
    const found = questions.find((q) => q.id === id);
    if (found) return found;
  }
  if (id === DEFAULT_ASSESSMENT_QUESTION.id) {
    return DEFAULT_ASSESSMENT_QUESTION;
  }
  return questions[0] ?? DEFAULT_ASSESSMENT_QUESTION;
}

export function saveQuestionBank(questions: AssessmentQuestion[]): void {
  const filePath = getQuestionsFilePath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(
    filePath,
    JSON.stringify({ questions }, null, 2),
    "utf-8"
  );
}

export function resetQuestionBank(): void {
  const filePath = getQuestionsFilePath();
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
}

export const SAMPLE_QUESTION_SET_TEMPLATE = {
  questions: [
    {
      id: "q-two-sum-01",
      title: "Two Sum",
      difficulty: "Easy",
      timeLimitMinutes: 15,
      language: "JavaScript / TypeScript / Python / Java / C++",
      prompt:
        "Given an array of integers `nums` and an integer `target`, return indices of the two numbers such that they add up to `target`. You may assume that each input has exactly one solution.",
      examples: [
        {
          input: "nums = [2, 7, 11, 15], target = 9",
          output: "[0, 1]",
          explanation: "Because nums[0] + nums[1] == 9, we return [0, 1].",
        },
      ],
      constraints: [
        "2 <= nums.length <= 10^4",
        "-10^9 <= nums[i] <= 10^9",
        "Only one valid answer exists.",
      ],
      entryFunction: {
        js: "twoSum",
        python: "two_sum",
      },
      starterCode: {
        javascript:
          "function twoSum(nums, target) {\n  // TODO: Return [i, j]\n  return [];\n}\n",
        typescript:
          "function twoSum(nums: number[], target: number): number[] {\n  // TODO: Return [i, j]\n  return [];\n}\n",
        python:
          "def two_sum(nums, target):\n    # TODO: Return [i, j]\n    return []\n",
      },
      testCases: [
        {
          id: "tc-1",
          name: "Basic pair at start",
          args: [[2, 7, 11, 15], 9],
          expected: [0, 1],
        },
        {
          id: "tc-2",
          name: "Pair in middle",
          args: [[3, 2, 4], 6],
          expected: [1, 2],
        },
        {
          id: "tc-3",
          name: "Duplicate numbers",
          args: [[3, 3], 6],
          expected: [0, 1],
        },
      ],
    },
  ],
};
