import { randomUUID } from "node:crypto";
import { Storage } from "@google-cloud/storage";
import type { PoolClient } from "pg";
import { z } from "zod";
import type { Member } from "./auth";
import { origin } from "./config";
import { checkPreparer, checkTaskPreparer, event, getTask, lockTask } from "./close";
import { db, one, transaction } from "./db";
import { Problem, readBytes } from "./http";

let storage: Storage | undefined;
const maxSize = 5 * 1024 * 1024;
const maxWorkspaceBytes = 1024 * 1024 * 1024;
const maxWorkspaceObjects = 1000;
const storageTimeout = 7000;
const objectKey = (workspace: string, task: string, evidence: string) => `evidence/${workspace}/${task}/${evidence}`;
const uploadBusy = () => new Problem(503, "Evidence uploads are busy. Try again shortly.");

function file(member: Member, taskId: string, id: string) {
  const name = process.env.NEANDER_STORAGE_BUCKET;
  if (!name) throw new Problem(503, "Private evidence storage is unavailable.");
  storage ??= new Storage({ timeout: storageTimeout, retryOptions: { autoRetry: false } });
  return storage.bucket(name).file(objectKey(member.workspace_id, taskId, id));
}

type PendingUpload = { id: string; task_id: string; upload_session: string };

async function discardUpload(client: PoolClient, member: Member, pending: PendingUpload) {
  // Cancel before releasing quota. A delayed write cannot finish after cancellation.
  const uri = new URL(pending.upload_session);
  const emulator = process.env.STORAGE_EMULATOR_HOST;
  const app = emulator ? new URL(origin()) : undefined;
  const fixture = emulator && app?.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(app.hostname);
  const provider = new URL(fixture ? emulator : "https://storage.googleapis.com");
  const uploadPath = provider.pathname.replace(/\/$/, "") + "/upload/storage/v1/";
  if (uri.origin !== provider.origin || !uri.pathname.startsWith(uploadPath)) {
    throw new Error("Unexpected evidence storage endpoint.");
  }
  const canceled = await fetch(uri, { method: "DELETE", redirect: "error", signal: AbortSignal.timeout(storageTimeout) });
  const object = file(member, pending.task_id, pending.id);
  if (![404, 410, 499].includes(canceled.status)) {
    // A completed session can no longer write. Keep tracking other uncertain outcomes.
    const [exists] = await object.exists();
    if (!exists) return;
  }
  await object.delete({ ignoreNotFound: true });
  await client.query("delete from evidence where id=$1 and name=''", [pending.id]);
}

async function reconcileUpload(member: Member, id?: string) {
  await transaction(async client => {
    const pending = await one<PendingUpload>(client, `select e.id,e.task_id,e.upload_session
      from evidence e join tasks t on t.id=e.task_id where t.workspace_id=$1
      and e.name='' and e.upload_session is not null
      and (e.id=$2 or ($2::uuid is null and e.uploaded_at < now() - interval '1 minute'))
      order by e.uploaded_at,e.id limit 1 for update of e skip locked`, [member.workspace_id, id ?? null]);
    if (pending) await discardUpload(client, member, pending);
  });
}

export async function uploadEvidence(member: Member, taskId: string, request: Request) {
  let proposed: string;
  try { proposed = decodeURIComponent(request.headers.get("x-file-name") ?? ""); }
  catch { throw new Problem(400, "Choose a file with a valid name."); }
  const name = z.string().trim().min(1).max(160).regex(/^[^\p{C}/\\]+\.(pdf|csv|txt|png|jpe?g)$/iu,
    "Choose a PDF, CSV, text, PNG or JPEG file with a valid name.").parse(proposed);
  await checkTaskPreparer(member, taskId);
  const id = randomUUID();
  const bytes = await readBytes(request, maxSize);
  if (!bytes.length) throw new Problem(400, "The file is empty.");
  await reconcileUpload(member).catch(() => undefined);
  const object = file(member, taskId, id);
  let sessionCreated = false;
  try {
    const uri = await transaction(async client => {
      const task = await lockTask(client, member, taskId, "nowait");
      checkPreparer(member, task);
      const { acquired } = await one<{ acquired: boolean }>(client,
        "select pg_try_advisory_xact_lock(hashtextextended($1, 71702)) as acquired", [member.workspace_id]);
      if (!acquired) throw uploadBusy();
      const usage = await one<{ task_count: number; full: boolean }>(client, `select
        (count(*) filter (where e.task_id=$2))::int as task_count,
        count(*) >= $3 or coalesce(sum(e.size),0)+$4::bigint > $5 as full
        from evidence e join tasks t on t.id=e.task_id where t.workspace_id=$1`,
        [member.workspace_id, taskId, maxWorkspaceObjects, bytes.length, maxWorkspaceBytes]);
      if (usage.task_count >= 10) throw new Problem(409, "This task already has 10 files.");
      if (usage.full) throw new Problem(409, "This workspace has reached its evidence storage limit.");

      const [uploadSession] = await object.createResumableUpload({
        metadata: { contentType: "application/octet-stream", cacheControl: "private, no-store" },
        preconditionOpts: { ifGenerationMatch: 0 },
      });
      sessionCreated = true;
      // Persist the session before sending bytes so an interrupted write can be canceled.
      await client.query("insert into evidence(id,task_id,name,size,uploaded_by,upload_session) values ($1,$2,'',$3,$4,$5)",
        [id, taskId, bytes.length, member.uid, uploadSession]);
      return uploadSession;
    });
    await transaction(async client => {
      const task = await lockTask(client, member, taskId, "nowait");
      checkPreparer(member, task);
      const finalized = await client.query("update evidence set name=$2,upload_session=null where id=$1 and name=''", [id, name]);
      if (!finalized.rowCount) throw new Problem(409, "This upload expired. Choose the file again.");
      await object.save(bytes, { uri, resumable: true, timeout: storageTimeout });
      await event(client, task.period_id, taskId, member, "Evidence uploaded", name);
    });
  } catch (error) {
    if (sessionCreated) await reconcileUpload(member, id).catch(() => undefined);
    // PostgreSQL reports FOR UPDATE NOWAIT contention as lock_not_available.
    if (error instanceof Error && "code" in error && error.code === "55P03") throw uploadBusy();
    throw error;
  }
  return getTask(member, taskId);
}

export async function downloadEvidence(member: Member, taskId: string, id: string) {
  const evidence = await one<{ name: string; size: number }>(db(), `select e.name,e.size
    from evidence e join tasks t on t.id=e.task_id where t.workspace_id=$1 and t.id=$2 and e.id=$3 and e.name<>''
    and ($4='controller' or t.owner_id=$5 or t.reviewer_id=$5)`, [member.workspace_id, taskId, id, member.role, member.uid]);
  if (!evidence) throw new Problem(404, "This file is unavailable.");
  const [buffer] = await file(member, taskId, id).download();
  return new Response(new Uint8Array(buffer), { headers: {
    "Content-Type": "application/octet-stream", "Content-Length": String(buffer.length),
    "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(evidence.name).replace(/['()*]/g,
      character => "%" + character.charCodeAt(0).toString(16).toUpperCase()),
    "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
  } });
}
