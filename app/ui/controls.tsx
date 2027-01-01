"use client";
import { drawerForm, DrawerBody, DrawerFooter } from "./modal-parts";
import { DialogClose } from "./primitives/dialog";
import AppMarkImage from "next/image";

import { Button } from "./primitives/button";
import { Textarea } from "./primitives/textarea";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./primitives/dialog";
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

export function Form({ onSave, children, label, secondary = false, modal = false }: {
  onSave: (data: Record<string, FormDataEntryValue>) => Promise<void>;
  children?: ReactNode;
  label: string;
  secondary?: boolean; modal?: boolean;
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
  if (modal) return <form onSubmit={submit} className={drawerForm}>
    {children && <DrawerBody>{children}</DrawerBody>}
    {error && <p role="alert" className="px-6 py-2 text-sm text-destructive">{error}</p>}
    <DrawerFooter>
      <DialogClose asChild><Button type="button" disabled={pending} variant="outline">Cancel</Button></DialogClose>
      <Button type="submit" disabled={pending}>{pending ? "Working…" : label}</Button>
    </DrawerFooter>
  </form>;
  return <form onSubmit={submit} className="form">
    {children}
    {error && <p role="alert" className="warning">{error}</p>}
    <div><Button variant={secondary ? "outline" : "default"} className={secondary ? "button" : "button primary"} disabled={pending}>{pending ? "Working…" : label}</Button></div>
  </form>;
}

export function Action({ title, label, children, save }: {
  title: string; label: string; children?: ReactNode; save: (input: Record<string, FormDataEntryValue>) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
    <DialogTrigger asChild><Button variant="outline">{title}</Button></DialogTrigger>
    <DialogContent aria-describedby={undefined}>
      <DialogTitle>{title}</DialogTitle>
      <Form label={label} onSave={async data => {
        setBusy(true);
        try { await save(data); setOpen(false); }
        finally { setBusy(false); }
      }}>
        {children}
        <Field label="Reason"><Textarea name="reason" required maxLength={1000} rows={3} /></Field>
      </Form>
    </DialogContent>
  </Dialog>;
}
