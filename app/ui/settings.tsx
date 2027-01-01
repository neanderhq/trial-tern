"use client";

import { useState } from "react";
import { InlineText } from "../house/inline-text";
import { PageHeader } from "../house/page-header";
import { SettingRow, SettingRows } from "../house/setting-row";
import { request, type Profile, type Workspace } from "./client";
import { Field, FormWindow } from "./controls";
import { Button } from "./primitives/button";
import { Input } from "./primitives/input";

export function Settings({ profile, workspace, name, renamed }: { profile: Profile; workspace: Workspace; name?: string | null; renamed: (name: string) => void }) {
  const [changing, setChanging] = useState(false);
  const [updated, setUpdated] = useState(false);
  return <>
    <PageHeader title="Settings" />
    <SettingRows>
      <InlineText id="display-name" label="Display name" help={`Shown to teammates in ${workspace.name}.`} value={name ?? ""} maxLength={80} autoComplete="name"
        onSave={async displayName => {
          const saved = await request<{ displayName: string }>("update-profile", { data: { workspace: workspace.id, displayName } });
          renamed(saved.displayName);
        }} />
      <SettingRow id="email" label="Email" help="You sign in with this address, so it can’t be changed here.">{profile.email}</SettingRow>
      <SettingRow id="role" label="Role" help="An admin manages your role.">{workspace.role[0].toUpperCase() + workspace.role.slice(1)}</SettingRow>
      <SettingRow id="password" label="Password" help={<span role="status">{updated ? "Password updated." : "Use at least 12 characters."}</span>}>
        <Button variant="outline" onClick={() => { setUpdated(false); setChanging(true); }}>Change password</Button>
      </SettingRow>
    </SettingRows>
    <FormWindow open={changing} setOpen={setChanging} title="Change password" label="Save password" save={async data => {
      await request("set-password", { data }); setUpdated(true);
    }}>
      <Field label="New password"><Input type="password" name="password" required minLength={12} maxLength={128} autoComplete="new-password" /></Field>
      <p className="text-xs text-muted-foreground">Use at least 12 characters.</p>
    </FormWindow>
  </>;
}
