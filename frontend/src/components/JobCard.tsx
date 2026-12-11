import { Link } from "react-router-dom";
import { ArrowRight, MapPin, Trash2, Users } from "lucide-react";
import type { Job } from "../types";
import { relativeTime } from "../lib/format";

interface JobCardProps {
  job: Job;
  onDelete: (job: Job) => void;
}

export function JobCard({ job, onDelete }: JobCardProps) {
  return (
    <article className="panel group relative flex flex-col p-5 transition duration-200 ease-out hover:border-zinc-300 hover:shadow-[0_16px_40px_-28px_rgba(15,23,42,0.35)] sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium uppercase tracking-[0.1em] text-muted">
              {job.department}
            </span>
            <span className="h-1 w-1 rounded-full bg-zinc-300" aria-hidden="true" />
            <span className="font-mono text-[10px] tnum text-muted">{relativeTime(job.created_at)}</span>
          </div>
          <h3 className="mt-2 truncate text-[17px] font-semibold tracking-[-0.015em] text-ink">
            <Link to={`/jobs/${job.job_id}`} className="after:absolute after:inset-0 focus:outline-none">
              {job.title}
            </Link>
          </h3>
          <p className="mt-1 flex items-center gap-1.5 text-[13px] text-body">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={1.8} />
            <span className="truncate">{job.location}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => onDelete(job)}
          aria-label={`Delete ${job.title}`}
          className="relative z-10 rounded-md p-1.5 text-muted opacity-100 transition hover:bg-rose-50 hover:text-rose-600 focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
        >
          <Trash2 className="h-4 w-4" strokeWidth={1.8} />
        </button>
      </div>

      <div className="mt-4 flex flex-wrap gap-1.5">
        {job.must_have_skills.slice(0, 4).map((skill) => (
          <span key={skill} className="chip">
            {skill}
          </span>
        ))}
        {job.must_have_skills.length > 4 ? (
          <span className="chip text-muted">+{job.must_have_skills.length - 4}</span>
        ) : null}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-4 text-[12px]">
        <span className="inline-flex items-center gap-1.5 text-body">
          <Users className="h-3.5 w-3.5 text-muted" strokeWidth={1.8} />
          <span className="font-mono font-medium tnum text-ink">{job.candidate_count}</span>
          candidates
        </span>
        <span className="inline-flex items-center gap-1.5 text-body">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
          <span className="font-mono font-medium tnum text-ink">{job.shortlisted_count}</span>
          shortlisted
        </span>
        <span className="ml-auto font-mono text-[11px] tnum text-muted">
          {"≥"} {job.shortlist_threshold} · {job.min_years_experience}y
        </span>
      </div>

      <span className="pointer-events-none absolute bottom-5 right-5 hidden translate-x-1 text-accent opacity-0 transition duration-200 group-hover:translate-x-0 group-hover:opacity-100 sm:block">
        <ArrowRight className="h-4 w-4" strokeWidth={2} />
      </span>
    </article>
  );
}
