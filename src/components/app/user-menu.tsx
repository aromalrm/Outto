import { requireUser } from "@/lib/session";

export async function UserMenu() {
  const user = await requireUser();
  return (
    <div className="border-t border-line px-2 pt-4 text-[13px]">
      <div className="truncate font-medium">{user.full_name ?? user.email}</div>
      <div className="flex items-center justify-between text-muted">
        <span className="font-mono text-[11px] uppercase">{user.role}</span>
        <form action="/auth/sign-out" method="post">
          <button className="link text-[12px]">Sign out</button>
        </form>
      </div>
    </div>
  );
}
