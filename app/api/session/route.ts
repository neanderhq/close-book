import { z } from "zod";
import { accountMail, createWorkspace, reset } from "@/server/accounts";
import { actor, authConfig, findMember } from "@/server/auth";
import { body, handle, json } from "@/server/http";

export async function GET(request: Request) {
  return handle(async () => {
    if (!request.headers.has("authorization")) return json({ auth: authConfig() });
    const user = await actor(request, false);
    return json({ user, member: user.verified ? await findMember(user.uid) ?? null : null });
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const data = await body(request);
    const { action } = z.object({ action: z.enum(["verify", "reset", "create"]) }).parse(data);
    if (action === "reset") {
      await reset(data, request.headers);
      return json({ requested: true });
    }
    const user = await actor(request, action === "create");
    if (action === "create") return json({ member: await createWorkspace(user, data) }, 201);
    if (!user.verified) await accountMail("verify", user.email);
    return json({ requested: true });
  });
}
