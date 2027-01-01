"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AccountField, AccountPage, EmailField, rememberEmail } from "../house/account";
import { PasswordField, SignInPage } from "../house/auth";
import { message, request, route, type Profile } from "./client";
import { returnPath } from "../../lib/continuation";

const hint = <p data-auth-hint="" id="password-help">Use at least 12 characters.</p>;
const signIn = <Link data-action="secondary" href="/">Back to sign in</Link>;

export function Auth({ params, next }: { params: URLSearchParams; next: (profile: Profile) => void }) {
  const invite = params.get("invite") ?? "", code = params.get("oobCode") ?? "";
  const entry = params.get("entry") || (invite ? "invite" : "signin");
  const [mode, setMode] = useState(params.get("mode") === "resetPassword" ? "reset" : invite ? "invite" : entry);
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(entry === "password" ? "Password updated. Sign in with your new password." : "");
  const show = (next: string) => { setMode(next); setError(""); setNotice(""); };
  const submit = (work: (data: Record<string, string>) => Promise<void>) => async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    setBusy(true); setError(""); setNotice("");
    try { await work(data); } catch (error) { setError(message(error)); } finally { setBusy(false); }
  };
  const shared = { busy, error, notice };
  const email = <EmailField value={address} onChange={event => setAddress(event.target.value)} />;
  const back = <button type="button" data-action="secondary" onClick={() => show("password")}>Back to sign in</button>;

  if (mode === "reset") return code
    ? <AccountPage {...shared} title="Choose a new password" description="Then sign in with it." submit="Save password"
      options={<a data-action="secondary" href={returnPath(params, "reset")}>Request a new link</a>} onSubmit={submit(async data => {
        await request("reset-password", { data: { password: data.password, code } });
        window.location.replace(returnPath(params, "password"));
      })}>
      <PasswordField minLength={12} maxLength={128} autoComplete="new-password" aria-describedby="password-help">{hint}</PasswordField>
    </AccountPage>
    : <AccountPage {...shared} title="Reset your password" description="Enter your account email to get a reset link." submit="Send reset link"
      options={back} onSubmit={submit(async data => {
        await request("send-link", { data: { email: data.email, entry: "reset", invite, continueUrl: new URL(returnPath(params), window.location.origin).href } });
        setNotice("If this address has an account, a reset link is on its way.");
      })}>{email}</AccountPage>;

  if (code) return <AccountPage {...shared} title={invite ? "Join your workspace" : "Verify your email"} description="Confirm the address that received this link."
    submit={invite ? "Continue" : "Verify email"} options={<><a data-action="secondary" href={returnPath(params, entry)}>Request a new link</a>{signIn}</>}
    onSubmit={submit(async data => {
      const profile = await request<Profile>("sign-in", { data: { email: data.email, method: "link", code } });
      rememberEmail();
      next(profile);
    })}><EmailField remembered /></AccountPage>;

  const sends = {
    signup: { title: "Create an account", description: "You’ll get your own workspace. To join a team, use its invitation.",
      done: "Check your inbox for a verification link. Already have an account? Sign in instead." },
    setup: { title: "Create your workspace", description: "Use the email address you published with in Neander. Your team joins by invitation.",
      done: "If this is the publisher’s address, a verification link is on its way." },
    invite: { title: "Join your workspace", description: "Use the email address that received your invitation.",
      done: "If this address was invited, a verification link is on its way." },
  }[mode];
  if (sends) return <AccountPage {...shared} title={sends.title} description={sends.description} submit="Send verification email"
    options={mode === "invite" ? <button type="button" data-action="secondary" onClick={() => show("password")}>Sign in with a password</button> : signIn}
    onSubmit={submit(async data => {
      await request("send-link", { data: { email: data.email, entry: mode, ...(mode === "signup" ? {} : { invite, continueUrl: new URL(returnPath(params), window.location.origin).href }) } });
      rememberEmail(data.email);
      setNotice(sends.done);
    })}>{email}</AccountPage>;

  return <SignInPage {...shared} email={address} onEmail={setAddress} recover={() => show("reset")}
    options={<Link data-action="secondary" href="/?entry=signup">Create an account</Link>}
    onSubmit={submit(async data => next(await request<Profile>("sign-in", { data: { email: data.email, password: data.password, method: "password", code: "" } })))} />;
}

export function Welcome({ profile, invite, refresh }: { profile: Profile; invite: string; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await work(); } catch (error) { setError(message(error)); } finally { setBusy(false); }
  };
  const shared = { busy, error, options: <button type="button" data-action="secondary" disabled={busy} onClick={() => void run(async () => {
    await request("sign-out", { data: {} }); window.location.replace(route({ invite }));
  })}>Sign out</button> };
  if (invite) return <AccountPage {...shared} title="Join your workspace" description={`Signed in as ${profile.email}`} submit="Join workspace"
    onSubmit={event => { event.preventDefault(); void run(async () => {
      const result = await request<{ workspace: string }>("redeem", { data: { invite } });
      window.location.replace(route({ workspace: result.workspace }));
    }); }} />;
  if (profile.claimed) return <AccountPage {...shared} title="You need an invitation"
    description={`Ask a workspace administrator to invite ${profile.email}, then open the link in that email.`} />;
  return <AccountPage {...shared} title="Create your workspace" description={`Signed in as ${profile.email}`} submit="Create workspace"
    onSubmit={event => { event.preventDefault(); const name = new FormData(event.currentTarget).get("name"); void run(async () => {
      await request("claim", { data: { name } }); await refresh();
    }); }}>
    <AccountField id="name" label="Workspace name" autoComplete="organization" maxLength={120} />
  </AccountPage>;
}

export function FinishSignup({ email, refresh }: { email: string; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <AccountPage title="Create your workspace" description={`Verified as ${email}`} submit="Create workspace" busy={busy} error={error}
    options={<button type="button" data-action="secondary" disabled={busy} onClick={async () => {
      await request("sign-out", { data: {} }); window.location.replace("/");
    }}>Sign out</button>}
    onSubmit={async event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const name = String(data.get("name")).trim();
      const displayName = String(data.get("displayName")).trim();
      if (!displayName) { setError("Enter your name."); return; }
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
    <AccountField id="displayName" label="Your name" autoComplete="name" maxLength={80} />
    <AccountField id="name" label="Workspace name" autoComplete="organization" maxLength={120} />
    <PasswordField minLength={12} maxLength={128} autoComplete="new-password" aria-describedby="password-help">{hint}</PasswordField>
  </AccountPage>;
}
