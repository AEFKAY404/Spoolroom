import type { Metadata } from "next";
import { notFound } from "next/navigation";
import "./proto.css";
import { Prototype, type ProtoState } from "./prototype";

export const metadata: Metadata = { title: "Slicer controls · design prototype", robots: { index: false, follow: false } };

const STATES: ProtoState[] = ["empty", "model", "recommended", "custom", "supports", "adhesion", "modified", "printer", "preview"];

/**
 * Design exploration for the slicer controls redesign. Development only: the route does not
 * exist in production builds. It renders the proposed toolbar and print-settings panel against
 * the real settings schema and presets, with a drawn stand-in for the 3D viewport (no engine).
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ [k: string]: string | string[] | undefined }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const s = (await searchParams).state;
  const state = STATES.includes(s as ProtoState) ? (s as ProtoState) : "model";
  return <Prototype initial={state} />;
}
