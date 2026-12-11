import type { ReactNode } from "react";

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: string;
  actions?: ReactNode;
  children?: ReactNode;
}

export function EmptyState({ icon, title, description, actions, children }: EmptyStateProps) {
  return (
    <div className="panel relative overflow-hidden p-7 sm:p-9">
      <div
        aria-hidden="true"
        className="absolute right-0 top-0 h-40 w-40 rounded-full bg-[radial-gradient(closest-side,#EFF6FF,transparent)]"
      />
      <div className="relative max-w-xl">
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-white text-ink shadow-xs">
          {icon}
        </div>
        <h3 className="text-lg font-semibold tracking-[-0.015em] text-ink">{title}</h3>
        <p className="mt-1.5 text-sm leading-relaxed text-body">{description}</p>
        {actions ? <div className="mt-5 flex flex-wrap items-center gap-2">{actions}</div> : null}
        {children}
      </div>
    </div>
  );
}
