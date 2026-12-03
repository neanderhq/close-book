import { db } from "@/server/db";
import { json } from "@/server/http";

export async function GET() {
  try {
    await db().query(`select w.id,m.uid,r.rate_key,p.id,t.id,e.id,a.id,i.id,d.task_id from workspaces w
      left join members m on false left join mail_rate_limits r on false left join periods p on false
      left join tasks t on false left join evidence e on false left join activity a on false
      left join invites i on false left join reminders d on false limit 0`);
    return json({ status: "ready" });
  } catch {
    return json({ status: "unavailable" }, 503);
  }
}
