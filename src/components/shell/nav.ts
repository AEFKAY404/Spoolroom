import { Boxes, CircleHelp, Clock3, Cuboid, History, Home, Layers, ScanLine, Settings, Users } from "lucide-react";

export const NAV = [
  { href: "/", label: "Overview", icon: Home },
  { href: "/filament", label: "Filament", icon: Layers },
  { href: "/analyze", label: "Analyze G-code", icon: ScanLine },
  { href: "/studio", label: "Studio", icon: Cuboid },
  { href: "/queue", label: "Print queue", icon: Clock3 },
  { href: "/history", label: "History", icon: History },
  { href: "/household", label: "Household", icon: Users },
  { href: "/settings", label: "Settings", icon: Settings },
  { href: "/help", label: "How it works", icon: CircleHelp },
] as const;

export const BrandIcon = Boxes;

/**
 * Pages loaded as a new document rather than a client-side route change: Studio is
 * cross-origin isolated (COOP/COEP headers for the slicing engine), and headers only apply
 * to a document navigation.
 */
export const DOCUMENT_NAV = new Set<string>(["/studio"]);

export function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
