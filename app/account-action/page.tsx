"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { applyActionCode, confirmPasswordReset, verifyPasswordResetCode, type Auth } from "@firebase/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AccountCard, ErrorNotice, accountField, accountInput, primaryAction, secondaryAction } from "../ui/entry";
import { loadAuth, publicError } from "../ui/identity";

export default function AccountAction() {
  const [reset, setReset] = useState<{ auth: Auth; code: string }>();
  const [complete, setComplete] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const fragment = new URLSearchParams(location.hash.slice(1));
    const code = fragment.get("code");
    const mode = fragment.get("mode");
    if (!code || (mode !== "verify" && mode !== "reset")) {
      queueMicrotask(() => setError("This account link is missing or invalid."));
      return;
    }
    history.replaceState(null, "", location.pathname);
    void loadAuth().then(async auth => {
      if (!auth) throw new Error("Managed sign-in is unavailable.");
      if (mode === "verify") {
        await applyActionCode(auth, code);
        setComplete("Email verified. Return to your original Neander Month-End Close tab to continue.");
      } else {
        await verifyPasswordResetCode(auth, code);
        setReset({ auth, code });
      }
    }).catch(cause => setError(publicError(cause)));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reset) return;
    const password = String(new FormData(event.currentTarget).get("password"));
    setPending(true);
    setError("");
    try {
      await confirmPasswordReset(reset.auth, reset.code, password);
      setReset(undefined);
      setComplete("Password updated. You can sign in again.");
    } catch (cause) { setError(publicError(cause)); }
    finally { setPending(false); }
  }

  return <AccountCard title={reset ? "Choose a new password" : "Neander Month-End Close account link"}
    description={complete || (reset ? "Use a password with at least eight characters." : error ? "Request a new link from Neander Month-End Close if needed." : "Checking your link…")}>
    <div className="grid gap-5">
      {error && <ErrorNotice message={error} />}
      {reset && <form onSubmit={submit} className="grid gap-5">
        <div className={accountField}><Label htmlFor="password">New password</Label><Input id="password" className={accountInput} name="password" type="password" autoComplete="new-password" minLength={8} required /></div>
        <Button className={primaryAction} disabled={pending}>{pending ? "Saving…" : "Update password"}</Button>
      </form>}
      {(complete || error) && <Button asChild variant="secondary" className={secondaryAction}><Link href="/">Open Neander Month-End Close</Link></Button>}
    </div>
  </AccountCard>;
}
