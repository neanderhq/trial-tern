import type { ReactNode } from "react"
import { InitialsAvatar } from "./initials-avatar"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/primitives/table"

type Person = { id: string; name?: string; email: string; metadata?: string; role: ReactNode }
type Directory = {
  rows: readonly Person[]
  controls?: ReactNode
  pagination?: ReactNode
  actions?: (person: Person) => ReactNode
  message?: ReactNode
}

export function PeopleTable({ label, list }: { label: string; list: Directory }) {
  return (
    <div className="grid min-w-0 gap-3">
      {list.controls}
      {list.message ?? (list.rows.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {label === "Members" ? "No members yet." : "No invitations yet."}
        </p>
      ) : (
        <div data-table-frame="" role="region" aria-label={label} tabIndex={0} className="min-w-0 overflow-auto">
          <Table aria-label={label} data-people="">
            <TableHeader>
              <TableRow>
                <TableHead>{label === "Members" ? "Member" : "Invitee"}</TableHead>
                <TableHead>Role</TableHead>
                {list.actions && <TableHead className="text-right">Actions</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.rows.map(person => {
                const name = person.name?.trim()
                return (
                  <TableRow key={person.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <InitialsAvatar id={person.id} name={name || person.email.split("@")[0]} size="small" />
                        <div className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
                          <div className="font-medium">{name || person.email}</div>
                          {person.metadata && <div className="text-muted-foreground text-xs">{person.metadata}</div>}
                          {name && <div className="text-muted-foreground">{person.email}</div>}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-normal">{person.role}</TableCell>
                    {list.actions && <TableCell className="text-right">{list.actions(person)}</TableCell>}
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      ))}
      {list.pagination}
    </div>
  )
}
