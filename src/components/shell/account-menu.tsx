import { LogOut } from "lucide-react";
import { signOut, switchHousehold } from "@/app/actions/session";
import { Avatar } from "@/components/ui/avatar";
import { ThemeToggle } from "./theme-toggle";

export function AccountFooter({
  name,
  avatar,
  household,
  households,
}: {
  name: string;
  avatar: string | null;
  household: { id: string; name: string };
  households: { id: string; name: string }[];
}) {
  return (
    <div className="flex flex-col gap-3">
      {households.length > 1 && (
        <div className="flex flex-col gap-1">
          <span className="label px-3">Household</span>
          {households.map((h) => (
            <form key={h.id} action={switchHousehold.bind(null, h.id)}>
              <button type="submit" aria-current={h.id === household.id} className="flex h-9 w-full items-center gap-2 rounded-lg px-3 text-left text-[13px] hover:bg-surface-2 aria-[current=true]:font-semibold">
                <span className={h.id === household.id ? "size-1.5 rounded-full bg-accent" : "size-1.5 rounded-full bg-line-strong"} />
                <span className="truncate">{h.name}</span>
              </button>
            </form>
          ))}
        </div>
      )}
      <div className="flex items-center gap-3 rounded-xl border border-line px-3 py-2.5">
        <Avatar name={name} url={avatar} size={30} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium">{name}</p>
          <p className="truncate text-[11px] text-muted">{household.name}</p>
        </div>
        <form action={signOut}>
          <button type="submit" className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-ink" aria-label="Sign out" title="Sign out">
            <LogOut size={16} />
          </button>
        </form>
      </div>
      <ThemeToggle className="self-start" />
    </div>
  );
}
