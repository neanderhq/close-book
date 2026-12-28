import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { CRC32C } from "@google-cloud/storage";
import sample from "../../fixtures/close-book-sample.json" with { type: "json" };

const project = "demo-close-book";
const tenant = "close-book-fixture";
const bucket = "close-book-fixture";
const sender = "close-book@example.test";
const region = "ap-south-1";
const scheduleArn = `arn:aws:scheduler:${region}:000000000000:schedule/${tenant}/close-book-due-reminders`;
const accountPath = "/cloud/auth/account-link";

function encoded(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function send(response, status, data, headers = {}) {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(data));
}

async function bytes(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    assert.ok(length < 6 * 1024 * 1024, "Provider fixture request exceeded 6 MiB");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function checksums(data) {
  const crc = new CRC32C();
  crc.update(data);
  return { crc32c: crc.toString(), md5Hash: createHash("md5").update(data).digest("base64") };
}

function unpackUpload(request, payload) {
  const boundary = /boundary="?([^";]+)"?/i.exec(request.headers["content-type"] ?? "")?.[1];
  assert.ok(boundary, "Storage SDK uses a multipart upload");
  const marker = Buffer.from("--" + boundary);
  const metadataStart = payload.indexOf("\r\n\r\n", marker.length) + 4;
  const dataPart = payload.indexOf(marker, metadataStart);
  const dataStart = payload.indexOf("\r\n\r\n", dataPart) + 4;
  const dataEnd = payload.indexOf(marker, dataStart) - 2;
  assert.ok(metadataStart > 3 && dataPart > metadataStart && dataStart > dataPart && dataEnd >= dataStart);
  const metadata = JSON.parse(payload.subarray(metadataStart, dataPart - 2).toString());
  assert.equal(metadata.cacheControl, "private, no-store");
  return payload.subarray(dataStart, dataEnd);
}

