// Tiny in-memory store behind utils/sessionCache.ts. It has no model imports so the User model can
// bust it without an import cycle.
export interface SessionUser {
  id: string;
  username: string;
  email: string;
  role: "owner" | "user";
  tokenVersion: number;
}

export const SESSION_TTL_MS = 10_000;
export const sessionStore = new Map<string, { user: SessionUser; at: number }>();
export const inflight = new Map<string, Promise<SessionUser | null>>();
let generation = 0;
export const currentGeneration = () => generation;

export function bustSessions(): void {
  generation++;
  sessionStore.clear();
  inflight.clear();
}
