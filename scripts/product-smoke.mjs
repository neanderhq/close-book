import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import pg from "pg";
import { freePort, waitReady } from "./test-server.mjs";
import { button, heading, openTask, signIn, uploadEvidence } from "./support/browser-journeys.mjs";
import { createCloseBookProviders } from "./support/close-book-providers.mjs";

const appPort = await freePort();
const origin = "http://127.0.0.1:" + appPort;
const evidenceDir = process.env.CLOSE_BOOK_TEST_EVIDENCE;
const recipient = Object.fromEntries(["controller", "preparer", "reviewer", "outsider", "other"].map(role => [role, role + "@example.test"]));
const rotationRecipients = Array.from({ length: 31 }, (_, index) => `reminder-${index + 1}@example.test`);
const testRecipients = [...Object.values(recipient), ...rotationRecipients];
const providers = await createCloseBookProviders({ origin, recipients: testRecipients, seedSample: false, appPass: true });
const password = randomBytes(24).toString("base64url") + "Aa1!";
const name = "close-book-smoke-" + randomUUID();
const storageBytes = Buffer.from("month,account,amount\nNovember,Operating cash,5000\n");
let browser, postgres, child, pool, temporary;
const screenshots = [];
const phone = process.env.CLOSE_BOOK_ALL_PHONE === "1";
const keyboard = process.env.CLOSE_BOOK_KEYBOARD === "1";
const pageErrors = [];

function docker(...args) { return execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); }

async function runApp(env) {
  const processHandle = spawn(process.execPath, [".next/standalone/server.js"], { env, stdio: ["ignore", "inherit", "inherit"] });
  await waitReady(origin);
  assert.equal((await fetch(origin + "/api/ready")).status, 200);
  return processHandle;
}

async function stopApp(processHandle) {
  if (!processHandle || processHandle.exitCode !== null) return;
  await new Promise(resolve => { processHandle.once("exit", resolve); processHandle.kill("SIGTERM"); });
}

async function verifyPreviewAccountLinks(env, directory) {
  const helper = join(directory, "preview-account-link.cjs");
  const callsFile = join(directory, "preview-account-link-calls");
  await writeFile(callsFile, "");
  await writeFile(helper, `
    const { appendFile } = require("node:fs/promises");
    exports.requestPreviewAccountLink = async (purpose, email) => {
      await appendFile(${JSON.stringify(callsFile)}, JSON.stringify({ purpose, email }) + "\\n");
      if (email.startsWith("preview-reject-")) throw new Error("Fixture provider rejected the request");
      return "preview-" + purpose + "-code";
    };
  `);
  const previewEnv = { ...env, GCE_METADATA_HOST: providers.environment.FIREBASE_AUTH_EMULATOR_HOST,
    METADATA_SERVER_DETECTION: "assume-present" };
  delete previewEnv.NEANDER_AUTH_ACCOUNT_LINK_URL;
  delete previewEnv.NEANDER_AUTH_CREDENTIAL_MODE;
  delete previewEnv.NEANDER_PUBLISHED_RUNTIME_URL;
  delete previewEnv.NEANDER_STARTING_KEY_FILE;

  const expectedCalls = [];
  const accountRequestCount = providers.accountRequests.length;
  const workloadRequestCount = providers.workloadIdentityRequests;
  for (const [scenario, path] of [["success", helper], ["reject", helper], ["missing", helper + ".missing"]]) {
    const verifyEmail = `preview-${scenario}-verify@example.test`;
    const resetEmail = `preview-${scenario}-reset@example.test`;
    providers.createUser({ email: verifyEmail, verified: false });
    providers.createUser({ email: resetEmail });
    const token = await providers.tokenFor(verifyEmail);
    const mailStart = providers.messages.length;
    const preview = await runApp({ ...previewEnv, NEANDER_PREVIEW_ACCOUNT_LINK_HELPER: path,
      CLOSE_BOOK_TEST_RECIPIENTS: [verifyEmail, resetEmail].join(",") });
    try {
      const verify = await fetch(origin + "/api/session", {
        method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify({ action: "verify" }), signal: AbortSignal.timeout(8000),
      });
      assert.equal(verify.status, scenario === "success" ? 200 : 503, `Preview verification (${scenario})`);
      const reset = await fetch(origin + "/api/session", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "reset", email: resetEmail }), signal: AbortSignal.timeout(8000),
      });
      assert.equal(reset.status, 200);
      assert.deepEqual(await reset.json(), { requested: true });
      if (scenario !== "missing") {
        expectedCalls.push({ purpose: "verify", email: verifyEmail }, { purpose: "reset", email: resetEmail });
      }
      const calls = (await readFile(callsFile, "utf8")).trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
      assert.deepEqual(calls, expectedCalls);
      if (scenario === "success") {
        const verification = await mail(verifyEmail, /^Verify/, mailStart);
        const recovery = await mail(resetEmail, /^Reset/, mailStart);
        assert.equal(new URL(verification.url).hash, "#mode=verify&code=preview-verify-code");
        assert.equal(new URL(recovery.url).hash, "#mode=reset&code=preview-reset-code");
      }
      assert.equal(providers.messages.length - mailStart, scenario === "success" ? 2 : 0, `Preview mail (${scenario})`);
      assert.equal(providers.accountRequests.length, accountRequestCount);
      assert.equal(providers.workloadIdentityRequests, workloadRequestCount);
    } finally {
      await stopApp(preview);
    }
  }
  console.log("Standalone Preview verification and reset used the mounted helper and failed closed on missing or rejected requests.");
}

