import { createHmac } from "node:crypto";

export function origin() {
  const url = new URL(process.env.CLOSE_BOOK_ORIGIN ?? "");
  const isLoopback = url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if ((!isLoopback && url.protocol !== "https:") || url.pathname !== "/" ||
      url.username || url.password || url.search || url.hash) throw new Error("Invalid managed origin");
  return url.origin;
}

export function secret(purpose: string) {
  const key = process.env.CLOSE_BOOK_RUNTIME_SECRET;
  if (!key || key.length < 24) throw new Error("Managed runtime secret is unavailable");
  return createHmac("sha256", key).update("close-book:" + purpose).digest();
}

export function recipientAllowlist() {
  const configured = process.env.CLOSE_BOOK_TEST_RECIPIENTS;
  return configured ? configured.toLowerCase().split(",").map(value => value.trim()) : null;
}

export function allowedRecipient(email: string) {
  return recipientAllowlist()?.includes(email.toLowerCase()) ?? true;
}
