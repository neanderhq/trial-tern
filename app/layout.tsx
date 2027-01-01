import "./ui/primitives/theme.css";
import "./style.css";
import type { ReactNode } from "react";

import "./house/motion.css";
import "./house/standard.css";
import "./house/bridge.css";
import { themeScript } from "./house/theme";
import { PageIdentity } from "./house/page-identity";
export const metadata = { icons: { icon: [{ url: "/product-mark.svg?v=c0f4a6b8768d", sizes: "any", type: "image/svg+xml" }, { url: "/product-mark-16.png?v=c0f4a6b8768d", sizes: "16x16", type: "image/png" }, { url: "/product-mark-32.png?v=c0f4a6b8768d", sizes: "32x32", type: "image/png" }, { url: "/product-mark-48.png?v=c0f4a6b8768d", sizes: "48x48", type: "image/png" }], apple: [{ url: "/product-mark-180.png?v=c0f4a6b8768d", sizes: "180x180", type: "image/png" }] },
  title: "Neander AB Testing",
  description: "Plan product experiments, measure outcomes and record decisions.",
  referrer: "no-referrer",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head><body><PageIdentity product="Neander AB Testing" /><a className="skip-link" href="#content">Skip to content</a>{children}</body></html>;
}