async function activate(page, label) {
  const control = button(page, label);
  if (keyboard) {
    await expect(control).toBeEnabled();
    await control.press("Enter");
  } else await control.click();
}

async function pick(page, label, value, otherOptions = []) {
  const selector = page.getByRole("combobox", { name: label, exact: true });
  const option = page.getByRole("option", { name: value, exact: true });
  if (keyboard) await selector.press("ArrowDown");
  else await selector.click();
  for (const name of otherOptions) {
    await expect(page.getByRole("option", { name, exact: true })).toBeVisible();
  }
  if (keyboard) {
    await option.focus();
    await option.press("Enter");
  } else {
    await option.click();
  }
}

async function inspect(page, name, axe = true) {
  const original = page.viewportSize();
  const baseline = [[original.width, original.height]];
  const sizes = process.env.CLOSE_BOOK_VISUAL_MATRIX === "1"
    ? [...baseline, [1440, 900], [820, 900], [375, 812], [1280, 600], [375, 600], [390, 844]]
    : baseline;
  for (const dimensions of new Map(sizes.map(size => [size.join("x"), size])).values()) {
    const [width, height] = dimensions;
    const label = sizes.length === 1 ? name : name + "-" + dimensions.join("x");
    await page.setViewportSize({ width, height });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(document.getAnimations().filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime))
        .map(animation => animation.finished.catch(() => undefined)));
    });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label + " has horizontal overflow");
    const tracks = await page.locator('[data-slot="tabs-list"]').evaluateAll(elements => elements.every(element => {
      const track = element.getBoundingClientRect();
      return [...element.querySelectorAll('[role="tab"]')].every(tab => {
        const edges = tab.getBoundingClientRect();
        return edges.top >= track.top - 1 && edges.bottom <= track.bottom + 1;
      });
    }));
    assert.ok(tracks, label + " has a tab outside its track");
    const footerOrder = await page.locator('[data-slot="dialog-footer"]').evaluateAll(elements => elements.every(element => {
      const buttons = [...element.querySelectorAll("button")].map(button => button.getBoundingClientRect());
      return buttons.every((button, index) => index === 0 || button.top >= buttons[index - 1].top - 1);
    }));
    assert.ok(footerOrder, label + " reverses the visual dialog action order");
    if (axe) {
      const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(node => ({ target: node.target, summary: node.failureSummary })) })), [], label);
    }
    if (evidenceDir) {
      const path = evidenceDir + "/" + label + ".png";
      await page.screenshot({ path, fullPage: true, animations: "disabled" });
      screenshots.push(path);
    }
  }
  await page.setViewportSize(original);
  console.log("Checked", name);
}

async function mail(to, subject, from = 0) {
  const row = providers.messages.slice(from).find(item => item.Destination.ToAddresses[0] === to && subject.test(item.Content.Simple.Subject.Data));
  assert.ok(row, "Expected " + subject + " through the actual application sender");
  const text = row.Content.Simple.Body.Text.Data;
  const html = row.Content.Simple.Body.Html.Data;
  const url = text.match(/http:\/\/127\.0\.0\.1:\d+\/[^\s]+/)?.[0];
  assert.ok(url, "Plain text retains the action URL");
  assert.ok(html.includes(url.replaceAll("&", "&amp;")), "HTML and text use the same action");
  assert.equal(new URL(url).origin, origin);
  return { text, html, url };
}

async function visit(context, width) {
  const page = await context.newPage();
  if (width || phone) await page.setViewportSize({ width: width ?? 375, height: phone ? 812 : 780 });
  page.on("pageerror", error => pageErrors.push(error.message));
  return page;
}

async function signup(page, email, inviteUrl = origin) {
  await page.goto(inviteUrl);
  await activate(page, "Create an account");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await activate(page, "Create an account");
  await page.getByRole("status").getByText(/Verification email requested/).waitFor();
  const link = await mail(email, /^Verify/);
  const redeem = await visit(page.context());
  await redeem.goto(link.url);
  await redeem.getByText(/Email verified/).waitFor();
  await redeem.close();
  await activate(page, "I verified my email");
}

