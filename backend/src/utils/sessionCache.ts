import { User } from "../models/User.js";
import { AUTH_COOKIE_NAME, verifyAuthToken } from "./jwt.js";
import { currentGeneration, inflight, SESSION_TTL_MS, sessionStore } from "./sessionStore.js";
import type { SessionUser } from "./sessionStore.js";
import { parseCookie } from "cookie";

export type { SessionUser };

// One lean, projected read per user per 10 s instead of one per request/socket event. Every User
// write busts the cache (see models/User.ts), so logout / password reset still take effect at once.
// The TTL only matters if another server instance changes the user.
export async function getSessionUser(userId: string): Promise<SessionUser | null> {
  const hit = sessionStore.get(userId);
  if (hit && Date.now() - hit.at < SESSION_TTL_MS) return hit.user;

  const pending = inflight.get(userId);
  if (pending) return pending;

  const gen = currentGeneration();
  const load = (async () => {
    const u = await User.findById(userId).select("username email role tokenVersion").lean();
    if (!u) return null;
    const user: SessionUser = { id: String(u._id), username: u.username, email: u.email, role: u.role, tokenVersion: u.tokenVersion };
    // A write that happened while we were reading must not be overwritten by our stale result.
    if (gen === currentGeneration()) {
      if (sessionStore.size > 5000) sessionStore.clear();
      sessionStore.set(userId, { user, at: Date.now() });
    }
    return user;
  })().finally(() => {
    if (gen === currentGeneration()) inflight.delete(userId);
  });
  inflight.set(userId, load);
  return load;
}

// Verifies the JWT signature/expiry and that its tokenVersion is still current.
export async function authenticateToken(token: string | undefined): Promise<SessionUser | null> {
  const p = token ? verifyAuthToken(token) : null;
  if (!p) return null;
  const u = await getSessionUser(p.userId);
  return u && u.tokenVersion === p.tokenVersion ? u : null;
}

export const authenticateCookieHeader = (header?: string) =>
  authenticateToken(parseCookie(header ?? "")[AUTH_COOKIE_NAME]);
