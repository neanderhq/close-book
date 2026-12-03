import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import type { Pool, PoolClient } from "pg";
import { db, one } from "./db";
import { Problem } from "./http";

export type Role = "controller" | "preparer" | "reviewer";
export type Actor = { uid: string; email: string; verified: boolean };
export type Member = { uid: string; email: string; role: Role; name: string; workspace_id: string; workspace: string; reminders: boolean };

export function authConfig() {
  const { NEANDER_AUTH_PROJECT_ID: projectId, NEANDER_AUTH_TENANT_ID: tenantId,
    NEANDER_AUTH_API_KEY: apiKey, NEANDER_AUTH_DOMAIN: authDomain } = process.env;
  if (!projectId || !tenantId || !apiKey || !authDomain) return null;
  const fixture = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  if (fixture && !/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(process.env.CLOSE_BOOK_ORIGIN ?? "")) {
    throw new Error("Identity emulator is only permitted at a local fixture origin");
  }
  return { projectId, tenantId, apiKey, authDomain, emulatorUrl: fixture ? process.env.CLOSE_BOOK_LOCAL_AUTH_URL : undefined };
}

export async function actor(request: Request, verified = true): Promise<Actor> {
  const token = request.headers.get("authorization")?.match(/^Bearer ([\w.-]{1,12000})$/)?.[1];
  if (!token) throw new Problem(401, "Sign in to continue.");
  const config = authConfig();
  if (!config) throw new Problem(503, "Managed sign-in is not configured.");
  const name = "close-book";
  const app = getApps().find(item => item.name === name) ??
    initializeApp({ credential: applicationDefault(), projectId: config.projectId }, name);
  const auth = getAuth(app).tenantManager().authForTenant(config.tenantId);
  const decoded = await auth.verifyIdToken(token, true).catch((error: { code?: string }) => {
    if (["auth/internal-error", "app/invalid-credential", "app/network-error"].includes(error.code ?? "")) throw error;
    throw new Problem(401, "Sign in again to continue.");
  });
  if (!decoded.email || (verified && !decoded.email_verified)) throw new Problem(403, "Verify your email to continue.");
  return { uid: decoded.uid, email: decoded.email.toLowerCase(), verified: decoded.email_verified === true };
}

export function findMember(uid: string, client: Pool | PoolClient = db()) {
  return one<Member>(client, "select m.*, w.name as workspace, w.reminders from members m join workspaces w on w.id=m.workspace_id where m.uid=$1", [uid]);
}

export async function member(request: Request) {
  const identity = await actor(request);
  const result = await findMember(identity.uid);
  if (!result) throw new Problem(403, "Join or create a workspace first.");
  return result;
}

export function controller(member: Member) {
  if (member.role !== "controller") throw new Problem(403, "Only the controller can do that.");
}
