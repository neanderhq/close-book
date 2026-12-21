import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sample from "../fixtures/close-book-sample.json" with { type: "json" };
import { createCloseBookProviders } from "./support/close-book-providers.mjs";
import { freePort, waitReady } from "./test-server.mjs";

const exec = promisify(execFile);
const image = process.env.NEANDER_TEMPLATE_IMAGE;
const database = process.env.NEANDER_TEMPLATE_TEST_DATABASE_URL;
const secret = process.env.CLOSE_BOOK_RUNTIME_SECRET;
assert.ok(image && database && secret, "Run with the template verifier's image, disposable database and runtime secret.");

const listen = new URL(process.env.NEANDER_TEMPLATE_TEST_ORIGIN || `http://127.0.0.1:${await freePort()}`);
assert.ok(listen.protocol === "http:" && ["127.0.0.1", "localhost"].includes(listen.hostname) && listen.port &&
  listen.pathname === "/" && !listen.username && !listen.password && !listen.search && !listen.hash,
"The template smoke server needs a loopback HTTP origin with an explicit port.");
listen.hostname = "127.0.0.1";
const origin = listen.origin;
const name = "close-book-template-" + randomUUID();
const temporary = await mkdtemp(join(tmpdir(), "close-book-template-"));
const bundle = join(temporary, "environment");
const startingKeyFile = join(temporary, "starting-key");
const mountedStartingKey = "/run/secrets/neander_starting_key";
const hostNetwork = process.platform === "linux";
const networking = hostNetwork ? ["--network", "host"] : ["--publish", `127.0.0.1:${listen.port}:8080`];
let providers;
let containerAttempted = false;

function containerUrl(value) {
  const url = new URL(value);
  if (!hostNetwork && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) url.hostname = "host.docker.internal";
  return url.href;
}

function lines(values) {
  return Object.entries(values).map(([key, value]) => {
    assert.match(key, /^[A-Z][A-Z0-9_]*$/);
    assert.ok(typeof value === "string" && !/[\r\n\0]/.test(value), `Invalid test value for ${key}.`);
    return key + "=" + value;
  }).join("\n") + "\n";
}

async function call(path, token, input, status = 200) {
  const response = await fetch(origin + path, {
    method: input ? "POST" : "GET",
    headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...(input ? { "content-type": "application/json" } : {}) },
    ...(input ? { body: JSON.stringify(input) } : {}),
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(response.status, status, path);
  return response.json();
}

async function ready() {
  await waitReady(origin);
  assert.deepEqual(await call("/api/ready"), { status: "ready" });
}

try {
  providers = await createCloseBookProviders({ origin, containerUrl, appPass: true });
  await providers.writeStartingKey(startingKeyFile, 0o444);
  await writeFile(bundle, lines({
    ...providers.environment, DATABASE_URL: containerUrl(database), CLOSE_BOOK_RUNTIME_SECRET: secret,
    NEANDER_STARTING_KEY_FILE: mountedStartingKey,
    ...(hostNetwork ? { PORT: listen.port, HOSTNAME: listen.hostname } : {}),
  }), { mode: 0o444 });
  containerAttempted = true;
  await exec("docker", [
    "run", "--detach", "--pull=never", "--init", "--name", name, ...networking,
    "--mount", `type=bind,source=${bundle},target=/run/secrets/neander_environment,readonly`,
    "--mount", `type=bind,source=${startingKeyFile},target=${mountedStartingKey},readonly`, image,
  ], { timeout: 60_000 });
  await ready();

  const html = await fetch(origin, { signal: AbortSignal.timeout(8000) });
  assert.ok(html.ok && /Month-End Close/.test(await html.text()), "A built app serves the normal entry");
  await call("/api/close/dashboard", null, null, 401);
  const maya = sample.people.find(person => person.role === "controller");
  const token = await providers.tokenFor(maya.email);
  const session = await call("/api/session", token);
  assert.equal(session.member.workspace, sample.workspace.name);
  assert.equal(session.member.role, "controller");
  const dashboard = await call("/api/close/dashboard", token);
  assert.deepEqual(dashboard.periods.map(period => period.month), ["2026-11-01", "2026-10-01"]);
  assert.ok(dashboard.periods[1].closed_at);
  const periodId = sample.periods[1].id;
  const period = await call("/api/close/periods/" + periodId, token);
  assert.deepEqual([period.total, period.signed, period.review, period.blocked], [8, 1, 1, 1]);

  const task = period.tasks.find(item => item.title === "Confirm expense completeness");
  const changed = await call("/api/close/tasks/" + task.id, token, {
    action: "assign", owner: task.owner_id, reviewer: task.reviewer_id, due: "2026-12-09",
  });
  assert.equal(changed.due_on, "2026-12-09");
  // Repeat initialization after a real app edit, then verify the container reloads it.
  await exec(process.execPath, ["scripts/seed.mjs"], { env: { ...process.env, DATABASE_URL: database }, timeout: 10_000 });
  await exec("docker", ["restart", "--time", "5", name], { timeout: 35_000 });
  await ready();
  const reopened = await call("/api/close/tasks/" + task.id, token);
  assert.equal(reopened.due_on, "2026-12-09");
  assert.equal(reopened.events[0].actor_name, maya.name);
  assert.equal(reopened.events[0].action, "Assignment updated");
  console.log("Close Book built-image smoke passed with migrated PostgreSQL, a fictional controller, both periods and a persistent task change.");
} finally {
  try {
    if (containerAttempted) {
      await exec("docker", ["rm", "--force", name], { timeout: 35_000 }).catch(error => {
        if (!error.stderr?.includes("No such container")) throw error;
      });
    }
  } finally {
    try {
      await providers?.close();
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
}
