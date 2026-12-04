"use client";

import { getApps, initializeApp } from "@firebase/app";
import { connectAuthEmulator, getAuth, type User } from "@firebase/auth";

export type AuthConfig = {
  projectId: string; tenantId: string; apiKey: string; authDomain: string; emulatorUrl?: string;
};

export async function api<T>(path: string, user?: User | null, data?: unknown, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (user) headers.set("authorization", "Bearer " + await user.getIdToken());
  if (data !== undefined) headers.set("content-type", "application/json");
  const result = await fetch(path, {
    ...options, headers, method: options.method ?? (data === undefined ? "GET" : "POST"),
    body: data === undefined ? options.body : JSON.stringify(data), cache: "no-store",
  });
  if (result.ok && headers.get("accept") === "application/octet-stream") return await result.blob() as T;
  const payload = await result.json().catch(() => null);
  if (!result.ok) throw new Error(payload?.error ?? "The request failed. Try again.");
  return payload as T;
}

export async function loadAuth() {
  const { auth: config } = await api<{ auth: AuthConfig | null }>("/api/session");
  if (!config) return null;
  const name = "close-book";
  const existing = getApps().find(app => app.name === name);
  const app = existing ?? initializeApp(config, name);
  const auth = getAuth(app);
  if (config.emulatorUrl && !auth.emulatorConfig) connectAuthEmulator(auth, config.emulatorUrl, { disableWarnings: true });
  auth.tenantId = config.tenantId;
  return auth;
}

const authMessages: Record<string, string> = {
  "auth/invalid-credential": "Check your email and password.",
  "auth/email-already-in-use": "An account already uses this email. Sign in or reset your password.",
  "auth/weak-password": "Choose a longer password.",
  "auth/invalid-action-code": "This account link has expired or was already used.",
  "auth/expired-action-code": "This account link has expired. Request a new email.",
  "auth/too-many-requests": "Too many attempts. Try again later.",
  "auth/network-request-failed": "Sign-in could not reach the identity service. Check your connection.",
};

export function publicError(error: unknown) {
  if (error && typeof error === "object" && "code" in error) {
    return authMessages[String(error.code)] ?? "The identity service could not complete this action.";
  }
  return error instanceof Error ? error.message : "The request could not be completed.";
}
