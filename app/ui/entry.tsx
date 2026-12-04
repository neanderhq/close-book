"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { BookOpenCheck } from "lucide-react";
import { createUserWithEmailAndPassword, onIdTokenChanged, signInWithEmailAndPassword, signOut, type Auth, type User } from "@firebase/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { type Actor, type Member } from "@/server/auth";
import { api, loadAuth, publicError } from "./identity";
import { Workspace } from "./workspace";

type Session = { user: Actor; member: Member | null };
type Mode = "signin" | "signup" | "reset";

export function AccountCard({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  return <main className="close-account mx-auto flex min-h-svh w-full max-w-lg flex-col justify-center gap-6 px-4 py-8 sm:px-8">
    <div className="flex items-center gap-2 font-semibold tracking-tight"><BookOpenCheck className="size-5" aria-hidden="true" /> Close Book</div>
    <Card>
      <CardHeader>
        <CardTitle><h1 className="text-xl font-semibold tracking-tight">{title}</h1></CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      {children && <CardContent>{children}</CardContent>}
    </Card>
  </main>;
}

export function ErrorNotice({ message }: { message: string }) {
  return <Alert variant="destructive" role="alert"><AlertDescription>{message}</AlertDescription></Alert>;
}

export function Entry() {
  const [auth, setAuth] = useState<Auth | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<Mode>("signin");
  const [pending, setPending] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [invite, setInvite] = useState("");

  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    let version = 0;
    void loadAuth().then(client => {
      if (!active) return;
      setInvite(new URLSearchParams(location.hash.slice(1)).get("invite") ?? "");
      setAuth(client);
      if (!client) { setLoading(false); return; }
      stop = onIdTokenChanged(client, current => {
        const request = ++version;
        setUser(current);
        if (!current) { setSession(null); setLoading(false); return; }
        void api<Session>("/api/session", current).then(result => {
          if (active && request === version) setSession(result);
        }).catch(cause => {
          if (active && request === version) setError(publicError(cause));
        }).finally(() => {
          if (active && request === version) setLoading(false);
        });
      });
    }).catch(cause => {
      if (active) { setError(publicError(cause)); setLoading(false); }
    });
    return () => { active = false; stop?.(); };
  }, []);

  async function perform(work: () => Promise<void>) {
    setError("");
    setNotice("");
    setPending(true);
    try { await work(); } catch (cause) { setError(publicError(cause)); }
    finally { setPending(false); }
  }

  async function sign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth) return;
    const password = String(new FormData(event.currentTarget).get("password") ?? "");
    await perform(async () => {
      if (mode === "reset") {
        await api("/api/session", null, { action: "reset", email: email.trim() });
        setNotice("If this address has an account, a password reset email is on the way.");
      } else if (mode === "signup") {
        const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await api("/api/session", credential.user, { action: "verify" });
        setNotice("Verification email requested. Check your inbox.");
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    });
  }

  function choose(next: Mode) {
    setMode(next);
    setError("");
    setNotice("");
  }

  if (loading) return <AccountCard title="Opening Close Book" description="Checking your session." />;
  if (!auth) return <AccountCard title="Close Book" description="Manage your month-end checklist, evidence and sign-offs.">
    <ErrorNotice message={error || "Managed sign-in is unavailable for this environment."} />
  </AccountCard>;

  const messages = <>{error && <ErrorNotice message={error} />}{notice && <p role="status" className="text-sm">{notice}</p>}</>;
  const leave = async () => { await signOut(auth); choose("signin"); };
  if (session?.member && user) return <Workspace member={session.member} user={user} leave={leave} />;

  if (user && !session) return <AccountCard title="Workspace unavailable" description="Reload Close Book or sign out and try again.">
    <div className="grid gap-4">{messages}<Button variant="outline" onClick={() => void leave()}>Sign out</Button></div>
  </AccountCard>;

  if (session && user && !session.user.verified) return <AccountCard title="Verify your email" description={`Open the verification link sent to ${user.email}. Then return here and continue.`}>
    <div className="grid gap-4">{messages}
      <Button disabled={pending} onClick={() => void perform(async () => {
        await user.reload();
        await user.getIdToken(true);
        const next = await api<Session>("/api/session", user);
        setSession(next);
        if (!next.user.verified) setNotice("Your address is still unverified. Open the link in your inbox.");
      })}>I verified my email</Button>
      <Button disabled={pending} variant="outline" onClick={() => void perform(async () => {
        await api("/api/session", user, { action: "verify" });
        setNotice("Verification email requested. Check your inbox.");
      })}>Resend verification email</Button>
      <Button disabled={pending} variant="ghost" onClick={() => void leave()}>Sign out</Button>
    </div>
  </AccountCard>;

  if (session && user) return <AccountCard title={invite ? "Join your close team" : "Create your close workspace"}
    description={invite ? "Use the name your teammates will see in task assignments." : "Set up the workspace where your team will run month-end close."}>
    <form className="grid gap-4" onSubmit={event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      void perform(async () => {
        const name = values.get("name");
        const { member } = invite
          ? await api<{ member: Member }>("/api/close/invitations/accept", user, { token: invite, name })
          : await api<{ member: Member }>("/api/session", user, { action: "create", workspace: values.get("workspace"), name });
        if (invite) history.replaceState(null, "", location.pathname + location.search);
        setSession({ ...session, member });
      });
    }}>
      {messages}
      <div className="grid gap-2"><Label htmlFor="person-name">Your name</Label><Input id="person-name" name="name" autoComplete="name" maxLength={80} required /></div>
      {!invite && <div className="grid gap-2"><Label htmlFor="workspace-name">Workspace name</Label><Input id="workspace-name" name="workspace" autoComplete="organization" maxLength={100} required /></div>}
      <Button disabled={pending}>{pending ? "Saving…" : invite ? "Join workspace" : "Create workspace"}</Button>
      <Button disabled={pending} type="button" variant="ghost" onClick={() => void leave()}>Sign out</Button>
    </form>
  </AccountCard>;

  const title = mode === "signup" ? "Create an account" : mode === "reset" ? "Reset your password" : "Sign in";
  return <AccountCard title={title}
    description={invite ? "Use the email address where you received the invitation." :
      mode === "reset" ? "We’ll email a link to choose a new password." : "Manage your month-end checklist, evidence and sign-offs."}>
    <form className="grid gap-4" onSubmit={sign}>
      {messages}
      <div className="grid gap-2"><Label htmlFor="email">Email</Label><Input id="email" type="email" value={email} autoComplete="email" required onChange={event => setEmail(event.target.value)} /></div>
      {mode !== "reset" && <div className="grid gap-2"><Label htmlFor="password">Password</Label><Input id="password" name="password" type="password"
        autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={mode === "signup" ? 8 : undefined} required /></div>}
      <Button disabled={pending}>{pending ? "Please wait…" : mode === "reset" ? "Send reset link" : title}</Button>
      <div className="flex flex-wrap gap-2">
        {mode === "signin" ? <>
          <Button type="button" variant="outline" disabled={pending} onClick={() => choose("signup")}>Create an account</Button>
          <Button type="button" variant="ghost" disabled={pending} onClick={() => choose("reset")}>Forgot password?</Button>
        </> : <Button type="button" variant="ghost" disabled={pending} onClick={() => choose("signin")}>Back to sign in</Button>}
      </div>
    </form>
  </AccountCard>;
}
