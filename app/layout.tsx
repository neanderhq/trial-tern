import "./ui/primitives/theme.css";
import "./style.css";
import type { ReactNode } from "react";

import "./house/motion.css";
import "./house/standard.css";
import "./house/bridge.css";
import { themeScript } from "./house/theme";
import { PageIdentity } from "./house/page-identity";
export const metadata = {
  title: "Neander AB Testing",
  description: "Plan product experiments, measure outcomes and record decisions.",
  referrer: "no-referrer",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head><body><PageIdentity product="Neander AB Testing" /><a className="skip-link" href="#content">Skip to content</a>{children}</body></html>;
}
