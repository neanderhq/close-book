import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";
import pg from "pg";
import sample from "../fixtures/close-book-sample.json" with { type: "json" };
import { button, heading, signIn, uploadEvidence } from "./support/browser-journeys.mjs";
import { createCloseBookProviders } from "./support/close-book-providers.mjs";
import { assertGalleryPaths } from "./support/gallery-manifest.mjs";
import { freePort, waitReady } from "./test-server.mjs";

const viewport = { width: 1440, height: 960 };
const captureTime = "2026-12-09T07:59:00Z";
const output = ".neander/screenshots";
const databasePassword = randomBytes(24).toString("hex");
const database = "close-book-gallery-" + randomUUID();
const fixedEnvironment = {
  PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
  TZ: "UTC", NEXT_TELEMETRY_DISABLED: "1",
};
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", timeout: 120_000 }).trim();

async function waitForDatabase() {
  for (let attempt = 0; ; attempt++) {
    try {
      docker("exec", database, "pg_isready", "-h", "127.0.0.1", "-U", "postgres");
      return;
    } catch (error) {
      if (attempt === 59) throw error;
      await pause(250);
    }
  }
}

async function stopApp(app) {
  if (!app?.pid || app.exitCode !== null || app.signalCode !== null) return;
  await new Promise(resolve => {
    const force = setTimeout(() => app.kill("SIGKILL"), 5000);
    app.once("exit", () => {
      clearTimeout(force);
      resolve();
    });
    app.kill("SIGTERM");
  });
}

async function capture(page, label) {
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  await expect(heading(page, "Welcome back")).toHaveCount(0);
  await expect(page.getByText("Loading close records…", { exact: true })).toHaveCount(0);
  await expect(button(page, "Reload workspace")).toHaveCount(0);
  await expect(page.locator("input[type=password]:visible, input[type=email]:visible")).toHaveCount(0);
  const visibleText = await page.locator("body").innerText();
  assert.ok(!/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(visibleText), "Gallery must not display email addresses");

  await page.mouse.move(0, 0);
  await page.evaluate(async () => {
    document.activeElement?.blur();
    window.scrollTo(0, 0);
    const fonts = await Promise.all([400, 500, 600].map(weight => document.fonts.load(weight + ' 14px "Inter"', "Close Book")));
    await document.fonts.ready;
    if (fonts.some(faces => !faces.length || faces.some(face => face.status !== "loaded"))) {
      throw new Error("The bundled Inter fonts did not load");
    }
  });

  const png = await page.screenshot({ animations: "disabled", caret: "hide", scale: "css" });
  assert.equal(png.readUInt32BE(16), viewport.width, label + " width");
  assert.equal(png.readUInt32BE(20), viewport.height, label + " height");
  return png;
}

async function renderGallery(browser, origin, providers) {
  const allowedOrigins = new Set([origin, providers.environment.CLOSE_BOOK_LOCAL_AUTH_URL]);
  const pageErrors = [];
  async function visit(role, url = origin) {
    const context = await browser.newContext({
      viewport, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC",
      colorScheme: "light", reducedMotion: "reduce", serviceWorkers: "block",
    });
    await context.route("**/*", route => allowedOrigins.has(new URL(route.request().url()).origin)
      ? route.continue() : route.abort());
    await context.addInitScript(() => {
      let state = 1;
      Math.random = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 2 ** 32;
      };
    });
    const page = await context.newPage();
    page.on("pageerror", () => pageErrors.push(role));
    await page.goto(url);
    const person = sample.people.find(person => person.role === role);
    await signIn(page, person.email, providers.seededPassword);
    await expect(page.getByRole("button", { name: new RegExp("Account menu for " + person.name + "$") })).toBeVisible();
    // Freeze the visible UI clock while leaving the fixture's authentication timestamps valid.
    await page.clock.setFixedTime(new Date(captureTime));
    return page;
  }

  const controller = await visit("controller");
  await expect(heading(controller, "November 2026")).toBeInViewport();
  await expect(heading(controller, "Close tasks")).toBeInViewport();
  await expect(button(controller, "Confirm operating cash balances")).toBeInViewport();
  await expect(controller.getByText("13% complete", { exact: true })).toBeInViewport();
  const cover = await capture(controller, "Cover");

  const title = "Confirm expense completeness";
  const evidenceName = "november-expense-support.csv";
  const preparer = await visit("preparer");
  // Use an actionable click while the workspace moves focus to its period heading.
  await button(preparer, title).click();
  await expect(preparer).toHaveURL(url => url.searchParams.has("task"));
  await expect(heading(preparer, title)).toBeVisible();
  await uploadEvidence(preparer, evidenceName, Buffer.from("category,total\nTravel,125\nSupplies,75\n"));
  await button(preparer, "Submit for review").click();
  await expect(preparer.getByText("In review", { exact: true })).toBeVisible();

  const reviewer = await visit("reviewer", preparer.url());
  await expect(heading(reviewer, title)).toBeInViewport();
  await expect(button(reviewer, "Sign off")).toBeInViewport();
  await expect(button(reviewer, "Request changes")).toBeInViewport();
  await expect(reviewer.getByRole("button", { name: /november-expense-support\.csv/ })).toBeInViewport();
  await expect(reviewer.getByText("Submitted for review", { exact: true })).toBeInViewport();
  const review = await capture(reviewer, "Task review");

  await controller.getByRole("combobox", { name: "Close period" }).click();
  await controller.getByRole("option", { name: "October 2026", exact: true }).click();
  await expect(heading(controller, "October 2026")).toBeInViewport();
  await expect(controller.getByText("100% complete", { exact: true })).toBeInViewport();
  await controller.getByRole("tab", { name: "Activity", exact: true }).click();
  await expect(heading(controller, "Period activity")).toBeInViewport();
  await expect(controller.getByText("Period closed", { exact: true })).toBeInViewport();
  const history = await capture(controller, "Period history");
  assert.equal(pageErrors.length, 0, "The gallery journeys reported browser errors");

  return new Map([["cover.png", cover], ["task-review.png", review], ["period-history.png", history]]);
}

