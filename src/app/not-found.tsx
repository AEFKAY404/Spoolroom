import { ButtonLink } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="dot-field flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="num text-[96px] leading-none">404</p>
      <p className="text-muted">That page isn&apos;t on any spool.</p>
      <ButtonLink href="/dashboard" variant="secondary">Back to overview</ButtonLink>
    </main>
  );
}
