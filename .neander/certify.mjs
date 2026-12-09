import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';

const origin = new URL(process.env.NEANDER_CERTIFICATION_ORIGIN);
const inbox = { address: process.env.NEANDER_CERTIFICATION_INBOX, token: process.env.NEANDER_CERTIFICATION_MAIL_TOKEN };
assert.equal(origin.protocol, 'https:');
assert.equal(origin.href, origin.origin + '/');
assert.ok(inbox.address && inbox.token, 'Require the disposable staging inbox');

async function app(path, { method = 'GET', body, status = 200, headers = {} } = {}) {
  const json = body !== undefined && typeof body !== 'string' && !(body instanceof FormData);
  const response = await fetch(new URL(path, origin), {
    method, redirect: 'error', signal: AbortSignal.timeout(25_000),
    headers: { Origin: origin.origin, ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: json ? JSON.stringify(body) : body,
  });
  assert.equal(response.status, status, `${method} ${path}`);
  return response;
}

async function mail(path, token, { method = 'GET', body, status = 200 } = {}) {
  const response = await fetch(new URL(path, 'https://api.mail.tm'), {
    method, redirect: 'error', signal: AbortSignal.timeout(15_000),
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(response.status, status, 'Read or manage the staging mailbox');
  return status === 204 ? null : response.json();
}

async function waitForMail(box, subject, matches, timeout = 180_000) {
  const inspected = new Set();
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const row of (await mail('/messages', box.token))['hydra:member']) {
      if (inspected.has(row.id) || !subject.test(row.subject)) continue;
      const message = await mail('/messages/' + encodeURIComponent(row.id), box.token);
      if (message.to.some(to => to.address === box.address) && matches(message.text ?? '')) return message;
      inspected.add(row.id);
    }
    await pause(3_000);
  }
  throw new Error('No matching message arrived from this deployment');
}

function findLink(text, path, predicate) {
  return (text.match(/https:\/\/[^\s<>]+/g) ?? []).map(raw => new URL(raw)).find(link =>
    link.origin === origin.origin && link.pathname === path && predicate(link));
}

function passed(reference) {
  return { status: 'passed', reference };
}

const ready = await app('/ready');
assert.equal(await ready.text(), '');
assert.equal(ready.headers.has('set-cookie'), false);
assert.deepEqual(await (await app('/api/ready')).json(), { status: 'ready' });

async function withSecondInbox(test) {
  const domains = await mail('/domains');
  const domain = domains['hydra:member'].find(row => row.isActive && !row.isPrivate)?.domain;
  assert.ok(domain, 'Require a staging mailbox domain');
  const credentials = { address: 'clone-probe-' + randomUUID() + '@' + domain, password: randomUUID() };
  const { id } = await mail('/accounts', null, { method: 'POST', body: credentials, status: 201 });
  assert.ok(id, 'Mailbox creation returns an ID');
  const { token } = await mail('/token', null, { method: 'POST', body: credentials });
  try {
    return await test({ address: credentials.address, token });
  } finally {
    await mail('/accounts/' + encodeURIComponent(id), token, { method: 'DELETE', status: 204 });
  }
}

async function identity(config, operation, body) {
  assert.ok(config?.apiKey && config.tenantId, 'Require this app’s managed identity configuration');
  const url = new URL('https://identitytoolkit.googleapis.com/v1/accounts:' + operation);
  url.searchParams.set('key', config.apiKey);
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, tenantId: config.tenantId }),
  });
  assert.equal(response.status, 200, 'Identity Platform ' + operation);
  return response.json();
}

function bearer(token) {
  assert.ok(token, 'Managed sign-in returned an identity token');
  return { Authorization: 'Bearer ' + token };
}

const config = (await (await app('/api/session')).json()).auth;
const post = (path, body, token, status = 200, headers = {}) => app(path, {
  method: 'POST', body, status, headers: { ...bearer(token), ...headers },
});

