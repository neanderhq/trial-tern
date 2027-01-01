"use client"

import Link from "next/link"
import { SlideMark } from "./motion"

type Option = {label:string; value:string; href?:string}

export function Segments({label, options, value, onSelect}: {
  label:string; options:Option[]; value:string; onSelect?:(value:string)=>void
}) {
  const Track = onSelect ? "div" : "nav"
  return <Track aria-label={label} role={onSelect ? "group" : undefined}
      data-slot="tabs-list" data-variant="default" data-slide-track="">
    <SlideMark className="segment-indicator" />
    {options.map(item => {
      const active = item.value === value
      const attrs = {"data-slot":"tabs-trigger","data-state":active ? "active":"inactive"}
      return item.href
        ? <Link scroll={false} key={item.value} href={item.href} aria-current={active ? "page" : undefined} {...attrs}>{item.label}</Link>
        : <button type="button" key={item.value} aria-pressed={active} onClick={() => onSelect?.(item.value)} {...attrs}>{item.label}</button>
    })}
  </Track>
}
