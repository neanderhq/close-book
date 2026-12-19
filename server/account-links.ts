import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import { z } from "zod";

const requireRuntime = createRequire("/run/secrets/package.json");
const accountLinkPath = "/cloud/auth/account-link";
const result = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("issued"), code: z.string().regex(/^[!-~]{1,2048}$/) }),
  z.strictObject({ status: z.literal("no_action") }),
]);

type Purpose = "verify" | "reset";

function isLocalFixture(url: URL) {
  return url.protocol === "http:"
    && ["127.0.0.1", "host.docker.internal"].includes(url.hostname)
    && url.host === process.env.FIREBASE_AUTH_EMULATOR_HOST
    && /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(process.env.CLOSE_BOOK_ORIGIN ?? "");
}

async function accountLinkRequest(endpointUrl: string | undefined, purpose: Purpose, email: string) {
  const endpoint = new URL(endpointUrl ?? "");
  const runtimeUrl = process.env.NEANDER_PUBLISHED_RUNTIME_URL;
  const mode = process.env.NEANDER_AUTH_CREDENTIAL_MODE;
  const headers: Record<string, string> = { "content-type": "application/json" };

  // Gallery fixtures can issue codes directly without a published runtime.
  if (mode === undefined && runtimeUrl === undefined && isLocalFixture(endpoint)) {
    if (endpoint.href !== new URL(accountLinkPath, endpoint.origin).href) {
      throw new Error("Invalid fixture account-link endpoint");
    }
  } else {
    const keyFile = process.env.NEANDER_STARTING_KEY_FILE;
    if (mode !== "app-pass" || !keyFile) throw new Error("Published account-link credentials are unavailable");
    const runtime = new URL(runtimeUrl ?? "");
    if ((runtime.protocol !== "https:" && !isLocalFixture(runtime)) || runtime.href !== runtime.origin + "/"
      || endpoint.href !== new URL(accountLinkPath, runtime).href) {
      throw new Error("Invalid published account-link endpoint");
    }

    const key = (await readFile(keyFile, "utf8")).trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(key)) throw new Error("Invalid published runtime starting key");
    headers.authorization = "Bearer " + key;
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({ purpose, email }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status !== 200) throw new Error("Managed account link request was unavailable");
  const outcome = result.parse(await response.json());
  return outcome.status === "issued" ? outcome.code : null;
}

export async function managedAccountCode(purpose: Purpose, email: string) {
  try {
    const endpoint = process.env.NEANDER_AUTH_ACCOUNT_LINK_URL;
    if (endpoint !== undefined || process.env.NEANDER_PUBLISHED_RUNTIME_URL !== undefined
      || process.env.NEANDER_AUTH_CREDENTIAL_MODE !== undefined) {
      return await accountLinkRequest(endpoint, purpose, email);
    }

    const previewHelper = process.env.NEANDER_PREVIEW_ACCOUNT_LINK_HELPER;
    if (!previewHelper || !isAbsolute(previewHelper)) throw new Error("Preview account-link helper is unavailable");
    const { requestPreviewAccountLink } = requireRuntime(previewHelper) as {
      requestPreviewAccountLink(purpose: Purpose, email: string): Promise<string | null>;
    };
    const code = await requestPreviewAccountLink(purpose, email);
    if (code === null) return null;
    const outcome = result.parse({ status: "issued", code });
    return outcome.status === "issued" ? outcome.code : null;
  } catch {
    // Transport and provider errors may contain recipient data or credentials.
    throw new Error("Managed account link generation is unavailable");
  }
}