async function enroll(box) {
  const credentials = { email: box.address, password: 'Close-Book-cert-' + randomUUID(), returnSecureToken: true };
  const account = await identity(config, 'signUp', credentials);
  await post('/api/session', { action: 'verify' }, account.idToken);
  const path = '/account-action';
  const isVerification = url => new URLSearchParams(url.hash.slice(1)).get('mode') === 'verify';
  const message = await waitForMail(box, /^Verify your Close Book email$/, text => findLink(text, path, isVerification));
  const code = new URLSearchParams(findLink(message.text, path, isVerification).hash.slice(1)).get('code');
  assert.ok(code, 'Close Book sent an email verification code');
  await identity(config, 'update', { oobCode: code });
  const verified = await identity(config, 'signInWithPassword', credentials);
  return { token: verified.idToken, message: message.id };
}

await app('/api/close/dashboard', { status: 401 });
const receipt = await withSecondInbox(async preparerBox => {
  const controller = await enroll(inbox);
  const workspace = 'Fictional Close Book team ' + randomUUID();
  const { member: owner } = await (await post('/api/session',
    { action: 'create', name: 'Fictional controller', workspace }, controller.token, 201)).json();
  assert.equal(owner.role, 'controller');

  await post('/api/close/invitations', { email: preparerBox.address, role: 'preparer' }, controller.token, 201);
  const isInvite = url => new URLSearchParams(url.hash.slice(1)).has('invite');
  const invitation = await waitForMail(preparerBox, /in Close Book$/, text => findLink(text, '/', isInvite));
  const invite = new URLSearchParams(findLink(invitation.text, '/', isInvite).hash.slice(1)).get('invite');
  const preparer = await enroll(preparerBox);
  const { member } = await (await post('/api/close/invitations/accept',
    { token: invite, name: 'Fictional preparer' }, preparer.token)).json();
  assert.equal(member.role, 'preparer');
  assert.equal(member.workspace_id, owner.workspace_id);

  const month = new Date().toISOString().slice(0, 7);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const { id: period } = await (await post('/api/close/periods', { month, source: 'recurring' },
    controller.token, 201)).json();
  const title = 'Fictional review ' + randomUUID();
  const { id: task } = await (await post('/api/close/periods/' + period + '/tasks',
    { title, description: 'Disposable certification', area: 'Expenses', due: tomorrow, owner: member.uid, reviewer: null },
    controller.token, 201)).json();

  const bytes = 'Disposable Close Book evidence for ' + task;
  const taskPath = '/api/close/tasks/' + task;
  const attached = await (await post(taskPath + '/evidence', bytes, preparer.token, 201,
    { 'Content-Type': 'application/octet-stream', 'X-File-Name': 'fictional-evidence.txt' })).json();
  assert.equal(attached.title, title);
  assert.equal(attached.files.length, 1);
  const file = taskPath + '/evidence/' + attached.files[0].id;
  await app(file, { status: 401 });
  assert.equal(await (await app(file, { headers: bearer(controller.token) })).text(), bytes);

  await post('/api/close/settings/reminders', { enabled: true }, controller.token);
  try {
    const reminder = await waitForMail(preparerBox, /^Close Book reminder:/, text =>
      findLink(text, '/', url => url.searchParams.get('period') === period && url.searchParams.get('task') === task), 480_000);
    const saved = await (await app(taskPath, { headers: bearer(controller.token) })).json();
    assert.ok(saved.events.some(event => event.action === 'Due reminder sent'), 'The unattended reminder recorded delivery');
    return { auth: passed('verified-preparer:' + member.uid), database: passed('task:' + task),
      storage: passed('attachment:' + attached.files[0].id), email: passed('reminder:' + reminder.id),
      scheduling: passed('scheduled-reminder:' + reminder.id), functions: passed('callback-task:' + task) };
  } finally {
    await post('/api/close/settings/reminders', { enabled: false }, controller.token);
  }
});

await writeFile(process.argv[2], JSON.stringify(receipt));
