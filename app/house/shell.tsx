import AppMarkImage from "next/image";
export function AuthBrand() {
  return <div data-ui="auth-brand"><span data-ui="brand-mark" data-auth="" aria-hidden="true"><AppMarkImage unoptimized data-brand-mark="" src="/product-mark.svg?v=c0f4a6b8768d" width={28} height={28} alt="" /></span><span data-ui="brand-name">Neander AB Testing</span></div>
}
export const accountFooter = "Plan experiments and track results.";