export async function createCloseBookProviders({ origin, containerUrl = value => value, seedSample = true, recipients = [], appPass = false }) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/, "Provider fixtures require a disposable loopback app");
  const users = new Map();
  const codes = new Map();
  const refresh = new Map();
  const issued = new Map();
  const objects = new Map();
  const uploadStarts = [];
  const uploads = new Map();
  const messages = [];
  const accountRequests = [];
  const startingKey = randomBytes(32).toString("base64url");
  const accepted = new Set(recipients);
  const seededPassword = randomBytes(24).toString("base64url") + "-A1";
  let workloadIdentityRequests = 0;
  let schedule;
  let nextSend = "accepted";
  let pausedUpload;

  function createUser({ uid = randomUUID(), email, password = seededPassword, verified = true }) {
    assert.match(email, /@example\.test$/i, "Provider fixtures only accept reserved test addresses");
    const user = { uid, email, password, verified, validSince: 0 };
    assert.ok(!users.has(email), "Duplicate fixture email");
    users.set(email, user);
    accepted.add(email);
    return user;
  }

  if (seedSample) for (const { uid, email } of sample.people) createUser({ uid, email });

  function tokenForUser(user) {
    const now = Math.floor(Date.now() / 1000);
    const base = {
      aud: project, iss: "https://securetoken.google.com/" + project, sub: user.uid, user_id: user.uid,
      iat: now, auth_time: Math.max(now, user.validSince), exp: now + 3600,
      email: user.email, email_verified: user.verified,
      firebase: { tenant, sign_in_provider: "password", identities: { email: [user.email] } },
    };
    const token = `${encoded({ alg: "none", typ: "JWT" })}.${encoded(base)}.`;
    issued.set(token, user);
    return token;
  }

  function exchange(user) {
    const refreshToken = randomUUID();
    refresh.set(refreshToken, user);
    return { localId: user.uid, email: user.email, idToken: tokenForUser(user), refreshToken, expiresIn: "3600" };
  }

  const userInfo = user => ({
    localId: user.uid, tenantId: tenant, email: user.email, emailVerified: user.verified, validSince: String(user.validSince),
    providerUserInfo: [{ providerId: "password", email: user.email, rawId: user.email }],
  });

  async function identity(request, response, path) {
    const payload = (await bytes(request)).toString();
    if (path === "/securetoken.googleapis.com/v1/token") {
      const input = new URLSearchParams(payload);
      const user = refresh.get(input.get("refresh_token"));
      if (!user) return send(response, 400, { error: { message: "INVALID_REFRESH_TOKEN" } });
      return send(response, 200, { access_token: tokenForUser(user), refresh_token: input.get("refresh_token"),
        expires_in: "3600", user_id: user.uid, project_id: project });
    }
    const input = JSON.parse(payload || "{}");
    const operation = path.split("accounts:").at(-1);
    if (operation === "lookup" && Array.isArray(input.localId)) {
      assert.ok(path.includes("/projects/" + project + "/tenants/" + tenant + "/"));
      const matches = [...users.values()].filter(user => input.localId.includes(user.uid));
      return send(response, 200, { users: matches.map(userInfo) });
    }
    const fail = message => send(response, 400, { error: { code: 400, message } });
    if (input.tenantId !== undefined && input.tenantId !== tenant) return fail("INVALID_TENANT_ID");
    if (operation === "signUp") {
      if (!accepted.has(input.email)) return fail("INVALID_EMAIL");
      if (users.has(input.email)) return fail("EMAIL_EXISTS");
      return send(response, 200, exchange(createUser({ email: input.email, password: input.password, verified: false })));
    }
    if (operation === "signInWithPassword") {
      const user = users.get(input.email);
      if (!user || user.password !== input.password) return fail("INVALID_LOGIN_CREDENTIALS");
      return send(response, 200, { ...exchange(user), registered: true });
    }
    if (operation === "lookup") {
      const user = issued.get(input.idToken);
      if (!user) return fail("INVALID_ID_TOKEN");
      return send(response, 200, { users: [userInfo(user)] });
    }
    const code = codes.get(input.oobCode);
    if (!code || code.used) return fail("INVALID_OOB_CODE");
    if (operation === "update" && code.purpose === "verify") {
      code.user.verified = true;
      code.used = true;
      return send(response, 200, userInfo(code.user));
    }
    if (operation === "resetPassword" && code.purpose === "reset") {
      if (input.newPassword) {
        code.user.password = input.newPassword;
        code.used = true;
      }
      return send(response, 200, { email: code.user.email, requestType: "PASSWORD_RESET" });
    }
    return fail("INVALID_OOB_CODE");
  }

  const server = createServer(async (request, response) => {
    try {
      const path = new URL(request.url, "http://127.0.0.1");
      if (request.headers.origin === origin) {
        response.setHeader("access-control-allow-origin", origin);
        response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
        response.setHeader("access-control-allow-headers", request.headers["access-control-request-headers"] ?? "content-type");
      }
      if (request.method === "OPTIONS") { response.writeHead(204); return response.end(); }
      if (path.pathname.startsWith("/identitytoolkit.googleapis.com/") || path.pathname.startsWith("/securetoken.googleapis.com/")) {
        return await identity(request, response, path.pathname);
      }
      if (path.pathname.startsWith("/computeMetadata/")) {
        workloadIdentityRequests++;
        return send(response, 404, { error: { message: "Workload identity is unavailable" } });
      }
      if (path.pathname === accountPath && request.method === "POST") {
        const expectedAuthorization = appPass ? "Bearer " + startingKey : undefined;
        assert.ok(request.headers.authorization === expectedAuthorization,
          "Managed account-link request must use the fixture credential mode");
        const data = JSON.parse((await bytes(request)).toString());
        assert.deepEqual(Object.keys(data).sort(), ["email", "purpose"]);
        assert.ok(["verify", "reset"].includes(data.purpose));
        accountRequests.push(data);
        const user = users.get(data.email);
        if (!user || (data.purpose === "verify" && user.verified)) return send(response, 200, { status: "no_action" });
        const token = randomBytes(26).toString("base64url");
        codes.set(token, { user, purpose: data.purpose, used: false });
        return send(response, 200, { status: "issued", code: token });
      }
      if (path.pathname === "/v2/email/outbound-emails" && request.method === "POST") {
        const data = JSON.parse((await bytes(request)).toString());
        assert.equal(data.FromEmailAddress, sender);
        assert.equal(data.ConfigurationSetName, tenant);
        assert.equal(data.Destination.ToAddresses.length, 1);
        assert.ok(accepted.has(data.Destination.ToAddresses[0]), "Unapproved fixture recipient");
        const result = nextSend;
        nextSend = "accepted";
        if (result === "rejected") return send(response, 400, { message: "Controlled SES rejection" }, { "x-amzn-errortype": "MessageRejected" });
        messages.push(data);
        if (result === "uncertain") return request.socket.destroy();
        return send(response, 200, { MessageId: "fixture-" + messages.length });
      }
      if (path.pathname === "/schedules/close-book-due-reminders" || path.pathname === "/schedules") {
        if (request.method === "GET") {
          return schedule ? send(response, 200, schedule)
            : send(response, 404, { message: "No schedule" }, { "x-amzn-errortype": "ResourceNotFoundException" });
        }
        assert.ok(request.method === "POST" || request.method === "PUT");
        schedule = JSON.parse((await bytes(request)).toString());
        assert.equal(schedule.GroupName, tenant);
        return send(response, 200, { ScheduleArn: scheduleArn });
      }
      if (request.method === "POST" && path.pathname.includes("/upload/") && path.pathname.endsWith(`/b/${bucket}/o`)) {
        assert.equal(path.searchParams.get("ifGenerationMatch"), "0");
        const name = path.searchParams.get("name");
        assert.match(name, /^evidence\/(?:[a-f0-9-]{36}\/){2}[a-f0-9-]{36}$/);
        if (objects.has(name)) return send(response, 412, { error: { code: 412, message: "Already exists" } });
        if (path.searchParams.get("uploadType") === "resumable") {
          const metadata = JSON.parse((await bytes(request)).toString());
          assert.equal(metadata.cacheControl, "private, no-store");
          const session = randomUUID();
          uploads.set(session, name);
          uploadStarts.push(name);
          const pause = pausedUpload?.stage === "session" ? pausedUpload : undefined;
          if (pause) pausedUpload = undefined;
          try {
            if (pause) {
              pause.started.resolve({ name });
              await pause.resume.promise;
            }
            return send(response, 200, {}, { location: `http://${request.headers.host}${path.pathname}?upload_id=${session}` });
          } finally {
            pause?.finished.resolve();
          }
        }
        const data = unpackUpload(request, await bytes(request));
        objects.set(name, data);
        return send(response, 200, { bucket, name, size: String(data.length), generation: "1", ...checksums(data) });
      }
      if (path.pathname.includes("/upload/") && path.searchParams.has("upload_id")) {
        const session = path.searchParams.get("upload_id");
        const name = uploads.get(session);
        if (!name) return send(response, 404, { error: { code: 404, message: "No active fixture upload" } });
        if (request.method === "DELETE") {
          uploads.delete(session);
          return send(response, 499, {});
        }
        assert.equal(request.method, "PUT");
        const data = await bytes(request);
        if (!data.length) return send(response, 308, {});
        const pause = pausedUpload?.stage === "write" ? pausedUpload : undefined;
        if (pause) pausedUpload = undefined;
        try {
          if (pause) {
            pause.started.resolve({ name, interrupt: () => response.destroy(), isCanceled: () => !uploads.has(session) });
            await pause.resume.promise;
          }
          if (uploads.get(session) !== name) return send(response, 404, { error: { code: 404, message: "No active fixture upload" } });
          assert.equal(objects.has(name), false);
          objects.set(name, data);
          uploads.delete(session);
          return send(response, 200, { bucket, name, size: String(data.length), generation: "1", ...checksums(data) });
        } finally {
          pause?.finished.resolve();
        }
      }
      const stored = new RegExp(`/b/${bucket}/o/(.+)$`).exec(path.pathname);
      if (stored) {
        const name = decodeURIComponent(stored[1]);
        if (request.method === "DELETE") {
          objects.delete(name);
          response.writeHead(204);
          return response.end();
        }
        const data = objects.get(name);
        if (!data) return send(response, 404, { error: { code: 404, message: "No fixture object" } });
        const { crc32c, md5Hash } = checksums(data);
        response.writeHead(200, { "content-type": "application/octet-stream", "content-length": data.length,
          "x-goog-hash": `crc32c=${crc32c},md5=${md5Hash}` });
        return response.end(data);
      }
      return send(response, 404, { error: { message: "Unrecognized fixture operation" } });
    } catch (error) {
      process.stderr.write("Close Book fixture could not complete an operation (" + error.name + ").\n");
      return send(response, 500, { error: { message: "Fixture protocol assertion failed" } });
    }
  });

  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
  const host = "http://127.0.0.1:" + server.address().port;
  const binding = new URL(containerUrl(host));
  const environment = {
    CLOSE_BOOK_ORIGIN: origin, CLOSE_BOOK_LOCAL_AUTH_URL: host,
    NEANDER_AUTH_PROJECT_ID: project, NEANDER_AUTH_TENANT_ID: tenant,
    NEANDER_AUTH_DOMAIN: project + ".example.test", NEANDER_AUTH_API_KEY: "close-book-fixture",
    NEANDER_AUTH_PROVIDERS: "password", FIREBASE_AUTH_EMULATOR_HOST: binding.host,
    NEANDER_AUTH_ACCOUNT_LINK_URL: new URL(accountPath, binding).href,
    ...(appPass ? { NEANDER_AUTH_CREDENTIAL_MODE: "app-pass", NEANDER_PUBLISHED_RUNTIME_URL: binding.origin } : {}),
    AWS_ENDPOINT_URL: binding.href, AWS_REGION: region,
    AWS_ACCESS_KEY_ID: "fixture-key", AWS_SECRET_ACCESS_KEY: "fixture-secret",
    AWS_SES_CONFIGURATION_SET: tenant, NEANDER_EMAIL_FROM: sender, AWS_SCHEDULER_GROUP: tenant,
    AWS_SCHEDULER_EXECUTION_ROLE_ARN: "arn:aws:iam::000000000000:role/fixture",
    CLOSE_BOOK_TICK_ARN: `arn:aws:lambda:${region}:000000000000:function:fixture`,
    GOOGLE_CLOUD_PROJECT: project, NEANDER_STORAGE_BUCKET: bucket,
    STORAGE_EMULATOR_HOST: new URL("/storage/v1", binding).href,
  };
  return {
    environment, accountRequests, messages, objects, uploadStarts, seededPassword, createUser,
    writeStartingKey: (path, mode = 0o600) => writeFile(path, startingKey, { mode, flag: "wx" }),
    get workloadIdentityRequests() { return workloadIdentityRequests; },
    get schedule() { return schedule; },
    failNextSend: result => { nextSend = result; },
    pauseNextUpload(stage = "write") {
      assert.equal(pausedUpload, undefined);
      const started = Promise.withResolvers();
      const resume = Promise.withResolvers();
      const finished = Promise.withResolvers();
      pausedUpload = { stage, started, resume, finished };
      return { started: started.promise, resume: resume.resolve, finished: finished.promise };
    },
    async tokenFor(email, password = seededPassword) {
      const login = await fetch(host + "/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=close-book-fixture", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password, tenantId: tenant, returnSecureToken: true }),
      });
      assert.equal(login.status, 200, "Fixture user could not sign in");
      return (await login.json()).idToken;
    },
    async tick() {
      assert.ok(schedule?.Target?.Input, "No fixture schedule was registered");
      const { token } = JSON.parse(schedule.Target.Input);
      return fetch(origin + "/api/close/jobs/tick", { method: "POST", headers: { authorization: "Bearer " + token } });
    },
    async close() {
      await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    },
  };
}
