import { useEffect, useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { ArrowUpRight, LogOut, Radio } from "lucide-react";
import { api } from "../api";
import type { HealthResponse } from "../types";
import { cn } from "../lib/format";

interface LayoutProps {
  children: ReactNode;
  onLogout?: () => void;
}

export function Layout({ children, onLogout }: LayoutProps) {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .health()
      .then((response) => {
        if (!cancelled) setHealth(response);
      })
      .catch(() => {
        if (!cancelled) setOffline(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const online = !offline;

  return (
    <div className="min-h-screen bg-canvas">
      <header className="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur-[2px]">
        <div className="mx-auto flex h-14 max-w-[1240px] items-center gap-4 px-4 sm:px-6 lg:px-8">
          <NavLink to="/" className="flex items-center gap-2.5" aria-label="ShortlistOS home">
            <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-primary text-[13px] font-bold tracking-tight text-white">
              S
            </span>
            <span className="text-[15px] font-semibold tracking-[-0.015em] text-ink">
              ShortlistOS
            </span>
          </NavLink>

          <nav className="ml-2 hidden items-center gap-1 sm:flex">
            <NavLink
              to="/"
              className={({ isActive }) =>
                cn(
                  "rounded-md px-2.5 py-1.5 text-[13px] font-medium transition",
                  isActive ? "bg-zinc-100 text-ink" : "text-body hover:bg-zinc-100 hover:text-ink",
                )
              }
            >
              Roles
            </NavLink>
            <a
              href="/docs"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[13px] font-medium text-body transition hover:bg-zinc-100 hover:text-ink"
            >
              API
              <ArrowUpRight className="h-3 w-3" strokeWidth={2} />
            </a>
          </nav>

          <div className="ml-auto flex items-center gap-3">
            <span
              className={cn(
                "hidden items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium sm:inline-flex",
                online
                  ? "border-line bg-white text-body"
                  : "border-rose-200 bg-rose-50 text-rose-700",
              )}
              title={
                online
                  ? `Storage ${health?.storage_mode ?? "local"} · model ${health?.model ?? "unknown"}`
                  : "The ShortlistOS API is not reachable"
              }
            >
              <Radio
                className={cn("h-3 w-3", online ? "text-emerald-500" : "text-rose-500")}
                strokeWidth={2.4}
              />
              {online ? (health ? health.storage_mode.toUpperCase() : "Connecting") : "API offline"}
            </span>
            <span className="hidden font-mono text-[11px] tnum text-muted sm:inline">
              {health ? (health.gemini_configured ? "llm: gemini" : "llm: local engine") : ""}
            </span>
            {onLogout ? (
              <button
                type="button"
                onClick={onLogout}
                className="btn-ghost"
                title="Sign out"
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={2} />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            ) : null}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1240px] px-4 pb-20 pt-8 sm:px-6 lg:px-8">{children}</main>

      <footer className="border-t border-line bg-white">
        <div className="mx-auto flex max-w-[1240px] flex-col gap-1 px-4 py-5 text-[11px] text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <span>ShortlistOS · Evidence-first multi-agent hiring</span>
          <span className="font-mono tnum">
            {health ? `storage: ${health.storage_mode} · model: ${health.model}` : "health check pending"}
          </span>
        </div>
      </footer>
    </div>
  );
}
