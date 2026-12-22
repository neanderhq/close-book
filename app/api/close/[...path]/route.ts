import { actor, member } from "@/server/auth";
import { addTask, changeTask, closePeriod, dashboard, getPeriod, getTask, startPeriod, uuid } from "@/server/close";
import { downloadEvidence, uploadEvidence } from "@/server/evidence";
import { body, handle, json, Problem } from "@/server/http";
import { acceptInvite, invite, revokeInvite, team } from "@/server/invitations";
import { setReminders, tick } from "@/server/reminders";

type Route = { params: Promise<{ path: string[] }> };
const missing = () => { throw new Problem(404, "This Neander Month-End Close action is unavailable."); };

export async function GET(request: Request, context: Route) {
  return handle(async () => {
    const { path } = await context.params;
    const [section, id, action, file] = path;
    const person = await member(request);
    if (path.length === 1 && section === "dashboard") return json(await dashboard(person));
    if (path.length === 1 && section === "team") return json(await team(person));
    if (path.length === 2 && section === "periods") return json(await getPeriod(person, uuid.parse(id)));
    if (path.length === 2 && section === "tasks") return json(await getTask(person, uuid.parse(id)));
    if (path.length === 4 && section === "tasks" && action === "evidence") {
      return downloadEvidence(person, uuid.parse(id), uuid.parse(file));
    }
    return missing();
  });
}

export async function POST(request: Request, context: Route) {
  return handle(async () => {
    const { path } = await context.params;
    const [section, id, action] = path;
    if (path.length === 2 && section === "jobs" && id === "tick") return json(await tick(request));
    if (path.length === 2 && section === "invitations" && id === "accept") {
      return json({ member: await acceptInvite(await actor(request), await body(request)) });
    }
    const person = await member(request);
    if (path.length === 1 && section === "periods") return json(await startPeriod(person, await body(request)), 201);
    if (path.length === 1 && section === "invitations") return json(await invite(person, await body(request)), 201);
    if (path.length === 2 && section === "settings" && id === "reminders") return json(await setReminders(person, await body(request)));
    if (path.length === 3 && section === "invitations" && action === "revoke") return json(await revokeInvite(person, uuid.parse(id)));
    if (path.length === 3 && section === "periods" && action === "close") return json(await closePeriod(person, uuid.parse(id)));
    if (path.length === 3 && section === "periods" && action === "tasks") return json(await addTask(person, uuid.parse(id), await body(request)), 201);
    if (path.length === 3 && section === "tasks" && action === "evidence") return json(await uploadEvidence(person, uuid.parse(id), request), 201);
    if (path.length === 2 && section === "tasks") return json(await changeTask(person, uuid.parse(id), await body(request)));
    return missing();
  });
}
