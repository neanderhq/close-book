"use client";

import { type User } from "@firebase/auth";
import { LinearButton, LinearPageHeader, LinearShell } from "@/src/neander-design-pack/linear/2.0.0/LinearFramework";
import type { Member } from "@/server/auth";

export function Workspace({ member, leave }: { member: Member; user: User; leave: () => Promise<void> }) {
  return <div className="linear-pack linear-light">
    <LinearShell workspaceHeader={{ label: member.workspace, mark: "C" }} scopes={[]} onNavigate={() => undefined}>
      <LinearPageHeader title="Close Book" action={<LinearButton onClick={() => void leave()}>Sign out</LinearButton>} />
      <div className="grid gap-2 p-6">
        <h1 className="text-2xl font-semibold tracking-tight">{member.workspace}</h1>
        <p className="text-sm">Workspace ready. Signed in as {member.name}.</p>
      </div>
    </LinearShell>
  </div>;
}
