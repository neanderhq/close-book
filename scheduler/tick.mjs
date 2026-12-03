export async function handler(event) {
  const url = new URL(process.env.CLOSE_BOOK_TICK_URL);
  if (url.protocol !== "https:" || url.pathname !== "/api/close/jobs/tick" ||
      typeof event?.token !== "string" || !/^[\w-]{43}$/.test(event.token)) {
    throw new Error("Close Book scheduler configuration is invalid.");
  }
  const response = await fetch(url, { method: "POST", headers: { authorization: "Bearer " + event.token },
    signal: AbortSignal.timeout(25_000), redirect: "error" });
  if (!response.ok) throw new Error(`Close Book reminder callback returned ${response.status}.`);
  return response.json();
}
