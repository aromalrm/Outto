export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
      <div>
        <h1 className="display text-[30px]">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ title, body, children }: { title: string; body: string; children?: React.ReactNode }) {
  return (
    <div className="mt-8 bg-fill px-6 py-14 text-center">
      <div className="display text-[22px]">{title}</div>
      <p className="mx-auto mt-2 max-w-[440px] text-sm text-muted">{body}</p>
      {children && <div className="mt-6 flex justify-center gap-2">{children}</div>}
    </div>
  );
}

export function Phase({ n }: { n: number }) {
  return <span className="font-mono text-[11px] uppercase text-muted">Arrives in phase {n}</span>;
}
