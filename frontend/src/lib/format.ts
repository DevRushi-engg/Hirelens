import type { Dimension, QuestionCategory, Stage } from "../types";

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function formatDate(iso: string): string {
  if (!iso) return "Unknown";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function relativeTime(iso: string): string {
  if (!iso) return "unknown";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "unknown";
  const days = Math.floor((Date.now() - then) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

export function initials(name: string): string {
  const parts = name
    .replace(/^Candidate\s+/, "")
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function scoreBarClass(score: number): string {
  if (score >= 75) return "bg-emerald-500";
  if (score >= 50) return "bg-amber-500";
  return "bg-rose-500";
}

export function scoreTextClass(score: number): string {
  if (score >= 75) return "text-emerald-700";
  if (score >= 50) return "text-amber-700";
  return "text-rose-700";
}

export const stagePill: Record<Stage, string> = {
  SHORTLISTED: "bg-emerald-50 text-emerald-700 border border-emerald-200",
  REVIEW: "bg-amber-50 text-amber-700 border border-amber-200",
  REJECTED: "bg-rose-50 text-rose-700 border border-rose-200",
};

export const stageDot: Record<Stage, string> = {
  SHORTLISTED: "bg-emerald-500",
  REVIEW: "bg-amber-500",
  REJECTED: "bg-rose-500",
};

export const stageLabel: Record<Stage, string> = {
  SHORTLISTED: "Shortlisted",
  REVIEW: "Review",
  REJECTED: "Rejected",
};

export const dimensionLabel: Record<Dimension, string> = {
  technical_skills: "Technical skills",
  experience_depth: "Experience depth",
  project_impact: "Project impact",
  role_alignment: "Role alignment",
};

export const categoryPill: Record<QuestionCategory, string> = {
  technical: "bg-blue-50 text-blue-700 border border-blue-200",
  gap_probe: "bg-amber-50 text-amber-700 border border-amber-200",
  behavioral: "bg-zinc-100 text-zinc-700 border border-zinc-200",
};

export const categoryLabel: Record<QuestionCategory, string> = {
  technical: "Technical",
  gap_probe: "Gap probe",
  behavioral: "Behavioral",
};

export function pluralise(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
