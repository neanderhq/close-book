import { db } from "./db";

export async function dependenciesReady() {
  try {
    await db().query(`select w.id,m.uid,r.rate_key,p.id,t.id,e.id,a.id,i.id,d.task_id,rr.singleton from workspaces w
      left join members m on false left join mail_rate_limits r on false left join periods p on false
      left join tasks t on false left join evidence e on false left join activity a on false
      left join invites i on false left join reminders d on false left join reminder_rotation rr on false limit 0`);
    return true;
  } catch {
    return false;
  }
}

// Next bundles instrumentation and route handlers separately.
const runtime = globalThis as typeof globalThis & { closeBookStartup?: { started: boolean; ready: boolean } };
const startup = runtime.closeBookStartup ??= { started: false, ready: false };

export function startReadiness() {
  if (startup.started || !process.env.DATABASE_URL) return;
  startup.started = true;
  void checkStartup();
}

async function checkStartup() {
  if (await dependenciesReady()) {
    startup.ready = true;
    return;
  }
  setTimeout(() => void checkStartup(), 1_000).unref();
}

export function startupReady() {
  return startup.ready;
}
