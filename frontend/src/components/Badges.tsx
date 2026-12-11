import { ChevronDown, Github, Lock, ShieldAlert } from "lucide-react";
import type { GithubVerification, Stage } from "../types";
import { cn, scoreBarClass, stagePill } from "../lib/format";

export function StagePill({ stage }: { stage: Stage }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold tracking-wide",
        stagePill[stage],
      )}
    >
      {stage === "SHORTLISTED" ? "Shortlisted" : stage === "REVIEW" ? "Review" : "Rejected"}
    </span>
  );
}

interface StageSelectProps {
  value: Stage;
  onChange: (stage: Stage) => void;
  disabled?: boolean;
  label?: string;
}

export function StageSelect({ value, onChange, disabled, label = "Candidate stage" }: StageSelectProps) {
  return (
    <div className="relative inline-flex items-center">
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as Stage)}
        className={cn(
          "cursor-pointer appearance-none rounded-md py-1 pl-2.5 pr-7 text-[11px] font-semibold tracking-wide transition focus:outline-none focus:ring-2 focus:ring-accent/25 disabled:cursor-wait disabled:opacity-60",
          stagePill[value],
        )}
      >
        <option value="SHORTLISTED">Shortlisted</option>
        <option value="REVIEW">Review</option>
        <option value="REJECTED">Rejected</option>
      </select>
      <ChevronDown className="pointer-events-none absolute right-2 h-3 w-3 opacity-60" strokeWidth={2} />
    </div>
  );
}

export function ScoreBar({ score, compact = false }: { score: number; compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className={cn("h-1.5 overflow-hidden rounded-full bg-zinc-100", compact ? "w-14" : "w-20")}>
        <div
          className={cn("h-full rounded-full transition-[width] duration-500 ease-out", scoreBarClass(score))}
          style={{ width: `${Math.max(2, Math.min(100, score))}%` }}
        />
      </div>
      <span className="font-mono text-xs font-medium tnum text-ink">{score}</span>
    </div>
  );
}

export function GithubStatus({ verification }: { verification: GithubVerification }) {
  if (verification.verified) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
        <Github className="h-3 w-3" strokeWidth={1.9} />
        Verified
      </span>
    );
  }
  if (verification.username) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
        <Github className="h-3 w-3" strokeWidth={1.9} />
        Unverified
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas px-2 py-0.5 text-[11px] font-medium text-muted">
      <Github className="h-3 w-3" strokeWidth={1.9} />
      Not linked
    </span>
  );
}

export function SecurityFlag({ detected, compact = false }: { detected: boolean; compact?: boolean }) {
  if (!detected) return null;
  return (
    <span
      title="Prompt-injection text detected in this resume"
      className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700"
    >
      <ShieldAlert className="h-3 w-3" strokeWidth={1.9} />
      {compact ? "Injection" : "Prompt injection"}
    </span>
  );
}

export function BlindBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
      <Lock className="h-2.5 w-2.5" strokeWidth={2} />
      Blind
    </span>
  );
}
