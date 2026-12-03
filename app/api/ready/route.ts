import { db } from "@/server/db";
import { json } from "@/server/http";

export async function GET() {
  try {
    await db().query("select w.id,m.uid,r.rate_key from workspaces w left join members m on false left join mail_rate_limits r on false limit 0");
    return json({ status: "ready" });
  } catch {
    return json({ status: "unavailable" }, 503);
  }
}
