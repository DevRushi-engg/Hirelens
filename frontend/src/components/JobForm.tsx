import { useState, type FormEvent, type KeyboardEvent } from "react";
import { Plus, X } from "lucide-react";
import { api } from "../api";
import type { Job, JobCreate } from "../types";
import { Modal } from "./Modal";

interface JobFormProps {
  open: boolean;
  onClose: () => void;
  onCreated: (job: Job) => void;
  onError: (message: string) => void;
}

interface SkillInputProps {
  label: string;
  hint: string;
  values: string[];
  onChange: (values: string[]) => void;
  placeholder: string;
}

function SkillInput({ label, hint, values, onChange, placeholder }: SkillInputProps) {
  const [draft, setDraft] = useState("");

  const commit = () => {
    const additions = draft
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0 && !values.some((value) => value.toLowerCase() === entry.toLowerCase()));
    if (additions.length > 0) onChange([...values, ...additions]);
    setDraft("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && draft === "" && values.length > 0) {
      onChange(values.slice(0, -1));
    }
  };

  return (
    <div>
      <label className="label" htmlFor={`skill-${label.replace(/\s+/g, "-").toLowerCase()}`}>
        {label}
      </label>
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface p-2 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15">
        {values.map((value) => (
          <span key={value} className="chip py-1 pl-2 pr-1">
            {value}
            <button
              type="button"
              onClick={() => onChange(values.filter((entry) => entry !== value))}
              aria-label={`Remove ${value}`}
              className="rounded p-0.5 text-muted transition hover:bg-zinc-200 hover:text-ink"
            >
              <X className="h-3 w-3" strokeWidth={2} />
            </button>
          </span>
        ))}
        <input
          id={`skill-${label.replace(/\s+/g, "-").toLowerCase()}`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          onBlur={commit}
          placeholder={values.length === 0 ? placeholder : "Add another"}
          className="min-w-[120px] flex-1 bg-transparent px-1.5 py-1 text-sm text-ink placeholder:text-muted focus:outline-none"
        />
      </div>
      <p className="hint">{hint}</p>
    </div>
  );
}

const EMPTY_FORM: JobCreate = {
  title: "",
  department: "",
  location: "",
  description: "",
  must_have_skills: [],
  nice_to_have_skills: [],
  min_years_experience: 3,
  shortlist_threshold: 75,
};

export function JobForm({ open, onClose, onCreated, onError }: JobFormProps) {
  const [form, setForm] = useState<JobCreate>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [validation, setValidation] = useState<string | null>(null);

  const update = <K extends keyof JobCreate>(key: K, value: JobCreate[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const close = () => {
    if (saving) return;
    setForm(EMPTY_FORM);
    setValidation(null);
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setValidation(null);

    if (!form.title.trim()) return setValidation("Add a role title.");
    if (!form.department.trim()) return setValidation("Add a department or team.");
    if (!form.location.trim()) return setValidation("Add a location or remote policy.");
    if (!form.description.trim()) return setValidation("Paste the role description.");
    if (form.must_have_skills.length === 0) return setValidation("Add at least one must-have skill.");
    if (form.min_years_experience < 0) return setValidation("Minimum experience cannot be negative.");
    if (form.shortlist_threshold < 0 || form.shortlist_threshold > 100) {
      return setValidation("Shortlist threshold must be between 0 and 100.");
    }

    setSaving(true);
    try {
      const job = await api.createJob({
        ...form,
        title: form.title.trim(),
        department: form.department.trim(),
        location: form.location.trim(),
        description: form.description.trim(),
      });
      setForm(EMPTY_FORM);
      onCreated(job);
      onClose();
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not create the role.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Create a role"
      description="The rubric drives every gate and score, so make the requirements explicit."
      size="lg"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={close} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="job-form" className="btn-primary" disabled={saving}>
            <Plus className="h-4 w-4" strokeWidth={2} />
            {saving ? "Creating..." : "Create role"}
          </button>
        </>
      }
    >
      <form id="job-form" onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="job-title">
              Role title
            </label>
            <input
              id="job-title"
              className="input"
              value={form.title}
              onChange={(event) => update("title", event.target.value)}
              placeholder="Senior Full-Stack Engineer"
              autoFocus
            />
          </div>
          <div>
            <label className="label" htmlFor="job-department">
              Department
            </label>
            <input
              id="job-department"
              className="input"
              value={form.department}
              onChange={(event) => update("department", event.target.value)}
              placeholder="Platform Engineering"
            />
          </div>
        </div>

        <div>
          <label className="label" htmlFor="job-location">
            Location
          </label>
          <input
            id="job-location"
            className="input"
            value={form.location}
            onChange={(event) => update("location", event.target.value)}
            placeholder="Bengaluru, India (Hybrid) or Remote"
          />
        </div>

        <div>
          <label className="label" htmlFor="job-description">
            Role description
          </label>
          <textarea
            id="job-description"
            className="input min-h-[120px] resize-y leading-relaxed"
            value={form.description}
            onChange={(event) => update("description", event.target.value)}
            placeholder="What the team owns, the problems to solve, and what good looks like."
          />
          <p className="hint">
            Agents use this text for role alignment, so include the systems and outcomes that matter.
          </p>
        </div>

        <SkillInput
          label="Must-have skills"
          hint="Press Enter or comma to add. Each one becomes a hard gate."
          values={form.must_have_skills}
          onChange={(values) => update("must_have_skills", values)}
          placeholder="Python, React, PostgreSQL"
        />

        <SkillInput
          label="Nice-to-have skills"
          hint="Differentiators that lift the score without blocking the candidate."
          values={form.nice_to_have_skills}
          onChange={(values) => update("nice_to_have_skills", values)}
          placeholder="Kubernetes, Terraform"
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="job-years">
              Minimum years of experience
            </label>
            <input
              id="job-years"
              type="number"
              min={0}
              max={40}
              step={0.5}
              className="input font-mono tnum"
              value={form.min_years_experience}
              onChange={(event) => update("min_years_experience", Number(event.target.value))}
            />
          </div>
          <div>
            <label className="label" htmlFor="job-threshold">
              Shortlist threshold
            </label>
            <div className="flex items-center gap-3">
              <input
                id="job-threshold"
                type="range"
                min={0}
                max={100}
                step={1}
                value={form.shortlist_threshold}
                onChange={(event) => update("shortlist_threshold", Number(event.target.value))}
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-zinc-200 accent-[#18181B]"
              />
              <span className="w-10 shrink-0 rounded-md border border-line bg-canvas py-1 text-center font-mono text-xs font-medium tnum text-ink">
                {form.shortlist_threshold}
              </span>
            </div>
            <p className="hint">A candidate is shortlisted only when every gate passes and the score clears this bar.</p>
          </div>
        </div>

        {validation ? (
          <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {validation}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
