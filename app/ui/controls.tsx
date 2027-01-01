"use client";
import { drawerForm, DrawerBody, DrawerFooter, modalClass, ModalHead } from "./modal-parts";
import AppMarkImage from "next/image";

import { Button } from "./primitives/button";
import { Textarea } from "./primitives/textarea";
import { Dialog, DialogClose, DialogContent } from "./primitives/dialog";
import { useState, type FormEvent, type ReactNode } from "react";
import { entries, message } from "./client";

export function Mark() {
  return <AppMarkImage unoptimized data-brand-mark="" src="/product-mark.svg?v=c0f4a6b8768d" width={28} height={28} alt="" />;
}

export function Badge({ value }: { value: string }) {
  const label = value.charAt(0).toUpperCase() + value.slice(1);
  return <span className="badge" data-state={value.toLowerCase()}>{label}</span>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label data-field-label><span>{label}</span>{children}</label>;
}

export function Form({ onSave, children, label, secondary = false, modal = false, id }: {
  onSave: (data: Record<string, FormDataEntryValue>) => Promise<void>;
  children?: ReactNode;
  label: string;
  secondary?: boolean; modal?: boolean;
  /** With an id the submit button stands elsewhere, such as in the foot of a drawer. */
  id?: string;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    try { await onSave(entries(event.currentTarget)); }
    catch (error) { setError(message(error)); }
    finally { setPending(false); }
  }
  if (modal) return <form method="post" onSubmit={submit} className={drawerForm}>
    {children && <DrawerBody>{children}</DrawerBody>}
    {error && <p role="alert" className="px-6 py-2 text-sm text-destructive">{error}</p>}
    <DrawerFooter>
      <DialogClose asChild><Button type="button" disabled={pending} variant="outline">Cancel</Button></DialogClose>
      <Button type="submit" disabled={pending}>{pending ? "Working…" : label}</Button>
    </DrawerFooter>
  </form>;
  return <form id={id} method="post" onSubmit={submit} className="form">
    {children}
    {error && <p role="alert" className="warning">{error}</p>}
    {!id && <div><Button variant={secondary ? "outline" : "default"} className={secondary ? "button" : "button primary"} disabled={pending}>{pending ? "Working…" : label}</Button></div>}
  </form>;
}

/** The foot of a drawer with a form: Cancel asks first when text would be lost. */
export function DrawerActions({ form, label, saving }: { form: string; label: string; saving: boolean }) {
  return <>
    <DialogClose asChild><Button type="button" variant="outline" disabled={saving}>Cancel</Button></DialogClose>
    <Button type="submit" form={form} disabled={saving}>{saving ? "Working…" : label}</Button>
  </>;
}

/** A short form in a small window. It stays open while a save runs and when one fails. */
export function FormWindow({ open, setOpen, title, description, label, children, save }: {
  open: boolean; setOpen: (open: boolean) => void; title: string; description?: ReactNode; label: string; children?: ReactNode;
  save: (input: Record<string, FormDataEntryValue>) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
    <DialogContent className={modalClass} {...(description ? {} : { "aria-describedby": undefined })}>
      <ModalHead title={title} description={description} />
      <Form modal label={label} onSave={async data => {
        setBusy(true);
        try { await save(data); setOpen(false); }
        finally { setBusy(false); }
      }}>{children}</Form>
    </DialogContent>
  </Dialog>;
}

export function Action({ title, label, children, save, primary = false }: {
  title: string; label: string; children?: ReactNode; primary?: boolean; save: (input: Record<string, FormDataEntryValue>) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant={primary ? "default" : "outline"} onClick={() => setOpen(true)}>{title}</Button>
    <FormWindow open={open} setOpen={setOpen} title={title} label={label} save={save}>
      {children}
      <Field label="Reason"><Textarea name="reason" required maxLength={1000} rows={3} /></Field>
    </FormWindow>
  </>;
}
