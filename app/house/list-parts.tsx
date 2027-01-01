import { useState, useRef, useEffect } from "react";
import { Ellipsis, Search } from "lucide-react";
import { Button } from "../ui/primitives/button";
import { Input } from "../ui/primitives/input";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "../ui/primitives/dropdown-menu";

export function ListSearch({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (value: string) => void }) {
  const [text, setText] = useState(value);
  const sent = useRef(value), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Follow the address when it changes from outside, such as Clear filters or Back.
  useEffect(() => { if (value !== sent.current) { sent.current = value; setText(value); } }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const submit = (next: string) => { clearTimeout(timer.current); if (next !== sent.current) { sent.current = next; onChange(next); } };
  return <form role="search" data-list-search="" onSubmit={(event) => { event.preventDefault(); submit(text.trim()); }}>
    <Search aria-hidden="true" />
    <Input type="search" aria-label={label} placeholder={placeholder} value={text} maxLength={120} onChange={(event) => {
      const next = event.target.value;
      setText(next);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => submit(next.trim()), 300);
    }} />
  </form>;
}
export type RowAction = { label: string; run: () => void; destructive?: boolean } | false | null | undefined;

export function RowMenu({ name, actions }: { name: string; actions: RowAction[] }) {
  const items = actions.filter((item) => !!item);
  if (!items.length) return null;
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon-sm" aria-label={`More actions for ${name}`} className="relative max-md:before:absolute max-md:before:-inset-2"><Ellipsis /></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end">{items.map((item) => <DropdownMenuItem key={item.label} variant={item.destructive ? "destructive" : "default"} onSelect={item.run}>{item.label}</DropdownMenuItem>)}</DropdownMenuContent>
  </DropdownMenu>;
}