async function verifyEvidenceAccountSwitch(browser, taskUrl, evidencePath, title) {
  const context = await browser.newContext();
  const resume = Promise.withResolvers();
  try {
    const page = await visit(context);
    await page.goto(taskUrl);
    await signIn(page, recipient.reviewer, password);
    await heading(page, title).waitFor();
    const url = origin + "/api/close/" + evidencePath;
    const authorized = Promise.withResolvers();
    await page.route(url, async (route) => {
      const response = await route.fetch();
      authorized.resolve(response.status());
      await resume.promise;
      await route.fulfill({ response });
    });
    await page.getByRole("button", { name: /Cash support\.csv/ }).click();
    assert.equal(await authorized.promise, 200);
    await page.getByRole("button", { name: /Account menu for/ }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await signIn(page, recipient.other, password);
    await page.getByRole("button", { name: /Account menu for/ }).waitFor();
    await expect(page.getByRole("button", { name: /Cash support\.csv/ })).toHaveCount(0);
    const delivered = page.waitForResponse(url);
    const download = page.waitForEvent("download", { timeout: 750 }).then(() => true, error => {
      if (error.name !== "TimeoutError") throw error;
      return false;
    });
    resume.resolve();
    await (await delivered).finished();
    assert.equal(await download, false, "The previous account's response must not create a download");
  } finally {
    resume.resolve();
    await context.close();
  }
}

async function checkAPI(path, token, expected, data) {
  const response = await fetch(origin + "/api/close/" + path, { method: data ? "POST" : "GET",
    headers: { ...(token ? { authorization: "Bearer " + token } : {}), "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  if (response.status !== expected) throw new Error(path + " expected " + expected + " got " + response.status + " " + await response.text());
  return response;
}

async function expectUploadBusy(upload, label) {
  const response = await upload;
  assert.equal(response.status, 503, label);
  assert.match((await response.json()).error, /evidence uploads are busy.*try again/i, label);
}

async function verifyWorkspaceEvidenceLimit(task, preparerToken, otherToken, outside, outsiderToken) {
  const { rows: [source] } = await pool.query("select workspace_id,owner_id from tasks where id=$1", [task]);
  const { rows: [other] } = await pool.query("select uid from members where workspace_id=$1 and email=$2", [source.workspace_id, recipient.other]);
  const { rows: [isolated] } = await pool.query("select workspace_id from members where uid=$1", [outside.uid]);
  const isolatedPreparer = providers.createUser({ email: "isolated-storage@example.test", password });
  const isolatedToken = await providers.tokenFor(isolatedPreparer.email, password);
  await pool.query("insert into members(uid,workspace_id,email,name,role) values($1,$2,$3,'Isolated fixture preparer','preparer')",
    [isolatedPreparer.uid, isolated.workspace_id, isolatedPreparer.email]);
  const { rows: periods } = await pool.query(
    "insert into periods(workspace_id,month) values($1,'2038-01-01'),($1,'2038-02-01'),($2,'2038-03-01') returning id",
    [source.workspace_id, isolated.workspace_id],
  );
  const [first, second, unrelated] = periods.map(period => period.id);
  const { rows: uploadTasks } = await pool.query(`
    insert into tasks(workspace_id,period_id,title,area,position,due_on,owner_id)
    values($1,$2,'First upload fixture','Cash',0,'2038-01-31',$3),
          ($1,$4,'Second upload fixture','Cash',0,'2038-02-28',$5),
          ($6,$7,'Isolated upload fixture','Cash',0,'2038-03-31',$8) returning id`,
  [source.workspace_id, first, source.owner_id, second, other.uid, isolated.workspace_id, unrelated, isolatedPreparer.uid]);
  const bytesLimit = 1024 * 1024 * 1024;
  const objectLimit = 1000;
  const remainingBytes = bytesLimit - storageBytes.length;
  const fullObjectSize = Math.floor(remainingBytes / (objectLimit - 1));
  await pool.query(`
    with inventory as (
      insert into tasks(workspace_id,period_id,title,area,position,due_on,owner_id)
      select $1,$2,'Retained evidence fixture '||n,'Cash',n,'2038-01-31',$3
      from generate_series(1,100) n returning id,position
    )
    insert into evidence(id,task_id,name,size,uploaded_by)
    select gen_random_uuid(),inventory.id,'Stored '||n||'.csv',
      $4::integer+case when position=100 and n=9 then $5::integer else 0 end,$3
    from inventory cross join lateral generate_series(1,case when position=100 then 9 else 10 end) n`,
  [source.workspace_id, first, source.owner_id, fullObjectSize, remainingBytes % (objectLimit - 1)]);

  const upload = (index, token, timeout = 20_000) => fetch(origin + "/api/close/tasks/" + uploadTasks[index].id + "/evidence", {
    method: "POST", headers: { authorization: "Bearer " + token, "x-file-name": "Capacity fixture.csv" },
    body: storageBytes, signal: AbortSignal.timeout(timeout),
  });
  try {
    const starts = providers.uploadStarts.length;
    const paused = providers.pauseNextUpload("session");
    const inProgress = upload(0, preparerToken);
    let accepted, pending;
    try {
      pending = await Promise.race([paused.started, inProgress]);
      assert.ok(pending.name?.startsWith("evidence/" + source.workspace_id + "/"));
      const dashboard = () => fetch(origin + "/api/close/dashboard", {
        headers: { authorization: "Bearer " + outsiderToken }, signal: AbortSignal.timeout(4_000),
      });
      await Promise.all([
        expectUploadBusy(upload(0, preparerToken, 4_000), "Same-period admission"),
        expectUploadBusy(upload(1, otherToken, 4_000), "Same-workspace admission"),
        dashboard().then(response => assert.equal(response.status, 200, "An independent workspace dashboard remains responsive")),
      ]);
      assert.equal(providers.uploadStarts.length, starts + 1, "Contention starts no second provider session");
      assert.equal((await upload(2, isolatedToken)).status, 201, "An independent workspace can still upload");
    } finally {
      paused.resume();
      accepted = await inProgress;
    }
    assert.equal(accepted.status, 201);
    await paused.finished;
    assert.deepEqual(providers.objects.get(pending.name), storageBytes);
    const denied = await upload(1, otherToken);
    assert.equal(denied.status, 409);
    assert.match(await denied.text(), /workspace has reached its evidence storage limit/i);
    assert.equal(providers.uploadStarts.length, starts + 2, "The full workspace starts no further provider session");
    const { rows: [usage] } = await pool.query(`select count(*)::int as files, sum(e.size)::int as bytes
      from evidence e join tasks t on t.id=e.task_id where t.workspace_id=$1`, [source.workspace_id]);
    assert.deepEqual(usage, { files: objectLimit, bytes: bytesLimit });
  } finally {
    const periodIds = [first, second, unrelated];
    await pool.query("delete from activity where period_id=any($1::uuid[])", [periodIds]);
    await pool.query("delete from evidence where task_id in (select id from tasks where period_id=any($1::uuid[]))", [periodIds]);
    await pool.query("delete from tasks where period_id=any($1::uuid[])", [periodIds]);
    await pool.query("delete from periods where id=any($1::uuid[])", [periodIds]);
    await pool.query("delete from members where uid=$1", [isolatedPreparer.uid]);
  }
}

async function withReminderFixtures(fixtures, verify) {
  const workspaceIds = fixtures.map(fixture => fixture.id);
  const periodIds = [];
  async function tickAndReadMail(accepted) {
    const start = providers.messages.length;
    const response = await providers.tick();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { accepted, uncertain: 0 });
    const messages = providers.messages.slice(start);
    assert.equal(messages.length, accepted);
    return messages;
  }

  try {
    for (const fixture of fixtures) {
      const owner = "reminder-" + fixture.id;
      await pool.query("insert into workspaces(id,name,reminders) values($1,$2,true)", [fixture.id, fixture.title]);
      await pool.query("insert into members(uid,workspace_id,email,name,role) values($1,$2,$3,'Fixture preparer','preparer')",
        [owner, fixture.id, fixture.email]);
      const { rows: [period] } = await pool.query(
        "insert into periods(workspace_id,month) values($1,date_trunc('month',now() at time zone 'UTC')::date) returning id",
        [fixture.id],
      );
      periodIds.push(period.id);
      await pool.query(`insert into tasks(id,workspace_id,period_id,title,area,position,due_on,owner_id)
        select (lpad(($6::int+n)::text,8,'0') || right($1::uuid::text,28))::uuid,
          $1,$2,$3 || ' ' || n,'Cash',n,(now() at time zone 'UTC')::date+1,$4
        from generate_series(1,$5::int) n`,
      [fixture.id, period.id, fixture.title, owner, fixture.count, fixture.idOffset]);
    }

    await verify(tickAndReadMail);
  } finally {
    await pool.query("delete from activity where period_id=any($1::uuid[])", [periodIds]);
    await pool.query("delete from reminders where task_id in (select id from tasks where period_id=any($1::uuid[]))", [periodIds]);
    await pool.query("delete from tasks where period_id=any($1::uuid[])", [periodIds]);
    await pool.query("delete from periods where id=any($1::uuid[])", [periodIds]);
    await pool.query("delete from members where workspace_id=any($1::uuid[])", [workspaceIds]);
    await pool.query("delete from workspaces where id=any($1::uuid[])", [workspaceIds]);
  }
}

const reminderRecipient = message => message.Destination.ToAddresses[0];

async function verifyReminderAllocation() {
  // Keep backlog task IDs ahead of the second workspace's IDs in global order.
  const fixtures = [
    { id: randomUUID(), email: recipient.preparer, title: "Backlog fixture", count: 32, idOffset: 0 },
    { id: randomUUID(), email: recipient.reviewer, title: "Second workspace fixture", count: 16, idOffset: 100 },
  ];
  await withReminderFixtures(fixtures, async tick => {
    const first = await tick(30);
    for (const fixture of fixtures) {
      assert.equal(first.filter(message => reminderRecipient(message) === fixture.email).length, 15,
        "Each workspace advances within the shared reminder batch");
    }

    const second = await tick(18);
    assert.notEqual(reminderRecipient(first[0]), reminderRecipient(second[0]), "The next callback rotates which workspace goes first");
    const acceptedSubjects = new Set([...first, ...second].map(message => message.Content.Simple.Subject.Data));
    assert.equal(acceptedSubjects.size, 48, "Later callbacks do not resend accepted reminders");
    await tick(0);
  });
}

async function verifyReminderRotationPastBatch() {
  const fixtures = rotationRecipients.map((email, index) => ({
    id: randomUUID(), email, title: `Rotation workspace ${index + 1}`, count: 2, idOffset: 0,
  }));
  await withReminderFixtures(fixtures, async tick => {
    const first = await tick(30);
    const served = new Set(first.map(reminderRecipient));
    assert.equal(served.size, 30, "The capped batch gives each reached workspace one turn");
    const skipped = rotationRecipients.filter(email => !served.has(email));
    assert.equal(skipped.length, 1, "The capped batch leaves exactly one workspace waiting");

    // Each served workspace still has a second reminder pending.
    const second = await tick(30);
    assert.equal(reminderRecipient(second[0]), skipped[0],
      "The next callback starts with the workspace skipped by the capped batch");
  });
}

async function waitDatabase(url) {
  pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 800 });
  for (let attempts = 0; attempts < 60; attempts++) {
    try { await pool.query("select 1"); return; }
    catch (error) {
      if (attempts === 59) throw error;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
}

try {
  let database = process.env.NEANDER_TEMPLATE_TEST_DATABASE_URL;
  if (!database) {
    docker("run", "--detach", "--name", name, "-e", "POSTGRES_PASSWORD=close-local", "-p", "127.0.0.1::5432", "postgres:16-alpine");
    postgres = name;
    const port = docker("port", name, "5432/tcp").split(":").at(-1);
    database = "postgresql://postgres:close-local@127.0.0.1:" + port + "/postgres";
  }
  await waitDatabase(database);
  temporary = await mkdtemp(join(tmpdir(), "close-book-product-"));
  const startingKeyFile = join(temporary, "starting-key");
  await providers.writeStartingKey(startingKeyFile);
  const env = { ...process.env, ...providers.environment, DATABASE_URL: database, HOSTNAME: "127.0.0.1",
    NEANDER_STARTING_KEY_FILE: startingKeyFile,
    PORT: String(appPort), CLOSE_BOOK_RUNTIME_SECRET: randomBytes(32).toString("base64url"),
    CLOSE_BOOK_TEST_RECIPIENTS: testRecipients.join(",") };
  execFileSync(process.execPath, [".neander/migrate.mjs"], { env, stdio: "inherit" });
  if (evidenceDir) await mkdir(evidenceDir, { recursive: true });
  await verifyPreviewAccountLinks(env, temporary);
  child = await runApp(env);
  browser = await chromium.launch({ headless: true });
  const contextOptions = evidenceDir && process.env.CLOSE_BOOK_RECORD_VIDEO === "1"
    ? { recordVideo: { dir: evidenceDir + "/video", size: { width: 1280, height: 800 } } } : {};
  const controller = await visit(await browser.newContext({ ...contextOptions, viewport: { width: 1440, height: 900 } }));
  await controller.goto(origin);
  await heading(controller, "Welcome back").waitFor();
  await inspect(controller, "01-sign-in-desktop");
  await signup(controller, recipient.controller);
  await heading(controller, "Create your close workspace").waitFor();
  await controller.getByLabel("Your name", { exact: true }).fill("Maya Chen");
  await controller.getByLabel("Workspace name", { exact: true }).fill("Aster & Finch");
  await activate(controller, "Create workspace");
  await heading(controller, "Start your first close").waitFor();
  await controller.reload();
  await heading(controller, "Start your first close").waitFor();
  await inspect(controller, "02-persisted-workspace-desktop");
  if (controller.viewportSize().width > 640) {
    await verifySidebar(controller);
  }
  await activate(controller, "Team");
  await heading(controller, "Team").waitFor();

  async function invite(role, email, actorName, width) {
    await activate(controller, "Invite teammate");
    await controller.getByLabel("Email", { exact: true }).fill(email);
    if (role !== "Preparer") await pick(controller, "Role", role);
    await activate(controller, "Send invitation");
    await controller.getByRole("dialog").waitFor({ state: "hidden" });
    await controller.getByText("Invitation submitted to the email service.").waitFor();
    const message = await mail(email, /^Join/);
    const invitePage = await visit(await browser.newContext({ ...contextOptions, acceptDownloads: true }), width);
    await signup(invitePage, email, message.url);
    await heading(invitePage, "Join your close team").waitFor();
    await invitePage.getByLabel("Your name", { exact: true }).fill(actorName);
    await activate(invitePage, "Join workspace");
    await heading(invitePage, "No close periods yet").waitFor();
    return invitePage;
  }

  const preparer = await invite("Preparer", recipient.preparer, "Eli Santos", 375);
  const reviewer = await invite("Reviewer", recipient.reviewer, "Nora Reed");
  const other = await invite("Preparer", recipient.other, "Eli Santos");
  const outside = providers.createUser({ email: recipient.outsider, password });
  const outsiderToken = await providers.tokenFor(outside.email, password);
  const controllerToken = await providers.tokenFor(recipient.controller, password);
  const preparerToken = await providers.tokenFor(recipient.preparer, password);
  const reviewerToken = await providers.tokenFor(recipient.reviewer, password);
  const otherToken = await providers.tokenFor(recipient.other, password);
  const otherDashboard = await (await checkAPI("dashboard", otherToken, 200)).json();
  assert.deepEqual(otherDashboard.people, [], "Only controllers receive assignment choices");
  await fetch(origin + "/api/session", { method: "POST", headers: { authorization: "Bearer " + outsiderToken,
    "content-type": "application/json" }, body: JSON.stringify({ action: "create", name: "Other controller", workspace: "Juniper Ledger" }) })
    .then(result => assert.equal(result.status, 201));

  await controller.getByRole("tab", { name: "Pending invitations" }).click();
  await expect(controller.getByRole("tabpanel")).toBeVisible();
  await controller.getByRole("tab", { name: "Members" }).click();
  await inspect(controller, "team-members");
  await activate(controller, "Due-date reminders");
  await activate(controller, "Enable reminders");
  await controller.getByText("Reminders enabled.").waitFor();
  await controller.keyboard.press("Escape");
  assert.equal(providers.schedule.ScheduleExpression, "rate(5 minutes)");
  await checkAPI("jobs/tick", null, 401, {});
  await activate(controller, "Close periods");
  await activate(controller, "Start period");
  await controller.getByLabel("Close month").fill("2026-11");
  const searchTasks = controller.getByRole("searchbox", { name: "Search tasks" });
  await searchTasks.fill("cash");
  await activate(controller, "Clear matches");
  await searchTasks.clear();
  await expect(controller.getByRole("checkbox", { checked: true })).toHaveCount(6);
  await activate(controller, "Clear selection");
  await controller.getByRole("checkbox", { name: "Confirm operating cash balances" }).check();
  await inspect(controller, "03-start-period-dialog");
  await controller.getByRole("dialog").getByRole("button", { name: "Start period", exact: true }).click();
  await heading(controller, "November 2026").waitFor();
  const uuid = new URL(controller.url()).searchParams.get("period");
  assert.ok(uuid);
  await activate(controller, "Close period");
  assert.ok(await controller.getByRole("dialog").getByRole("button", { name: "Close period", exact: true }).isDisabled());
  await controller.keyboard.press("Escape");
  await controller.getByRole("dialog").waitFor({ state: "hidden" });
  await expect(button(controller, "Close period")).toBeFocused();

  const title = "Confirm operating cash balances";
  await openTask(controller, title);
  const task = new URL(controller.url()).searchParams.get("task");
  assert.ok(task);
  await activate(controller, "Assign task");
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  await controller.getByLabel("Due date (UTC)").click();
  const calendar = controller.getByRole("dialog", { name: "Choose due date" });
  await calendar.locator("select.rdp-years_dropdown").selectOption(tomorrow.slice(0, 4));
  await calendar.locator("select.rdp-months_dropdown").selectOption(String(Number(tomorrow.slice(5, 7)) - 1));
  await calendar.locator(`[data-day="${tomorrow}"] button`).click();
  await expect(controller.locator('input[name="due"]')).toHaveValue(tomorrow);
  await pick(controller, "Preparer", `Eli Santos (${recipient.preparer})`, [`Eli Santos (${recipient.other})`]);
  await pick(controller, "Reviewer", `Nora Reed (${recipient.reviewer})`);
  await activate(controller, "Save assignment");
  await controller.getByRole("dialog").waitFor({ state: "hidden" });
  await controller.getByText("Eli Santos", { exact: true }).waitFor();
  const { rows: [intendedPreparer] } = await pool.query("select uid from members where email=$1", [recipient.preparer]);
  const assigned = await (await checkAPI("tasks/" + task, controllerToken, 200)).json();
  assert.equal(assigned.owner_id, intendedPreparer.uid, "Assignment saved the selected preparer's UID");
  const beforeReminders = providers.messages.length;
  let tick = await providers.tick();
  assert.equal(tick.status, 200);
  assert.deepEqual(await tick.json(), { accepted: 1, uncertain: 0 });
  tick = await providers.tick();
  assert.deepEqual(await tick.json(), { accepted: 0, uncertain: 0 });
  const link = await mail(recipient.preparer, /^Neander Month-End Close reminder:/, beforeReminders);
  assert.equal(new URL(link.url).searchParams.get("task"), task);

  await preparer.goto(link.url);
  await heading(preparer, title).waitFor();
  await inspect(preparer, "04-preparer-mobile");
  await button(preparer, "Report blocker").press("Enter");
  await preparer.getByLabel("Blocker", { exact: true }).fill("Waiting on the final cash statement.");
  await activate(preparer, "Save blocker");
  await preparer.getByText("Waiting on the final cash statement.", { exact: true }).first().waitFor();
  assert.ok(await button(preparer, "Submit for review").isDisabled());
  await activate(preparer, "Clear blocker");
  const taskPath = "tasks/" + task;
  const delayed = providers.pauseNextUpload();
  const uploadFixture = timeout => fetch(origin + "/api/close/" + taskPath + "/evidence", {
    method: "POST", headers: { authorization: "Bearer " + preparerToken, "x-file-name": "Interrupted.csv" },
    body: storageBytes, signal: AbortSignal.timeout(timeout),
  });
  const uploadStarts = providers.uploadStarts.length;
  const failedUpload = uploadFixture(30_000);
  let pendingObject;
  try {
    const pending = await Promise.race([delayed.started, failedUpload]);
    assert.equal(typeof pending.interrupt, "function", "The storage fixture received a pending upload");
    pendingObject = pending.name;
    const pendingId = pendingObject.split("/").at(-1);
    const reservation = () => pool.query("select upload_session from evidence where id=$1", [pendingId]);
    const outstanding = await reservation();
    assert.equal(outstanding.rowCount, 1, "The outstanding provider write still reserves quota");
    await expectUploadBusy(uploadFixture(4_000), "Same-period admission during finalization");
    assert.equal(providers.uploadStarts.length, uploadStarts + 1, "A busy period starts no second provider session");
    pending.interrupt();
    assert.equal((await failedUpload).status, 503);
    assert.ok(pending.isCanceled(), `Storage received the cancellation for ${new URL(outstanding.rows[0].upload_session).pathname}`);
    assert.equal((await reservation()).rowCount, 0, "Cancellation reclaims the reservation before a late write can resume");
  } finally {
    delayed.resume();
  }
  await delayed.finished;
  assert.equal(providers.objects.has(pendingObject), false);
  await verifyWorkspaceEvidenceLimit(task, preparerToken, otherToken, outside, outsiderToken);

  await uploadEvidence(preparer, "Cash support.csv", storageBytes, activate);

  const persisted = await (await checkAPI(taskPath, preparerToken, 200)).json();
  assert.equal(persisted.files.length, 1);
  const evidencePath = taskPath + "/evidence/" + persisted.files[0].id;
  await checkAPI(taskPath, outsiderToken, 404);
  await checkAPI(taskPath, otherToken, 404);
  await checkAPI(taskPath, controllerToken, 403, { action: "approve" });
  await checkAPI(evidencePath, outsiderToken, 404);
  await checkAPI(evidencePath, otherToken, 404);
  await checkAPI(evidencePath, null, 401);
  const bytes = await checkAPI(evidencePath, reviewerToken, 200);
  assert.match(bytes.headers.get("content-disposition"), /^attachment/);
  assert.deepEqual(Buffer.from(await bytes.arrayBuffer()), storageBytes);

  await activate(preparer, "Submit for review");
  await preparer.getByText("In review", { exact: true }).waitFor();
  tick = await providers.tick();
  assert.deepEqual(await tick.json(), { accepted: 1, uncertain: 0 });
  const reviewLink = await mail(recipient.reviewer, /^Neander Month-End Close reminder:/, beforeReminders);
  await reviewer.goto(reviewLink.url);
  await heading(reviewer, title).waitFor();
  await verifyEvidenceAccountSwitch(browser, reviewLink.url, evidencePath, title);
  await activate(reviewer, "Request changes");
  await reviewer.getByLabel("Review note").fill("Include the month-end total.");
  await inspect(reviewer, "05-review-dialog");
  await activate(reviewer, "Return to preparer");
  await reviewer.getByText("Changes requested", { exact: true }).first().waitFor();
  await preparer.reload();
  await preparer.getByText("Reviewer feedback", { exact: true }).waitFor();
  await uploadEvidence(preparer, "Cash support revised.csv", storageBytes, activate);
  await activate(preparer, "Submit for review");
  await preparer.getByText("In review", { exact: true }).waitFor();
  await reviewer.reload();
  await button(reviewer, "Sign off").press("Enter");
  await activate(reviewer, "Confirm sign-off");
  await expect(reviewer.locator("p").filter({ hasText: "Signed off by Nora Reed" })).toBeVisible();
  await inspect(reviewer, "06-signed-off");

  await controller.goto(origin + "/?period=" + uuid);
  await activate(controller, "Close period");
  await controller.getByRole("dialog").getByRole("button", { name: "Close period", exact: true }).click();
  await controller.getByText("Period closed.", { exact: true }).waitFor();
  await controller.getByRole("tab", { name: "Activity", exact: true }).click();
  await heading(controller, "Period activity").waitFor();
  await inspect(controller, "07-closed-period-activity");
  assert.equal((await providers.tick()).status, 200);
  assert.equal(providers.messages.length, beforeReminders + 2);
  await checkAPI(taskPath, preparerToken, 409, { action: "blocker", note: "After close" });
  const history = await (await checkAPI(taskPath, controllerToken, 200)).json();
  assert.ok(history.signed_at && history.events.every(item => !Number.isNaN(Date.parse(item.happened_at))));
  assert.equal(history.events.find(item => item.action === "Changes requested").actor_name, "Nora Reed");

  await activate(controller, "Start period");
  await controller.getByLabel("Close month").fill("2026-12");
  await pick(controller, "Checklist source", "November 2026");
  await controller.getByRole("dialog").getByRole("button", { name: "Start period", exact: true }).click();
  await heading(controller, "December 2026").waitFor();
  const second = new URL(controller.url()).searchParams.get("period");
  const secondTasks = await (await checkAPI("periods/" + second, controllerToken, 200)).json();
  assert.equal(secondTasks.tasks.length, 1);
  const copied = await (await checkAPI("tasks/" + secondTasks.tasks[0].id, controllerToken, 200)).json();
  assert.equal(copied.status, "open");
  assert.equal(copied.owner_id, history.owner_id);
  assert.equal(copied.reviewer_id, history.reviewer_id);
  assert.equal(copied.blocker, null);
  assert.equal(copied.signed_at, null);
  assert.deepEqual(copied.files, []);
  assert.deepEqual(copied.events, []);
  assert.notEqual(copied.id, task);
  await inspect(controller, "08-roll-forward");

  await stopApp(child);
  child = await runApp(env);
  await controller.reload();
  await heading(controller, "December 2026").waitFor();
  const download = await checkAPI(evidencePath, reviewerToken, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), storageBytes);
  await other.close();

  await controller.getByRole("button", { name: /Account menu for/ }).click();
  await controller.getByRole("menuitem", { name: "Sign out" }).click();
  await activate(controller, "Forgot password?");
  await controller.getByLabel("Email", { exact: true }).fill(recipient.controller);
  await activate(controller, "Send reset link");
  await controller.getByRole("status").getByText(/password reset email/).waitFor();
  const reset = await mail(recipient.controller, /^Reset/);
  const resetPage = await visit(controller.context());
  await resetPage.goto(reset.url);
  await heading(resetPage, "Choose a new password").waitFor();
  const replacement = randomBytes(24).toString("base64url") + "Aa1!";
  await resetPage.getByLabel("New password").fill(replacement);
  await activate(resetPage, "Update password");
  await resetPage.getByText(/Password updated/).waitFor();
  const newToken = await providers.tokenFor(recipient.controller, replacement);
  await checkAPI("periods/" + second, newToken, 200);
  assert.deepEqual(new Set(providers.accountRequests.map(item => item.purpose)), new Set(["verify", "reset"]));
  const exclusive = "Close Q4 <Cash & Accrual> Écoute 東京";
  const added = await (await checkAPI("periods/" + second + "/tasks", newToken, 201, {
    title: exclusive, description: "A private work note.", due: tomorrow, area: "Cash",
    owner: history.owner_id, reviewer: history.reviewer_id,
  })).json();
  const messageStart = providers.messages.length;
  assert.equal((await providers.tick()).status, 200);
  const unicode = await mail(recipient.preparer, /Close Q4/, messageStart);
  assert.ok(unicode.text.includes(exclusive));
  assert.ok(unicode.html.includes("&lt;Cash &amp; Accrual&gt;"));
  assert.ok(!unicode.html.includes("A private work note."));
  assert.equal(new URL(unicode.url).searchParams.get("task"), added.id);

  const mailPage = await browser.newPage();
  await mailPage.route("**/*", route => route.request().resourceType() === "image" ? route.abort() : route.continue());
  const representative = [
    ["verification", await mail(recipient.controller, /^Verify/)],
    ["recovery", reset],
    ["invitation", await mail(recipient.preparer, /^Join/)],
    ["reminder", unicode],
  ];
  for (const [kind, message] of representative) {
    for (const width of [640, 375]) {
      await mailPage.setViewportSize({ width, height: 740 });
      await mailPage.setContent(message.html);
      const action = mailPage.getByRole("link");
      assert.equal(await action.getAttribute("href"), message.url);
      const box = await action.boundingBox();
      assert.ok(box && box.width >= 44 && box.height >= 44);
      await mailPage.keyboard.press("Tab");
      assert.ok(await action.evaluate(link => document.activeElement === link));
      assert.ok(await mailPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (evidenceDir) await mailPage.screenshot({ path: evidenceDir + "/mail-" + kind + "-" + width + ".png" });
    }
  }
  await mailPage.close();
  await verifyReminderAllocation();
  await verifyReminderRotationPastBatch();
  assert.deepEqual(pageErrors, []);
  console.log("Passed Close Book first use, invitation, evidence, reminders, review, close, carry-forward, restart, recovery, and selected accessibility states.");
  console.log("Screenshots:", screenshots.length);
} finally {
  try {
    await browser?.close();
    await stopApp(child);
    await pool?.end();
    await providers.close();
    if (postgres) docker("rm", "--force", postgres);
  } finally {
    if (temporary) await rm(temporary, { recursive: true, force: true });
  }
}

async function verifySidebar(page) {
  const url = page.url();
  const header = page.locator("main > header");
  const position = () => header.evaluate(el => [el.getBoundingClientRect().top, el.offsetHeight]);
  const checkBrand = async (expanded) => {
    const brand = page.locator(".close-brand");
    const mark = brand.locator(".linear-workspace-mark");
    await expect(mark).toHaveCSS("width", "28px");
    await expect(mark).toHaveCSS("height", "28px");
    await expect(mark).toHaveCSS("border-radius", "50%");
    await expect(mark.locator("svg")).toHaveCSS("width", "16px");
    const row = await brand.boundingBox();
    const first = await page.locator("#close-navigation button").first().boundingBox();
    assert.equal(row.height, 56);
    assert.equal(first.y - row.y - row.height, 12);
    if (expanded) {
      const icon = await mark.boundingBox();
      const name = await brand.locator(".truncate").boundingBox();
      assert.equal(name.x - icon.x - icon.width, 8);
    }
  };
  await checkBrand(true);
  const baseline = await position();
  assert.equal(baseline[1], 56);
  const checkHeader = async () => {
    await expect(header).toHaveCount(1);
    await expect(page.locator(".linear-shell-chrome")).toHaveCount(0);
    assert.deepEqual(await position(), baseline);
    assert.equal(page.url(), url);
  };
  const nav = page.getByRole("navigation", { name: "Workspace navigation" });
  const label = nav.getByText("Close periods", { exact: true });
  await expect(label).toBeVisible();
  await button(page, "Collapse sidebar").click();
  await page.mouse.move(400, 150);
  const toggle = button(page, "Expand sidebar");
  const logo = toggle.locator(".linear-workspace-mark");
  const expand = toggle.locator(":scope > svg");
  await expect(logo).toBeVisible();
  await expect(label).toBeHidden();
  await checkBrand(false);
  for (const name of ["Close periods", "Team"]) {
    const item = nav.getByRole("button", { name });
    await expect(item).toHaveAttribute("title", name);
    await expect(item.locator("svg")).toBeVisible();
  }
  await expect(nav.getByRole("button", { name: "Close periods" })).toHaveAttribute("aria-current", "page");
  await checkHeader();
  await toggle.hover();
  await expect(expand).toBeVisible();
  await expect(logo).toBeHidden();
  await checkHeader();
  await page.mouse.move(400, 150);
  await expect(logo).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(toggle).toBeFocused();
  await expect(expand).toBeVisible();
  await toggle.press("Enter");
  await expect(label).toBeVisible();
  await checkHeader();
}
