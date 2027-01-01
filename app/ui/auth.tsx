"use client";

import Link from "next/link";
import { accountFooter } from "../house/shell";
import { AuthFrame, PasswordField, SignInPage } from "../house/auth";
import { message } from "./client";
import { Button } from "./primitives/button";
import { Input } from "./primitives/input";
import { useState } from "react";
import { request, route, type Profile } from "./client";
import { Field, Form, Mark } from "./controls";
import { returnPath } from "../../lib/continuation";

export function Auth({ params, next }: { params: URLSearchParams; next: (profile: Profile) => void }) {
  const invite = params.get("invite") ?? "";
  const code = params.get("oobCode") ?? "";
  const initial = params.get("entry") || (invite ? "invite" : "signin");
  const [mode, setMode] = useState(initial);
  const [status, setStatus] = useState("");
  const reset = mode === "reset" || params.get("mode") === "resetPassword";
  const [busy, setBusy] = useState(false);
  if (!invite && !reset && mode === "signup") {
    return <AuthFrame title={code ? "Verify your email" : "Create an account"} footer={accountFooter}
      description={code ? "Confirm the address that received this link." : "Create a separate workspace. To join an existing team, use its invitation."}
      options={<Button asChild variant="outline"><Link href="/">Back to sign in</Link></Button>}>
      <form data-auth-form="" method="post" onSubmit={async event => {
        event.preventDefault();
        const email = new FormData(event.currentTarget).get("email");
        setBusy(true); setStatus("");
        try {
          if (code) next(await request<Profile>("sign-in", { data: { email, method: "link", code } }));
          else {
            await request("send-link", { data: { email, entry: "signup" } });
            setStatus("Check your inbox for a verification link. Already have an account? Sign in instead.");
          }
        } catch (error) { setStatus(message(error)); }
        finally { setBusy(false); }
      }}>
        <div data-auth-field=""><label htmlFor="signup-email">Email address</label>
          <input id="signup-email" name="email" type="email" autoComplete="email" maxLength={254} required /></div>
        {status && <p role="status">{status}</p>}
        <Button type="submit" disabled={busy}>{code ? "Verify email" : "Send verification email"}</Button>
        {code && <Link data-auth-link="" href="/?entry=signup">Request a new link</Link>}
      </form>
    </AuthFrame>;
  }
  if (!invite && !code && !reset && ["signin", "password"].includes(mode)) {
    return <SignInPage options={<Button asChild variant="outline"><Link href="/?entry=signup">Create an account</Link></Button>} busy={busy} error={status} recover={() => { setStatus(""); setMode("reset"); }}
      onSubmit={async event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setBusy(true);
        setStatus("");
        try {
          next(await request<Profile>("sign-in", { data: { email: form.get("email"), password: form.get("password"), method: "password", code: "" } }));
        } catch (error) { setStatus(message(error)); }
        finally { setBusy(false); }
      }} />;
  }
  const title = reset ? "Reset your password" : mode === "setup" ? "Set up Neander AB Testing" : mode === "invite" || invite ? "Join your workspace" : "Sign in to Neander AB Testing";
  return <main id="content" className="auth">
    <section className="auth-card" data-auth-brand>
      <div className="brand"><Mark /> Neander AB Testing</div>
      <h1>{title}</h1>
      <p className="muted">{reset ? "Use the verified email for your account."
        : mode === "setup" ? "Use the verified email you used to publish this application in Neander."
        : invite ? "Use the email that received your workspace invitation." : "Enter your work email to open your experiment workspace."}</p>
      <Form key={mode + code} label={code ? reset ? "Set new password" : "Continue with verification" : mode === "password" ? "Sign in" : "Email me a link"} onSave={async data => {
        if (code && reset) {
          await request("reset-password", { data: { ...data, code } });
          window.location.replace(returnPath(params, "password"));
        } else if (code || mode === "password") {
          next(await request<Profile>("sign-in", { data: { ...data, method: code ? "link" : "password", code } }));
        } else {
          await request("send-link", { data: { ...data, entry: mode, invite, continueUrl: new URL(returnPath(params), window.location.origin).href } });
          setStatus("If this email is eligible, a secure link will arrive shortly. Open it in this browser.");
        }
      }}>
        {!(code && reset) && <Field label="Work email"><Input name="email" type="email" autoComplete="email" required maxLength={254} /></Field>}
        {(mode === "password" || (code && reset)) && <Field label={reset ? "New password" : "Password"}><Input type="password" name="password" autoComplete={reset ? "new-password" : "current-password"} minLength={reset ? 12 : 1} maxLength={128} required /></Field>}
      </Form>
      {status && <p role="status" className="notice">{status}</p>}
      {!code && <nav className="auth-links" aria-label="Sign-in options">
        {([["password", "Back to sign in"]] as const)
          .filter(([key]) => mode !== key).map(([key, label]) => <Button variant="link" className="link-button" key={key} onClick={() => { setMode(key); setStatus(""); }}>{label}</Button>)}
      </nav>}
      {code && <a href={returnPath(params, initial)}>Request a new link</a>}
    </section>
  </main>;
}

