"use client";

import { Bird } from "lucide-react";
import { Button } from "./primitives/button";
import { Textarea } from "./primitives/textarea";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { entries, message } from "./client";

export function Mark() {
  return <span className="mark" aria-hidden="true"><Bird size={16} strokeWidth={1.8} /></span>;
}

export function Badge({ value }: { value: string }) {
  const label = value.charAt(0).toUpperCase() + value.slice(1);
  return <span className="badge" data-state={value.toLowerCase()}>{label}</span>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label data-field-label><span>{label}</span>{children}</label>;
}

export function Form({ onSave, children, label, secondary = false }: {
  onSave: (data: Record<string, FormDataEntryValue>) => Promise<void>;
  children?: ReactNode;
  label: string;
  secondary?: boolean;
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
  return <form onSubmit={submit} className="form">
    {children}
    {error && <p role="alert" className="warning">{error}</p>}
    <div><Button variant={secondary ? "outline" : "default"} className={secondary ? "button" : "button primary"} disabled={pending}>{pending ? "Working…" : label}</Button></div>
  </form>;
}

export function Action({ title, label, children, save }: {
  title: string; label: string; children?: ReactNode; save: (input: Record<string, FormDataEntryValue>) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <Button variant="outline" className="button" onClick={() => dialog.current?.showModal()}>{title}</Button>
    <dialog ref={dialog} aria-label={title}>
      <div className="dialog-head"><h2>{title}</h2><Button variant="outline" className="button" aria-label={`Cancel ${title}`} onClick={() => dialog.current?.close()}>Cancel</Button></div>
      <Form label={label} onSave={async data => { await save(data); dialog.current?.close(); }}>
        {children}
        <Field label="Reason"><Textarea name="reason" required maxLength={1000} rows={3} /></Field>
      </Form>
    </dialog>
  </>;
}
