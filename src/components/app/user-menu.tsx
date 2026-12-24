import { requireUser, requireWorkspace } from "@/lib/session";
import { switchWorkspace } from "@/lib/services/workspace-actions";
import { WorkspaceSelect } from "./workspace-select";

export async function UserMenu() {
  const [user, { current, all }] = await Promise.all([requireUser(), requireWorkspace()]);
  const open = all.filter((w) => !w.archived_at || w.id === current.id);
  return (
    <div className="border-t border-line px-2 pt-4 text-[13px]">
      {open.length > 1 ? (
        <form action={switchWorkspace} className="mb-3">
          <WorkspaceSelect current={current.id} workspaces={open.map(({ id, name }) => ({ id, name }))} />
        </form>
      ) : (
        <div className="mb-3 truncate font-mono text-[11px] uppercase text-muted" title="Workspace">
          {current.name}
        </div>
      )}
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
