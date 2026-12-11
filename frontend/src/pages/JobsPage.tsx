import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Briefcase, FileStack, Plus, Sparkles, Users } from "lucide-react";
import { api } from "../api";
import type { Job } from "../types";
import { JobCard } from "../components/JobCard";
import { JobForm } from "../components/JobForm";
import { ConfirmDialog } from "../components/Modal";
import { EmptyState } from "../components/EmptyState";
import { ErrorBanner } from "../components/ErrorBanner";
import { JobGridSkeleton } from "../components/Skeletons";
import { useToast } from "../components/Toasts";
import { pluralise } from "../lib/format";

export default function JobsPage() {
  const navigate = useNavigate();
  const { toast } = useToast();

  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [deleting, setDeleting] = useState<Job | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setJobs(await api.listJobs());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load roles.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const totals = useMemo(
    () => ({
      roles: jobs.length,
      candidates: jobs.reduce((sum, job) => sum + job.candidate_count, 0),
      shortlisted: jobs.reduce((sum, job) => sum + job.shortlisted_count, 0),
    }),
    [jobs],
  );

  const seedDemo = async () => {
    setSeeding(true);
    try {
      const job = await api.seedSampleJob();
      toast({
        title: "Demo role created",
        description: "Senior Full-Stack Engineer is ready for sample candidates.",
        variant: "success",
      });
      navigate(`/jobs/${job.job_id}`);
    } catch (seedError) {
      toast({
        title: "Could not create demo role",
        description: seedError instanceof Error ? seedError.message : undefined,
        variant: "error",
      });
    } finally {
      setSeeding(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      await api.deleteJob(deleting.job_id);
      setJobs((current) => current.filter((job) => job.job_id !== deleting.job_id));
      toast({ title: "Role deleted", description: `${deleting.title} and its candidates were removed.` });
      setDeleting(null);
    } catch (deleteError) {
      toast({
        title: "Could not delete role",
        description: deleteError instanceof Error ? deleteError.message : undefined,
        variant: "error",
      });
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Workspace</p>
          <h1 className="mt-1.5 text-[26px] font-semibold tracking-[-0.025em] text-ink sm:text-[30px]">
            Roles
          </h1>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-body">
            Every screen is evidence-first: hard gates before scoring, verbatim quotes on every dimension,
            and a deterministic stage decision you can defend.
          </p>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <button
            type="button"
            className="btn-secondary flex-1 sm:flex-none"
            onClick={seedDemo}
            disabled={seeding}
          >
            <Sparkles className="h-4 w-4" strokeWidth={1.8} />
            {seeding ? "Creating..." : "Demo role"}
          </button>
          <button type="button" className="btn-primary flex-1 sm:flex-none" onClick={() => setFormOpen(true)}>
            <Plus className="h-4 w-4" strokeWidth={2} />
            New role
          </button>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-3 divide-x divide-line rounded-xl border border-line bg-white">
        {[
          { icon: Briefcase, label: "Open roles", value: totals.roles },
          { icon: Users, label: "Candidates", value: totals.candidates },
          { icon: FileStack, label: "Shortlisted", value: totals.shortlisted },
        ].map((stat, index) => (
          <div key={stat.label} className="flex items-center gap-2.5 px-3 py-3.5 sm:gap-3 sm:px-5">
            <stat.icon className="hidden h-4 w-4 text-muted sm:block" strokeWidth={1.7} />
            <div>
              <p className="font-mono text-lg font-semibold tnum leading-none text-ink">{stat.value}</p>
              <p className="mt-1 text-[11px] text-muted">{stat.label}</p>
            </div>
            {index === 2 ? (
              <span className="ml-auto hidden font-mono text-[10px] tnum text-emerald-600 sm:block">
                {totals.candidates > 0
                  ? `${Math.round((totals.shortlisted / totals.candidates) * 100)}%`
                  : "—"}
              </span>
            ) : null}
          </div>
        ))}
      </div>

      {error ? (
        <div className="mt-6">
          <ErrorBanner message={error} title="Could not load roles" onRetry={() => void load()} />
        </div>
      ) : null}

      <div className="mt-6">
        {loading ? (
          <JobGridSkeleton />
        ) : jobs.length === 0 ? (
          <EmptyState
            icon={<Briefcase className="h-5 w-5" strokeWidth={1.7} />}
            title="Start with a role"
            description="Create a rubric with must-have skills and a threshold, or load the demo Senior Full-Stack Engineer role with three sample resumes (including one prompt-injection attack) to see the full pipeline."
            actions={
              <>
                <button type="button" className="btn-primary" onClick={() => setFormOpen(true)}>
                  <Plus className="h-4 w-4" strokeWidth={2} />
                  Create role
                </button>
                <button type="button" className="btn-secondary" onClick={seedDemo} disabled={seeding}>
                  <Sparkles className="h-4 w-4" strokeWidth={1.8} />
                  {seeding ? "Creating..." : "Load demo role"}
                </button>
              </>
            }
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {jobs.map((job) => (
              <JobCard key={job.job_id} job={job} onDelete={setDeleting} />
            ))}
          </div>
        )}
      </div>

      {!loading && jobs.length > 0 ? (
        <p className="mt-4 text-[11px] text-muted">
          {pluralise(jobs.length, "role")} · counts refresh after every screening run and stage change.
        </p>
      ) : null}

      <JobForm
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onCreated={(job) => {
          toast({ title: "Role created", description: `${job.title} is ready for candidates.` });
          navigate(`/jobs/${job.job_id}`);
        }}
        onError={(message) =>
          toast({ title: "Could not create role", description: message, variant: "error" })
        }
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete this role?"
        message={
          deleting
            ? `This permanently removes ${deleting.title}, its ${deleting.candidate_count} candidates and every stored resume. This cannot be undone.`
            : ""
        }
        confirmLabel="Delete role"
        busy={deleteBusy}
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}
