import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import fs from "node:fs";
import { afterEach, beforeEach } from "vitest";
import { setSessionRepository } from "@/lib/repository";
import { InMemorySessionRepository } from "@/lib/repository/session-repository";

let tempQuestionsPath: string | null = null;

beforeEach(() => {
  setSessionRepository(new InMemorySessionRepository());
  tempQuestionsPath = path.join(
    os.tmpdir(),
    `proctor-test-questions-${crypto.randomUUID()}.json`
  );
  process.env.QUESTIONS_FILE_PATH = tempQuestionsPath;
});

afterEach(() => {
  if (tempQuestionsPath && fs.existsSync(tempQuestionsPath)) {
    fs.unlinkSync(tempQuestionsPath);
  }
  tempQuestionsPath = null;
});
