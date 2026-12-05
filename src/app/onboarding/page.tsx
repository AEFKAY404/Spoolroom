import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Brand } from "@/components/shell/brand";
import { getContext } from "@/lib/context";
import { CreateHouseholdForm, JoinWithLink } from "./forms";

export const metadata: Metadata = { title: "Get started", robots: { index: false, follow: false } };

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const ctx = await getContext();
  const { new: forceNew } = await searchParams;
  if (ctx.household && !forceNew) redirect("/dashboard");
  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col px-5 py-8 sm:px-8">
      <Brand />
      <div className="my-auto grid gap-10 py-10 lg:grid-cols-[1fr_1fr] lg:gap-16">
        <div>
          <p className="label mb-3">Hi {ctx.profile.display_name}</p>
          <h1 className="text-[40px] leading-[1.02] font-semibold tracking-[-0.04em] sm:text-[56px]">Set up your workshop.</h1>
          <p className="mt-4 max-w-md text-[17px] text-muted">
            A household shares printers and filament. Create one and invite your flatmates, or join with a link someone sent you.
          </p>
        </div>
        <div className="flex flex-col gap-4">
          <CreateHouseholdForm />
          <JoinWithLink />
        </div>
      </div>
    </main>
  );
}
