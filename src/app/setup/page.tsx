import { Brand } from "@/components/shell/brand";

export default function SetupPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-6 px-6">
      <Brand />
      <h1 className="text-4xl font-semibold tracking-tight">Connect Supabase</h1>
      <p className="text-muted">
        Spoolroom needs a Supabase project. Copy <code className="font-mono">.env.example</code> to <code className="font-mono">.env.local</code>, fill in your
        project URL and keys, apply the migrations in <code className="font-mono">supabase/migrations</code>, and restart the server. See DEPLOYMENT.md.
      </p>
    </main>
  );
}
