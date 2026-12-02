import type { Metadata } from "next";
import { Brand } from "@/components/shell/brand";
import { JoinFromFragment } from "./join-client";

export const metadata: Metadata = { title: "Join household", referrer: "no-referrer" };

export default function JoinPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-8 px-6">
      <Brand />
      <JoinFromFragment />
    </main>
  );
}