export function Welcome({ profile, invite, refresh }: { profile: Profile; invite: string; refresh: () => Promise<void> }) {
  return <main id="content" className="auth">
    <section className="auth-card">
      <div className="brand"><Mark /> Neander AB Testing</div>
      <h1>{invite ? "Accept workspace invitation" : profile.claimed ? "Workspace access required" : "Create your first workspace"}</h1>
      <p className="muted">Signed in as {profile.email}</p>
      {invite ? <Form label="Accept invitation" onSave={async () => {
        const result = await request<{ workspace: string }>("redeem", { data: { invite } });
        window.location.replace(route({ workspace: result.workspace }));
      }} />
        : profile.claimed ? <p>Ask a workspace administrator for an invitation. Open that link with this email.</p>
          : <Form label="Create workspace" onSave={async data => { await request("claim", { data }); await refresh(); }}>
            <Field label="Workspace name"><Input name="name" maxLength={120} required /></Field>
          </Form>}
      <Button variant="link" className="link-button" onClick={async () => { await request("sign-out", { data: {} }); window.location.replace(route({ invite })); }}>Sign out</Button>
    </section>
  </main>;
}

export function FinishSignup({ email, refresh }: { email: string; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <AuthFrame title="Create your workspace" description={`Verified as ${email}`} footer={accountFooter}
    options={<Button variant="outline" disabled={busy} onClick={async () => {
      await request("sign-out", { data: {} }); window.location.replace("/");
    }}>Sign out</Button>}>
    <form data-auth-form="" method="post" onSubmit={async event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const name = String(data.get("name")).trim();
      const displayName = String(data.get("displayName")).trim();
      if (!displayName) { setError("Enter your display name."); return; }
      if (!name) { setError("Enter a workspace name."); return; }
      setBusy(true); setError("");
      try {
        await request("set-password", { data: { email, password: data.get("password") } });
        const result = await request<{ workspace: string }>("create-workspace", { data: { name, email, displayName } });
        window.history.replaceState(null, "", route({ workspace: result.workspace }));
        await refresh();
      } catch (error) { setError(message(error)); }
      finally { setBusy(false); }
    }}>
      <div data-auth-field=""><label htmlFor="displayName">Display name</label>
        <input id="displayName" name="displayName" autoComplete="name" required maxLength={80} /></div>
      <div data-auth-field=""><label htmlFor="name">Workspace name</label>
        <input id="name" name="name" autoComplete="organization" required maxLength={120} /></div>
      <PasswordField label="Password" minLength={12} maxLength={128} autoComplete="new-password" aria-describedby="password-help" />
      <p id="password-help">Use at least 12 characters.</p>
      {error && <p role="alert">{error}</p>}
      <Button type="submit" disabled={busy}>Create workspace</Button>
    </form>
  </AuthFrame>;
}
