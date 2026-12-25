import { ZodError } from "zod";

export class Problem extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

export async function handle(run: () => Promise<Response>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Problem) return json({ error: error.message }, error.status);
    if (error instanceof ZodError) return json({ error: error.issues[0]?.message || "Check the submitted values." }, 400);
    return json({ error: "Neander Month-End Close could not complete this request. Try again shortly." }, 503);
  }
}

export async function readBytes(request: Request, max: number) {
  const reader = request.body?.getReader();
  if (!reader) throw new Problem(400, "A request body is required.");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) return Buffer.concat(chunks, bytes);
      bytes += result.value.byteLength;
      if (bytes > max) {
        await reader.cancel().catch(() => undefined);
        throw new Problem(413, "The upload is too large.");
      }
      chunks.push(result.value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function body(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    throw new Problem(415, "Use JSON for this request.");
  }
  const bytes = await readBytes(request, 16_384);
  try {
    return JSON.parse(bytes.toString("utf-8")) as unknown;
  } catch {
    throw new Problem(400, "The request is not valid JSON.");
  }
}
