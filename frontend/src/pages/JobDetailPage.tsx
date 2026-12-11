import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Briefcase,
  CalendarPlus,
  Download,
  FileStack,
  Search,
  Sparkles,
  RotateCw,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { api } from "../api";
import type { Candidate, Job, Stage } from "../types";
import { CandidateDrawer } from "../components/CandidateDrawer";
import { CandidateTable } from "../components/CandidateTable";
import { ConfirmDialog } from "../components/Modal";
import { CopilotPanel } from "../components/CopilotPanel";
import { EmptyState } from "../components/EmptyState";
import { ErrorBanner } from "../components/ErrorBanner";
import { PipelineChart } from "../components/PipelineChart";
import { TableSkeleton } from "../components/Skeletons";
import { UploadPanel } from "../components/UploadPanel";
import { useToast } from "../components/Toasts";
import { STAGES } from "../types";
import { cn, formatDate, scoreTextClass, stageDot, stageLabel } from "../lib/format";

type StageFilter = Stage | "ALL";

const FILTERS: StageFilter[] = ["ALL", ...STAGES];

export default function JobDetailPage() {
  const { jobId = "" } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [job, setJob] = useState<Job | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  const [filter, setFilter] = useState<StageFilter>("ALL");
  const [search, setSearch] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const load = useCallback(
    async (showSpinner = true) => {
      if (showSpinner) setLoading(true);
      setError(null);
      try {
        const [jobResponse, candidateResponse] = await Promise.all([
          api.getJob(jobId),
          api.listCandidates(jobId),
        ]);
        setJob(jobResponse);
        setCandidates(candidateResponse);
        setNotFound(false);
      } catch (loadError) {
        const message = loadError instanceof Error ? loadError.message : "Could not load this role.";
        if (loadError instanceof Error && "status" in loadError && (loadError as { status?: number }).status === 404) {
          setNotFound(true);
        } else {
          setError(message);
        }
      } finally {
        setLoading(false);
      }
    },
    [jobId],
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  const replaceCandidate = (updated: Candidate) => {
    setCandidates((current) =>
      current.map((candidate) => (candidate.candidate_id === updated.candidate_id ? updated : candidate)),
    );
  };

  const refreshCounts = async () => {
    try {
      const fresh = await api.getJob(jobId);
      setJob(fresh);
    } catch {
      // Counts are cosmetic; the candidate list stays authoritative.
    }
  };

  const changeStage = async (candidate: Candidate, stage: Stage) => {
    if (candidate.stage === stage) return;
    setBusyId(candidate.candidate_id);
    try {
      const updated = await api.patchCandidate(jobId, candidate.candidate_id, { stage });
      replaceCandidate(updated);
      await refreshCounts();
      toast({
        title: `${candidate.display_name} moved to ${stageLabel[stage].toLowerCase()}`,
        description: "The stage is persisted in storage.",
        variant: stage === "REJECTED" ? "info" : "success",
      });
    } catch (patchError) {
      toast({
        title: "Could not change stage",
        description: patchError instanceof Error ? patchError.message : undefined,
        variant: "error",
      });
    } finally {
      setBusyId(null);
    }
  };

  const reveal = async () => {
    if (!selectedId) return;
    setBusyId(selectedId);
    try {
      const updated = await api.patchCandidate(jobId, selectedId, { identity_revealed: true });
      replaceCandidate(updated);
      toast({ title: "Identity revealed", description: updated.display_name, variant: "info" });
    } catch (revealError) {
      toast({
        title: "Could not reveal identity",
        description: revealError instanceof Error ? revealError.message : undefined,
        variant: "error",
      });
    } finally {
      setBusyId(null);
    }
  };

  const saveOutreach = async (subject: string, body: string) => {
    if (!selectedId) return;
    try {
      const updated = await api.patchCandidate(jobId, selectedId, {
        outreach_subject: subject,
        outreach_body: body,
      });
      replaceCandidate(updated);
      toast({ title: "Outreach draft saved" });
    } catch (saveError) {
      toast({
        title: "Could not save the draft",
        description: saveError instanceof Error ? saveError.message : undefined,
        variant: "error",
      });
    }
  };

  const seedCandidates = async () => {
    setSeeding(true);
    try {
      const created = await api.seedCandidates(jobId, false);
      await load(false);
      toast({
        title: `${created.length} candidates screened`,
        description: "A strong shortlist, a review case and a prompt-injection attack were evaluated.",
      });
    } catch (seedError) {
      toast({
        title: "Could not seed candidates",
        description: seedError instanceof Error ? seedError.message : undefined,
        variant: "error",
      });
    } finally {
      setSeeding(false);
    }
  };

  const confirmDelete = async () => {
    setDeleteBusy(true);
    try {
      await api.deleteJob(jobId);
      toast({ title: "Role deleted", description: job?.title ?? undefined });
      navigate("/");
    } catch (deleteError) {
      toast({
        title: "Could not delete role",
        description: deleteError instanceof Error ? deleteError.message : undefined,
        variant: "error",
      });
      setDeleteBusy(false);
    }
  };

  const selected = useMemo(
    () => candidates.find((candidate) => candidate.candidate_id === selectedId) ?? null,
    [candidates, selectedId],
  );

  const counts = useMemo(() => {
    const map: Record<Stage, number> = { SHORTLISTED: 0, REVIEW: 0, REJECTED: 0 };
    for (const candidate of candidates) map[candidate.stage] += 1;
    return map;
  }, [candidates]);

  const averageScore = candidates.length
    ? Math.round(candidates.reduce((sum, candidate) => sum + candidate.overall_score, 0) / candidates.length)
    : 0;

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return candidates.filter((candidate) => {
      if (filter !== "ALL" && candidate.stage !== filter) return false;
      if (!query) return true;
      const haystack = [
        candidate.display_name,
        candidate.real_name,
        candidate.filename,
        candidate.github_username ?? "",
        ...candidate.skill_gaps,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [candidates, filter, search]);

  if (notFound) {
    return (
      <div className="animate-fade-in">
        <Link to="/" className="btn-ghost -ml-2">
          <ArrowLeft className="h-4 w-4" strokeWidth={1.9} />
          All roles
        </Link>
        <div className="mt-4">
          <EmptyState
            icon={<Briefcase className="h-5 w-5" strokeWidth={1.7} />}
            title="Role not found"
            description="This role may have been deleted, or the link is out of date."
            actions={
              <Link to="/" className="btn-primary">
                Back to roles
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  if (loading && !job) {
    return (
      <div className="animate-fade-in space-y-6">
        <div className="skeleton h-4 w-24" />
        <div className="skeleton h-8 w-72" />
        <div className="skeleton h-24 w-full rounded-xl" />
        <div className="panel overflow-hidden">
          <TableSkeleton />
        </div>
      </div>
    );
  }

  if (!job) {
    return (
      <div className="animate-fade-in">
        <ErrorBanner
          message={error ?? "This role could not be loaded."}
          title="Could not load the role"
          onRetry={() => void load(true)}
        />
      </div>
    );
  }

  return (
    <div className="animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link to="/" className="inline-flex items-center gap-1 text-[12px] font-medium text-body transition hover:text-ink">
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} />
            All roles
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-medium uppercase tracking-[0.1em] text-muted">
            <span>{job.department}</span>
            <span className="h-1 w-1 rounded-full bg-zinc-300" aria-hidden="true" />
            <span className="normal-case tracking-normal">{job.location}</span>
            <span className="hidden h-1 w-1 rounded-full bg-zinc-300 sm:block" aria-hidden="true" />
            <span className="hidden normal-case tracking-normal sm:inline">
              created {formatDate(job.created_at)}
            </span>
          </div>
          <h1 className="mt-2 text-[26px] font-semibold tracking-[-0.025em] text-ink sm:text-[30px]">
            {job.title}
          </h1>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {job.must_have_skills.map((skill) => (
              <span key={skill} className="chip">
                {skill}
              </span>
            ))}
            {job.nice_to_have_skills.map((skill) => (
              <span key={skill} className="chip border-dashed text-muted">
                {skill}
              </span>
            ))}
          </div>
        </div>

        <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto sm:items-center">
          <button
            type="button"
            className="btn-primary col-span-3 sm:order-3 sm:col-span-1"
            onClick={() => setUploadOpen(true)}
          >
            <Upload className="h-4 w-4" strokeWidth={2} />
            Screen resumes
          </button>
          <a
            href={api.exportUrl(job.job_id)}
            className="btn-secondary !px-2 sm:order-1 sm:!px-4"
            download
          >
            <Download className="h-4 w-4 shrink-0" strokeWidth={1.9} />
            Export<span className="hidden sm:inline">&nbsp;CSV</span>
          </a>
          <button
            type="button"
            className="btn-secondary !px-2 sm:order-2 sm:!px-4"
            onClick={() => setCopilotOpen(true)}
          >
            <Sparkles className="h-4 w-4 shrink-0" strokeWidth={1.8} />
            Copilot
          </button>
          <button
            type="button"
            onClick={() => setDeleteOpen(true)}
            aria-label={`Delete ${job.title}`}
            className="btn-secondary !px-0 text-body hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 sm:order-4 sm:!px-2.5"
          >
            <Trash2 className="h-4 w-4" strokeWidth={1.8} />
          </button>
        </div>
      </div>

      {error ? (
        <div className="mt-5">
          <ErrorBanner message={error} title="Could not refresh this role" onRetry={() => void load(false)} />
        </div>
      ) : null}

      {/* Pipeline summary */}
      <section className="mt-6 grid gap-4 lg:grid-cols-[300px_1fr]">
        <div className="panel flex items-center gap-5 p-4">
          <PipelineChart candidates={candidates} />
          <div className="min-w-0 flex-1 space-y-1.5">
            {STAGES.map((stage) => (
              <div key={stage} className="flex items-center gap-2 text-[11.5px]">
                <span className={cn("h-1.5 w-1.5 rounded-full", stageDot[stage])} aria-hidden="true" />
                <span className="text-body">{stageLabel[stage]}</span>
                <span className="ml-auto font-mono font-medium tnum text-ink">{counts[stage]}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 divide-x divide-line rounded-xl border border-line bg-white">
          <div className="flex flex-col justify-center px-4 py-4">
            <span className="flex items-center gap-1.5 text-[11px] text-muted">
              <Users className="h-3.5 w-3.5" strokeWidth={1.8} />
              Candidates
            </span>
            <span className="mt-1.5 font-mono text-2xl font-semibold tnum leading-none text-ink">
              {candidates.length}
            </span>
          </div>
          <div className="flex flex-col justify-center px-4 py-4">
            <span className="flex items-center gap-1.5 text-[11px] text-muted">
              <FileStack className="h-3.5 w-3.5" strokeWidth={1.8} />
              Shortlisted
            </span>
            <span className="mt-1.5 font-mono text-2xl font-semibold tnum leading-none text-emerald-700">
              {counts.SHORTLISTED}
            </span>
          </div>
          <div className="flex flex-col justify-center px-4 py-4">
            <span className="flex items-center gap-1.5 text-[11px] text-muted">
              <Sparkles className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span className="sm:hidden">Avg score</span>
              <span className="hidden sm:inline">Average score</span>
            </span>
            <span className={cn("mt-1.5 font-mono text-2xl font-semibold tnum leading-none", scoreTextClass(averageScore))}>
              {candidates.length ? averageScore : "—"}
            </span>
          </div>
          <div className="col-span-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 py-2.5 text-[10.5px] text-muted">
            <span>
              Shortlist rule: <span className="font-medium text-body">all gates pass</span> and{" "}
              <span className="font-medium text-body">score ≥ {job.shortlist_threshold}</span>
            </span>
            <span className="font-mono tnum">min {job.min_years_experience}y experience</span>
            <span className="ml-auto inline-flex items-center gap-1">
              <CalendarPlus className="h-3 w-3" strokeWidth={1.9} />
              .ics invites available per candidate
            </span>
          </div>
        </div>
      </section>

      {/* Toolbar */}
      <div className="mt-7 flex flex-col gap-3 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {FILTERS.map((entry) => {
            const count = entry === "ALL" ? candidates.length : counts[entry];
            return (
              <button
                key={entry}
                type="button"
                onClick={() => setFilter(entry)}
                className={cn(
                  "tab shrink-0",
                  filter === entry && "tab-active",
                )}
              >
                {entry === "ALL" ? (
                  <>
                    <span className="sm:hidden">All</span>
                    <span className="hidden sm:inline">All candidates</span>
                  </>
                ) : (
                  stageLabel[entry]
                )}
                <span
                  className={cn(
                    "rounded px-1 py-0.5 font-mono text-[10px] tnum",
                    filter === entry ? "bg-zinc-100 text-ink" : "text-muted",
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-64 sm:flex-none">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" strokeWidth={1.9} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name, skill or gap"
              aria-label="Search candidates"
              className="input py-2 pl-8 text-[12.5px]"
            />
          </div>
          <button
            type="button"
            className="btn-secondary shrink-0 !px-3 !py-2"
            onClick={() => void load(false)}
            disabled={loading}
          >
            <RotateCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} strokeWidth={1.9} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      <div className="mt-4">
        {candidates.length === 0 ? (
          <EmptyState
            icon={<FileStack className="h-5 w-5" strokeWidth={1.7} />}
            title="No candidates screened yet"
            description="Upload PDF resumes or seed the three demo candidates: a strong full-stack engineer, a mid-level profile with visible gaps, and a resume carrying a prompt-injection attack that the security scanner blocks."
            actions={
              <>
                <button type="button" className="btn-primary" onClick={() => setUploadOpen(true)}>
                  <Upload className="h-4 w-4" strokeWidth={2} />
                  Screen resumes
                </button>
                <button type="button" className="btn-secondary" onClick={() => void seedCandidates()} disabled={seeding}>
                  <Sparkles className="h-4 w-4" strokeWidth={1.8} />
                  {seeding ? "Screening..." : "Seed demo candidates"}
                </button>
              </>
            }
          />
        ) : visible.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-300 bg-white px-6 py-12 text-center">
            <p className="text-sm font-medium text-ink">No candidates match this view</p>
            <p className="mt-1 text-[12.5px] text-body">Clear the search or pick a different stage.</p>
            <button
              type="button"
              className="btn-secondary mt-4"
              onClick={() => {
                setSearch("");
                setFilter("ALL");
              }}
            >
              Reset filters
            </button>
          </div>
        ) : (
          <CandidateTable
            candidates={visible}
            busyId={busyId}
            onOpen={(candidate) => setSelectedId(candidate.candidate_id)}
            onStageChange={(candidate, stage) => void changeStage(candidate, stage)}
          />
        )}
      </div>

      <UploadPanel
        open={uploadOpen}
        jobId={job.job_id}
        onClose={() => setUploadOpen(false)}
        onScreened={(screened) => {
          setUploadOpen(false);
          setSelectedId(screened[0]?.candidate_id ?? null);
          void load(false);
          toast({
            title: `${screened.length} resume${screened.length === 1 ? "" : "s"} screened`,
            description: "Open a candidate to review evidence, gates and the interview kit.",
          });
        }}
        onError={(message) => {
          // A multi-file run can persist earlier resumes before a later file fails.
          void load(false);
          toast({ title: "Screening failed", description: message, variant: "error" });
        }}
      />

      <CandidateDrawer
        candidate={selected}
        jobTitle={job.title}
        busy={busyId === selected?.candidate_id}
        onClose={() => setSelectedId(null)}
        onStageChange={(stage) => {
          if (selected) void changeStage(selected, stage);
        }}
        onReveal={() => void reveal()}
        onSaveOutreach={saveOutreach}
      />

      <CopilotPanel
        open={copilotOpen}
        jobId={job.job_id}
        jobTitle={job.title}
        onClose={() => setCopilotOpen(false)}
        onCandidatesUpdated={() => void load(false)}
        onError={(message) => toast({ title: "Copilot error", description: message, variant: "error" })}
      />

      <ConfirmDialog
        open={deleteOpen}
        title="Delete this role?"
        message={`This permanently removes ${job.title}, its ${job.candidate_count} candidates and every stored resume. This cannot be undone.`}
        confirmLabel="Delete role"
        busy={deleteBusy}
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleteOpen(false)}
      />
    </div>
  );
}
