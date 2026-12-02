import Link from "next/link";
import { DOCUMENT_NAV } from "./nav";

/** A navigation link: client-side route change, or a full document load for DOCUMENT_NAV pages. */
export function NavLink(props: React.ComponentProps<"a"> & { href: string }) {
  if (DOCUMENT_NAV.has(props.href)) return <a {...props} />;
  return <Link {...props} />;
}