try {
  docker("info", "--format", "{{.ServerVersion}}");
} catch {
  throw new Error("A running Docker engine is required for the disposable gallery database.");
}
// Keep pnpm's installed store and configuration visible to the nested build.
const packageManagerEnvironment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(?:PNPM_HOME|XDG_(?:CACHE|CONFIG|DATA|STATE)_HOME|(?:NPM|PNPM)_CONFIG_.*)$/i.test(key)));
execFileSync("pnpm", ["--config.verify-deps-before-run=error", "run", "build"], {
  env: { ...packageManagerEnvironment, ...fixedEnvironment },
  stdio: "inherit",
});

let app, browser, providers, databaseStarted;
try {
  execFileSync("docker", ["run", "--detach", "--name", database, "--publish", "127.0.0.1::5432",
    "--env", "POSTGRES_PASSWORD", "postgres:16-alpine"], {
    env: { ...process.env, POSTGRES_PASSWORD: databasePassword }, timeout: 120_000,
  });
  databaseStarted = true;
  const dbAddress = docker("port", database, "5432/tcp");
  assert.match(dbAddress, /^127\.0\.0\.1:\d+$/);
  await waitForDatabase();
  const databaseUrl = "postgresql://postgres:" + databasePassword + "@" + dbAddress + "/postgres";
  const env = { ...fixedEnvironment, DATABASE_URL: databaseUrl };
  for (const script of [".neander/migrate.mjs", "scripts/seed.mjs"]) {
    execFileSync(process.execPath, [script], { env, stdio: "inherit", timeout: 30_000 });
  }
  // Keep activity produced by the real upload and review flow on the fictional timeline.
  const pool = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 4000 });
  try {
    await pool.query(`alter table activity alter column happened_at set default timestamptz '${captureTime}'`);
  } finally {
    await pool.end();
  }

  const port = await freePort();
  const origin = "http://127.0.0.1:" + port;
  providers = await createCloseBookProviders({ origin });
  app = spawn(process.execPath, [".next/standalone/server.js"], {
    env: { ...env, ...providers.environment, HOSTNAME: "127.0.0.1", PORT: String(port),
      CLOSE_BOOK_RUNTIME_SECRET: randomBytes(32).toString("base64url") },
    stdio: ["ignore", "inherit", "inherit"],
  });
  let startupError;
  app.once("error", error => { startupError = error; });
  await waitReady(origin, () => startupError || app.exitCode !== null || app.signalCode !== null);
  assert.equal((await fetch(origin + "/api/ready", { signal: AbortSignal.timeout(5000) })).status, 200);

  browser = await chromium.launch({ headless: true });
  const captures = await renderGallery(browser, origin, providers);
  const manifest = await readFile(".neander/template.yaml", "utf8");
  assertGalleryPaths(manifest, [...captures.keys()].map(name => output + "/" + name));
  const hashes = new Set([...captures.values()].map(bytes => createHash("sha256").update(bytes).digest("hex")));
  assert.equal(hashes.size, captures.size, "Gallery must contain distinct captures");
  await mkdir(output, { recursive: true });
  for (const [name, png] of captures) {
    await writeFile(join(output, name), png);
    console.log(name + " " + viewport.width + "x" + viewport.height);
  }
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      await stopApp(app);
    } finally {
      try {
        await providers?.close();
      } finally {
        if (databaseStarted) docker("rm", "--force", "--volumes", database);
      }
    }
  }
}
