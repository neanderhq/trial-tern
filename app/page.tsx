import { Suspense } from "react";
import Application from "./ui/application";

export default function Page() {
  return <Suspense fallback={null}><Application /></Suspense>;
}
