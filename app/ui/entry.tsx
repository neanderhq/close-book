"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { BookOpenCheck, LoaderCircle } from "lucide-react";
import { createUserWithEmailAndPassword, onIdTokenChanged, signInWithEmailAndPassword, signOut, type Auth } from "@firebase/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { type Member } from "@/server/auth";
import { api, loadAuth, publicError } from "./identity";
import { authorizeSession, changeUser, type Session, type SessionState } from "./session-state";
import { Workspace } from "./workspace";

type Mode = "signin" | "signup" | "reset";
type Identity = { uid: string | null; generation: number };
type OwnedSession = { owner: Identity; state: SessionState };
const initialIdentity: Identity = { uid: null, generation: 0 };

export const primaryAction = "min-h-11 w-full";
export const secondaryAction = "min-h-11 w-full";
export const accountField = "grid gap-2";
export const accountInput = "h-11 bg-card dark:bg-input/30";

export function AccountCard({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  return <main className="close-account flex min-h-svh w-full items-center justify-center bg-muted px-5 py-10 dark:bg-background">
    <div className="flex w-[min(100%,440px)] flex-col gap-7">
      <div className="flex items-center justify-center gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-900 dark:bg-muted dark:text-foreground">
          <BookOpenCheck className="size-5" aria-hidden="true" />
        </span>
        <span className="text-[28px] leading-none font-semibold tracking-[-0.035em]">Neander Month-End Close</span>
      </div>
      <Card className="gap-0 rounded-2xl p-8 shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
        <CardHeader className="gap-2.5 px-0">
          <CardTitle><h1 className="text-2xl leading-8 font-semibold tracking-[-0.025em]">{title}</h1></CardTitle>
          <CardDescription className="text-sm leading-[1.6]">{description}</CardDescription>
        </CardHeader>
        {children && <CardContent className="mt-7 px-0">{children}</CardContent>}
      </Card>
      <p className="text-center text-xs text-neutral-600 dark:text-muted-foreground">Month-end checklists, evidence and sign-offs in one place.</p>
    </div>
  </main>;
}

export function ErrorNotice({ message }: { message: string }) {
  return <Alert variant="destructive" role="alert"><AlertDescription>{message}</AlertDescription></Alert>;
}

export function Entry() {
  const [auth, setAuth] = useState<Auth | null>(null);
  const [{ owner, state: { user, session } }, setSessionState] = useState<OwnedSession>({
    owner: initialIdentity,
    state: { user: null, session: null },
  });
  const identity = useRef(initialIdentity);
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
        const uid = current?.uid ?? null;
        if (uid !== identity.current.uid) {
          identity.current = { uid, generation: identity.current.generation + 1 };
          setError("");
          setNotice("");
          setPending(false);
          setLoading(Boolean(current));
        }
        const requestOwner = identity.current;
        setSessionState(({ state }) => ({ owner: requestOwner, state: changeUser(state, current) }));
        if (!current) { setLoading(false); return; }
        void api<Session>("/api/session", current).then(result => {
          if (active && request === version) setSessionState(entry => entry.owner === requestOwner
            ? { ...entry, state: authorizeSession(entry.state, result) } : entry);
        }).catch(cause => {
          if (active && request === version) setError(publicError(cause));
        }).finally(() => {
          if (active && request === version) setLoading(false);
        });
      });
    }).catch(cause => {
      if (active) { setError(publicError(cause)); setLoading(false); }
    });
    return () => {
      active = false;
      identity.current = { uid: null, generation: identity.current.generation + 1 };
      stop?.();
    };
  }, []);

  async function perform<T>(work: (isCurrent: () => boolean) => Promise<T>, actionOwner = owner) {
    const isCurrent = () => identity.current === actionOwner;
    if (!isCurrent()) return;
    setError("");
    setNotice("");
    setPending(true);
    try { return await work(isCurrent); } catch (cause) { if (isCurrent()) setError(publicError(cause)); }
    finally { if (isCurrent()) setPending(false); }
  }

  async function sign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth) return;
    const password = String(new FormData(event.currentTarget).get("password") ?? "");
    if (mode === "signup") {
      const credential = await perform(() => createUserWithEmailAndPassword(auth, email.trim(), password));
      if (!credential || auth.currentUser !== credential.user) return;
      const verificationOwner = identity.current;
      // Account creation can notify the token listener before returning the credential.
      if (verificationOwner !== owner &&
          (verificationOwner.generation !== owner.generation + 1 || verificationOwner.uid !== credential.user.uid)) return;
      await perform(async isCurrent => {
        await api("/api/session", credential.user, { action: "verify" });
        if (isCurrent()) setNotice("Verification email requested. Check your inbox.");
      }, verificationOwner);
      return;
    }
    await perform(async isCurrent => {
      if (mode === "reset") {
        await api("/api/session", null, { action: "reset", email: email.trim() });
        if (isCurrent()) setNotice("If this address has an account, a password reset email is on the way.");
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    });
  }

  function choose(next: Mode, actionOwner = owner) {
    if (identity.current !== actionOwner) return;
    setMode(next);
    setError("");
    setNotice("");
  }

  if (loading) return <main title="Opening Neander Month-End Close" role="status" className="grid min-h-svh place-items-center"><BookOpenCheck className="size-9 text-blue-700 motion-safe:animate-spin"/><span className="sr-only">Opening Neander Month-End Close</span></main>;
  if (!auth) return <AccountCard title="Neander Month-End Close" description="Manage your month-end checklist, evidence and sign-offs.">
    <ErrorNotice message={error || "Managed sign-in is unavailable for this environment."} />
  </AccountCard>;

  const messages = <>{error && <ErrorNotice message={error} />}{notice && <p role="status" className="text-sm">{notice}</p>}</>;
  const leave = async () => {
    if (identity.current !== owner || auth.currentUser?.uid !== owner.uid) return;
    await signOut(auth);
    const current = identity.current;
    if (!auth.currentUser && (current === owner || (current.uid === null && current.generation === owner.generation + 1))) {
      choose("signin", current);
    }
  };
  if (user && session?.user.uid === user.uid && session.member) {
    return <Workspace key={user.uid} member={session.member} user={user} leave={leave}
      ownsAccount={() => identity.current === owner && auth.currentUser?.uid === user.uid} />;
  }

  if (user && !session) return <AccountCard title="Workspace unavailable" description="Reload Neander Month-End Close or sign out and try again.">
    <div className="grid gap-5">{messages}<Button variant="secondary" className={secondaryAction} onClick={() => void leave()}>Sign out</Button></div>
  </AccountCard>;

  if (session && user && !session.user.verified) return <AccountCard title="Verify your email" description={`Open the verification link sent to ${user.email}. Then return here and continue.`}>
    <div className="grid gap-5">{messages}
      <Button className={primaryAction} disabled={pending} onClick={() => void perform(async isCurrent => {
        await user.reload();
        if (!isCurrent()) return;
        await user.getIdToken(true);
        if (!isCurrent()) return;
        const next = await api<Session>("/api/session", user);
        if (!isCurrent()) return;
        setSessionState(entry => entry.owner === owner ? { ...entry, state: authorizeSession(entry.state, next) } : entry);
        if (!next.user.verified) setNotice("Your address is still unverified. Open the link in your inbox.");
      })}>I verified my email</Button>
      <div className="mt-1 grid gap-2 border-t pt-6">
      <Button disabled={pending} variant="secondary" className={secondaryAction} onClick={() => void perform(async isCurrent => {
        await api("/api/session", user, { action: "verify" });
        if (isCurrent()) setNotice("Verification email requested. Check your inbox.");
      })}>Resend verification email</Button>
      <Button disabled={pending} variant="ghost" className={secondaryAction} onClick={() => void leave()}>Sign out</Button>
      </div>
    </div>
  </AccountCard>;

  if (session && user) return <AccountCard title={invite ? "Join your close team" : "Create your close workspace"}
    description={invite ? "Use the name your teammates will see in task assignments." : "Set up the workspace where your team will run month-end close."}>
    <form className="grid gap-5" onSubmit={event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      void perform(async isCurrent => {
        const name = values.get("name");
        const { member } = invite
          ? await api<{ member: Member }>("/api/close/invitations/accept", user, { token: invite, name })
          : await api<{ member: Member }>("/api/session", user, { action: "create", workspace: values.get("workspace"), name });
        if (!isCurrent()) return;
        if (invite) history.replaceState(null, "", location.pathname + location.search);
        setSessionState(entry => entry.owner === owner
          ? { ...entry, state: authorizeSession(entry.state, { ...session, member }) } : entry);
      });
    }}>
      {messages}
      <div className={accountField}><Label htmlFor="person-name">Your name</Label><Input id="person-name" className={accountInput} name="name" autoComplete="name" maxLength={80} required /></div>
      {!invite && <div className={accountField}><Label htmlFor="workspace-name">Workspace name</Label><Input id="workspace-name" className={accountInput} name="workspace" autoComplete="organization" maxLength={100} required /></div>}
      <Button className={primaryAction} disabled={pending}>{pending ? <><LoaderCircle className="motion-safe:animate-spin"/>Saving…</> : invite ? "Join workspace" : "Create workspace"}</Button>
      <div className="mt-1 border-t pt-6">
        <Button disabled={pending} type="button" variant="secondary" className={secondaryAction} onClick={() => void leave()}>Sign out</Button>
      </div>
    </form>
  </AccountCard>;

  const title = mode === "signup" ? "Create an account" : mode === "reset" ? "Reset your password" : "Welcome back";
  return <AccountCard title={title}
    description={invite ? "Use the email address where you received the invitation." :
      mode === "reset" ? "We’ll email a link to choose a new password." :
      mode === "signup" ? "Create an account to run your month-end close." : "Sign in to your close workspace."}>
    <form className="grid gap-5" onSubmit={sign}>
      {messages}
      <div className={accountField}><Label htmlFor="email">Email</Label><Input id="email" className={accountInput} type="email" value={email} autoComplete="email" required onChange={event => setEmail(event.target.value)} /></div>
      {mode !== "reset" && <div className={accountField}>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="password">Password</Label>
          {mode === "signin" && <button type="button" disabled={pending} onClick={() => choose("reset")}
            className="min-h-11 rounded-sm text-xs text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:underline disabled:opacity-50">Forgot password?</button>}
        </div>
        <Input id="password" className={accountInput} name="password" type="password"
          autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={mode === "signup" ? 8 : undefined} required /></div>}
      <Button className={primaryAction} disabled={pending}>{pending ? <><LoaderCircle className="motion-safe:animate-spin"/>Please wait…</> : mode === "reset" ? "Send reset link" : mode === "signin" ? "Sign in" : title}</Button>
      <div className="grid gap-2 border-t pt-6 mt-1">
        {mode === "signin"
          ? <Button type="button" variant="secondary" className={secondaryAction} disabled={pending} onClick={() => choose("signup")}>Create an account</Button>
          : <Button type="button" variant="secondary" className={secondaryAction} disabled={pending} onClick={() => choose("signin")}>Back to sign in</Button>}
      </div>
    </form>
  </AccountCard>;
}
