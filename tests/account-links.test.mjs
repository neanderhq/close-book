import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { managedAccountCode } from "../server/account-links.ts";

const origin = "https://runtime.example.test";
const endpoint = origin + "/cloud/auth/account-link";
const email = "controller@example.test";
const unavailable = { message: "Managed account link generation is unavailable" };

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "close-book-account-links-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const keyFile = join(directory, "starting-key");
  const preview = join(directory, "account-link.cjs");
  const key = randomBytes(32).toString("base64url");
  await writeFile(keyFile, key + "\n", { mode: 0o600 });
  await writeFile(preview, `
    exports.requestPreviewAccountLink = async (purpose, email) => {
      if (email !== "controller@example.test") throw new Error("Provider rejected the identity");
      return purpose === "verify" ? "preview-code" : null;
    };
  `);
  const env = {
    NEANDER_PUBLISHED_RUNTIME_URL: origin,
    NEANDER_AUTH_ACCOUNT_LINK_URL: endpoint,
    NEANDER_AUTH_CREDENTIAL_MODE: "app-pass",
    NEANDER_STARTING_KEY_FILE: keyFile,
    NEANDER_PREVIEW_ACCOUNT_LINK_HELPER: preview,
  };
  const previous = Object.fromEntries(Object.keys(env).map(name => [name, process.env[name]]));
  const configure = (overrides = {}) => {
    for (const [name, value] of Object.entries({ ...env, ...overrides })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  t.after(() => configure(previous));
  configure();
  return { configure, key, preview };
}

test("Compose binds the credential mode for the managed account-link service", async () => {
  const compose = await readFile(new URL("../.neander/compose.yaml", import.meta.url), "utf8");
  assert.match(compose, /^    - service: web\n      name: NEANDER_AUTH_CREDENTIAL_MODE\n      required: false\n      source: provisioned\n      provider: IdentityPlatform$/m);
});

test("published verification and reset use the mounted starting key", async t => {
  const { key } = await fixture(t);
  const purposes = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.href, endpoint);
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    assert.ok(options.headers.authorization === "Bearer " + key, "Expected the disposable starting key");
    const { purpose } = JSON.parse(options.body);
    assert.deepEqual(JSON.parse(options.body), { purpose, email });
    purposes.push(purpose);
    return Response.json(purpose === "verify" ? { status: "issued", code: "verify-code" } : { status: "no_action" });
  });
  assert.equal(await managedAccountCode("verify", email), "verify-code");
  assert.equal(await managedAccountCode("reset", email), null);
  assert.deepEqual(purposes, ["verify", "reset"]);
});

test("invalid published configuration fails before sending credentials or using Preview", async t => {
  const { configure } = await fixture(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ status: "no_action" }));
  for (const overrides of [
    { NEANDER_AUTH_CREDENTIAL_MODE: undefined },
    { NEANDER_AUTH_CREDENTIAL_MODE: "legacy" },
    { NEANDER_AUTH_ACCOUNT_LINK_URL: undefined },
    { NEANDER_AUTH_ACCOUNT_LINK_URL: "https://other.example.test/cloud/auth/account-link" },
    { NEANDER_AUTH_ACCOUNT_LINK_URL: endpoint + "?other=1" },
    { NEANDER_AUTH_ACCOUNT_LINK_URL: origin + "/cloud/auth/first-publisher" },
    { NEANDER_STARTING_KEY_FILE: undefined },
    { NEANDER_STARTING_KEY_FILE: "/dev/null" },
  ]) {
    configure(overrides);
    await assert.rejects(managedAccountCode("verify", email), unavailable);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("Preview uses the mounted helper and fails closed if it is missing or rejects the identity", async t => {
  const { configure, preview } = await fixture(t);
  const previewEnv = {
    NEANDER_PUBLISHED_RUNTIME_URL: undefined,
    NEANDER_AUTH_ACCOUNT_LINK_URL: undefined,
    NEANDER_AUTH_CREDENTIAL_MODE: undefined,
    NEANDER_STARTING_KEY_FILE: undefined,
  };
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ status: "no_action" }));
  configure(previewEnv);
  assert.equal(await managedAccountCode("verify", email), "preview-code");
  assert.equal(await managedAccountCode("reset", email), null);
  await assert.rejects(managedAccountCode("verify", "unverified@example.test"), unavailable);
  configure({ ...previewEnv, NEANDER_PREVIEW_ACCOUNT_LINK_HELPER: preview + ".missing" });
  await assert.rejects(managedAccountCode("verify", email), unavailable);
  assert.equal(fetch.mock.callCount(), 0);
});
