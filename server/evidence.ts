import { randomUUID } from "node:crypto";
import { Storage } from "@google-cloud/storage";
import { z } from "zod";
import type { Member } from "./auth";
import { checkPreparer, checkTaskPreparer, event, getTask, lockTask } from "./close";
import { db, one, transaction } from "./db";
import { Problem, readBytes } from "./http";

let storage: Storage | undefined;
const maxSize = 5 * 1024 * 1024;
const objectKey = (workspace: string, task: string, evidence: string) => `evidence/${workspace}/${task}/${evidence}`;

function file(member: Member, taskId: string, id: string) {
  const name = process.env.NEANDER_STORAGE_BUCKET;
  if (!name) throw new Problem(503, "Private evidence storage is unavailable.");
  storage ??= new Storage({ retryOptions: { autoRetry: false } });
  return storage.bucket(name).file(objectKey(member.workspace_id, taskId, id));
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
  const object = file(member, taskId, id);
  let saved = false;
  let committing = false;
  try {
    await transaction(async client => {
      const task = await lockTask(client, member, taskId);
      checkPreparer(member, task);
      const { count } = await one<{ count: number }>(client, "select count(*)::int as count from evidence where task_id=$1", [taskId]);
      if (count >= 10) throw new Problem(409, "This task already has 10 files.");
      await object.save(bytes, { resumable: false, contentType: "application/octet-stream", timeout: 7000,
        metadata: { cacheControl: "private, no-store" }, preconditionOpts: { ifGenerationMatch: 0 } });
      saved = true;
      await client.query("insert into evidence(id,task_id,name,size,uploaded_by) values ($1,$2,$3,$4,$5)",
        [id, taskId, name, bytes.length, member.uid]);
      await event(client, task.period_id, taskId, member, "Evidence uploaded", name);
      committing = true;
    });
  } catch (error) {
    // A failed commit acknowledgement may still mean the attachment exists.
    if (saved && !committing) await object.delete({ ignoreNotFound: true }).catch(() => undefined);
    throw error;
  }
  return getTask(member, taskId);
}

export async function downloadEvidence(member: Member, taskId: string, id: string) {
  const evidence = await one<{ name: string; size: number }>(db(), `select e.name,e.size
    from evidence e join tasks t on t.id=e.task_id where t.workspace_id=$1 and t.id=$2 and e.id=$3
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
