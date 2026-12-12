import { SessionRepository, SqliteSessionRepository } from "./session-repository";

const REPO_SCHEMA_VERSION = 2;

const globalForRepo = globalThis as unknown as {
  __sessionRepo?: SessionRepository;
  __sessionRepoVersion?: number;
};

export function getSessionRepository(): SessionRepository {
  if (
    !globalForRepo.__sessionRepo ||
    globalForRepo.__sessionRepoVersion !== REPO_SCHEMA_VERSION
  ) {
    globalForRepo.__sessionRepo = new SqliteSessionRepository();
    globalForRepo.__sessionRepoVersion = REPO_SCHEMA_VERSION;
  }
  return globalForRepo.__sessionRepo;
}

export function setSessionRepository(repo: SessionRepository): void {
  globalForRepo.__sessionRepo = repo;
  globalForRepo.__sessionRepoVersion = REPO_SCHEMA_VERSION;
}
