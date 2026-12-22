import "./ui/primitives/theme.css";
import "./style.css";
import type { ReactNode } from "react";

export const metadata = {
  title: "Neander Split Testing",
  description: "Plan product experiments, measure outcomes and record decisions.",
  referrer: "no-referrer",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body><a className="skip-link" href="#content">Skip to content</a>{children}</body></html>;
}
