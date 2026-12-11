import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarPlus,
  Check,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  Github,
  Lock,
  ShieldAlert,
  X,
  XCircle,
} from "lucide-react";
import type { Candidate, InterviewQuestion, Stage } from "../types";
import {
  categoryLabel,
  categoryPill,
  cn,
  dimensionLabel,
  formatDate,
  scoreTextClass,
  stagePill,
} from "../lib/format";
import { EvidenceChart } from "./EvidenceChart";
import { SlideOver } from "./SlideOver";
import { BlindBadge, GithubStatus, StageSelect } from "./Badges";

interface CandidateDrawerProps {
  candidate: Candidate | null;
  jobTitle: string;
  busy: boolean;
  onClose: () => void;
  onStageChange: (stage: Stage) => void;
  onReveal: () => void;
  onSaveOutreach: (subject: string, body: string) => Promise<void>;
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = value;
      area.setAttribute("readonly", "true");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  }
}

function SectionTitle({ title, meta }: { title: string; meta?: string }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">{title}</h3>
      {meta ? <span className="font-mono text-[10px] tnum text-muted">{meta}</span> : null}
    </div>
  );
}

function QuestionRow({ question, index }: { question: InterviewQuestion; index: number }) {
  return (
    <li className="border-b border-line py-3.5 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 font-mono text-[11px] tnum text-muted">{String(index + 1).padStart(2, "0")}</span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide", categoryPill[question.category])}>
              {categoryLabel[question.category]}
            </span>
            <span className="text-[10.5px] text-muted">
              targets <span className="font-medium text-body">{question.target_gap}</span>
            </span>
          </div>
          <p className="mt-1.5 text-[13px] font-medium leading-snug text-ink">{question.question}</p>
          <p className="mt-1.5 text-[11.5px] leading-relaxed text-body">
            <span className="font-semibold text-emerald-700">Strong signal:</span> {question.strong_answer_signal}
          </p>
        </div>
      </div>
    </li>
  );
}

export function CandidateDrawer({
  candidate,
  jobTitle,
  busy,
  onClose,
  onStageChange,
  onReveal,
  onSaveOutreach,
}: CandidateDrawerProps) {
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [savingOutreach, setSavingOutreach] = useState(false);
  const [copied, setCopied] = useState<"draft" | "invite" | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!candidate) return;
    setSubject(candidate.outreach_subject);
    setBody(candidate.outreach_body);
    setDirty(false);
    setCopied(null);
  }, [candidate?.candidate_id, candidate?.outreach_subject, candidate?.outreach_body]);

  if (!candidate) {
    return <SlideOver open={false} onClose={onClose} title="Candidate">{null}</SlideOver>;
  }

  const masked = candidate.blind_mode && !candidate.identity_revealed;
  const gatesPassed = candidate.hard_gates.filter((gate) => gate.passed).length;
  const inviteHref = `/api/jobs/${candidate.job_id}/candidates/${candidate.candidate_id}/invite.ics`;

  const saveOutreach = async () => {
    setSavingOutreach(true);
    try {
      await onSaveOutreach(subject, body);
      setDirty(false);
    } finally {
      setSavingOutreach(false);
    }
  };

  const copyDraft = async () => {
    const ok = await copyText(`Subject: ${subject}\n\n${body}`);
    if (ok) {
      setCopied("draft");
      window.setTimeout(() => setCopied(null), 2000);
    }
  };

  const copyInvite = async () => {
    const ok = await copyText(`${window.location.origin}${inviteHref}`);
    if (ok) {
      setCopied("invite");
      window.setTimeout(() => setCopied(null), 2000);
    }
  };

  const scoreClass = scoreTextClass(candidate.overall_score);

  return (
    <SlideOver
      open
      onClose={onClose}
      eyebrow={`${jobTitle} · screened ${formatDate(candidate.created_at)}`}
      title={candidate.display_name}
      footer={
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <StageSelect value={candidate.stage} disabled={busy} onChange={onStageChange} label="Stage" />
            <span className="hidden text-[11px] text-muted md:inline">
              Stage changes are saved immediately
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <a
              href={inviteHref}
              className="btn-secondary !px-2.5 sm:!px-4"
              aria-label="Download calendar invite"
              download
            >
              <CalendarPlus className="h-4 w-4" strokeWidth={1.8} />
              <span className="hidden sm:inline">Invite .ics</span>
            </a>
            <button
              type="button"
              className="btn-primary !px-3 sm:!px-4"
              onClick={() => void saveOutreach()}
              disabled={savingOutreach || !dirty}
            >
              <Check className="h-4 w-4" strokeWidth={2} />
              {savingOutreach ? "Saving..." : "Save draft"}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-6 p-5 sm:p-6">
        {/* Score summary */}
        <section className="rounded-xl border border-line bg-canvas/40 p-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={cn("rounded-md border px-2 py-0.5 text-[11px] font-semibold", stagePill[candidate.stage])}>
                  {candidate.stage === "SHORTLISTED" ? "Shortlisted" : candidate.stage === "REVIEW" ? "Review" : "Rejected"}
                </span>
                <GithubStatus verification={candidate.github_verification} />
                {candidate.blind_mode ? <BlindBadge /> : null}
              </div>
              <div className="mt-3 flex items-baseline gap-1.5">
                <span className={cn("font-mono text-[40px] font-semibold leading-none tnum tracking-[-0.03em]", scoreClass)}>
                  {candidate.overall_score}
                </span>
                <span className="font-mono text-xs text-muted">/100</span>
              </div>
              <p className="mt-1 text-[11px] text-muted">
                Rubric score · {gatesPassed}/{candidate.hard_gates.length} hard gates passed
              </p>
            </div>
            <div className="hidden text-right sm:block">
              <p className="text-[10px] uppercase tracking-[0.12em] text-muted">Stage</p>
              <p className="mt-1 text-[13px] font-semibold text-ink">
                {candidate.stage === "SHORTLISTED" ? "Ready to interview" : candidate.stage === "REVIEW" ? "Needs a human call" : "Not moving forward"}
              </p>
            </div>
          </div>

          <p className="mt-3 text-[13px] leading-relaxed text-body">{candidate.summary}</p>

          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-line pt-3 text-[11px]">
            <div className="min-w-0">
              <dt className="text-muted">Email</dt>
              <dd className="mt-0.5 truncate font-medium text-ink">
                {masked ? "Hidden until reveal" : candidate.email || "Not provided"}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted">GitHub</dt>
              <dd className="mt-0.5 truncate">
                {candidate.github_username ? (
                  <a
                    href={`https://github.com/${candidate.github_username}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                  >
                    @{candidate.github_username}
                    <ExternalLink className="h-3 w-3" strokeWidth={2} />
                  </a>
                ) : (
                  <span className="text-body">Not provided</span>
                )}
              </dd>
            </div>
            <div className="col-span-2 min-w-0">
              <dt className="text-muted">Source file</dt>
              <dd className="mt-0.5 truncate font-mono text-[10.5px] text-body">{candidate.filename}</dd>
            </div>
          </dl>

          {masked ? (
            <button
              type="button"
              onClick={onReveal}
              disabled={busy}
              className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1.5 text-[11px] font-medium text-ink transition hover:bg-zinc-50 disabled:opacity-50"
            >
              <Lock className="h-3 w-3" strokeWidth={2} />
              Reveal identity
            </button>
          ) : null}
        </section>

        {/* Security */}
        {candidate.prompt_injection_detected ? (
          <section className="rounded-xl border border-red-200 bg-red-50 p-4">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" strokeWidth={1.9} />
              <div className="min-w-0">
                <h3 className="text-[13px] font-semibold text-red-800">Prompt injection detected</h3>
                <p className="mt-1 text-[12px] leading-relaxed text-red-700">
                  The resume contains instructions aimed at the screening model. The flagged lines were
                  removed before agents ran and the candidate was rejected regardless of score.
                </p>
                {candidate.prompt_injection_snippet ? (
                  <blockquote className="mt-2 rounded-md border border-red-200 bg-white/70 px-3 py-2 font-mono text-[10.5px] leading-relaxed text-red-800">
                    {candidate.prompt_injection_snippet}
                  </blockquote>
                ) : null}
              </div>
            </div>
          </section>
        ) : null}

        {/* Evidence */}
        <section>
          <SectionTitle title="Evidence scores" meta="verbatim quotes only" />
          <div className="mb-2 rounded-lg border border-line bg-white px-2 py-2">
            <EvidenceChart evidence={candidate.evidence_scores} />
          </div>
          <div className="space-y-3">
            {candidate.evidence_scores.map((item) => (
              <article key={item.dimension} className="rounded-lg border border-line bg-white p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <h4 className="text-[13px] font-semibold text-ink">{dimensionLabel[item.dimension]}</h4>
                  <div className="flex items-center gap-2">
                    <div className="h-1 w-16 overflow-hidden rounded-full bg-zinc-100">
                      <div
                        className={cn("h-full rounded-full", item.score >= 75 ? "bg-emerald-500" : item.score >= 50 ? "bg-amber-500" : "bg-rose-500")}
                        style={{ width: `${item.score}%` }}
                      />
                    </div>
                    <span className="w-7 text-right font-mono text-xs font-semibold tnum text-ink">{item.score}</span>
                  </div>
                </div>
                <p className="mt-1.5 text-[12px] leading-relaxed text-body">{item.reasoning}</p>
                <blockquote className="mt-2 border-l-2 border-zinc-300 pl-3 text-[12px] italic leading-relaxed text-body">
                  {item.verbatim_quote}
                </blockquote>
              </article>
            ))}
          </div>
        </section>

        {/* Gates */}
        <section>
          <SectionTitle title="Hard gates" meta={`${gatesPassed}/${candidate.hard_gates.length} passed`} />
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-white">
            {candidate.hard_gates.map((gate) => (
              <li key={gate.constraint} className="flex items-start gap-2.5 px-3.5 py-2.5">
                {gate.passed ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" strokeWidth={1.9} />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" strokeWidth={1.9} />
                )}
                <div className="min-w-0">
                  <p className="text-[12.5px] font-medium text-ink">{gate.constraint.replace("Must-have skill: ", "")}</p>
                  <p className="mt-0.5 text-[11.5px] leading-relaxed text-body">{gate.evidence}</p>
                </div>
                <span
                  className={cn(
                    "ml-auto shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
                    gate.passed ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700",
                  )}
                >
                  {gate.passed ? "Pass" : "Fail"}
                </span>
              </li>
            ))}
          </ul>
        </section>

        {/* GitHub */}
        <section>
          <SectionTitle title="Claim verification" />
          <div className="rounded-lg border border-line bg-white p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Github className="h-4 w-4 text-ink" strokeWidth={1.8} />
                <span className="text-[13px] font-semibold text-ink">
                  {candidate.github_verification.username ? `@${candidate.github_verification.username}` : "No GitHub profile"}
                </span>
              </div>
              <GithubStatus verification={candidate.github_verification} />
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-body">{candidate.github_verification.verdict}</p>

            {candidate.github_verification.verified ? (
              <>
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="chip font-mono tnum">
                    {candidate.github_verification.public_repos} public repos
                  </span>
                  {candidate.github_verification.top_languages.map((language) => (
                    <span key={language} className="chip">
                      {language}
                    </span>
                  ))}
                </div>
                {candidate.github_verification.recent_repos.length > 0 ? (
                  <ul className="mt-2.5 space-y-1.5 border-t border-line pt-2.5">
                    {candidate.github_verification.recent_repos.slice(0, 4).map((repo) => (
                      <li key={repo.html_url} className="flex items-center gap-2 text-[11.5px]">
                        <a
                          href={repo.html_url}
                          target="_blank"
                          rel="noreferrer"
                          className="truncate font-medium text-accent hover:underline"
                        >
                          {repo.name}
                        </a>
                        <span className="ml-auto shrink-0 font-mono text-[10px] tnum text-muted">
                          {repo.language || "—"} · {repo.stars}★
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            ) : null}
          </div>
        </section>

        {/* Gaps */}
        <section>
          <SectionTitle title="Skill gaps" meta={candidate.skill_gaps.length > 0 ? `${candidate.skill_gaps.length} flagged` : "none"} />
          {candidate.skill_gaps.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {candidate.skill_gaps.map((gap) => (
                <span
                  key={gap}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800"
                >
                  <AlertTriangle className="h-3 w-3" strokeWidth={2} />
                  {gap}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[12px] text-body">No gaps were flagged against this rubric.</p>
          )}
        </section>

        {/* Interview kit */}
        <section>
          <SectionTitle title="Interview kit" meta={`${candidate.interview_kit.length} questions`} />
          <ol className="rounded-lg border border-line bg-white px-3.5 py-1">
            {candidate.interview_kit.map((question, index) => (
              <QuestionRow key={`${question.category}-${index}`} question={question} index={index} />
            ))}
          </ol>
        </section>

        {/* Outreach */}
        <section>
          <SectionTitle title="Outreach draft" meta={dirty ? "unsaved changes" : "saved"} />
          <div className="rounded-lg border border-line bg-white p-3.5">
            <label className="label" htmlFor="outreach-subject">
              Subject
            </label>
            <input
              id="outreach-subject"
              className="input text-[13px]"
              value={subject}
              onChange={(event) => {
                setSubject(event.target.value);
                setDirty(true);
              }}
            />
            <label className="label mt-3" htmlFor="outreach-body">
              Message
            </label>
            <textarea
              id="outreach-body"
              className="input min-h-[170px] resize-y font-sans text-[12.5px] leading-relaxed"
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
                setDirty(true);
              }}
            />
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button type="button" className="btn-secondary !py-1.5" onClick={() => void copyDraft()}>
                {copied === "draft" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" strokeWidth={2} />
                ) : (
                  <ClipboardCopy className="h-3.5 w-3.5" strokeWidth={1.9} />
                )}
                {copied === "draft" ? "Copied" : "Copy draft"}
              </button>
              <button type="button" className="btn-secondary !py-1.5" onClick={() => void copyInvite()}>
                {copied === "invite" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" strokeWidth={2} />
                ) : (
                  <CalendarPlus className="h-3.5 w-3.5" strokeWidth={1.9} />
                )}
                {copied === "invite" ? "Invite link copied" : "Copy invite link"}
              </button>
              {dirty ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-amber-700">
                  <X className="h-3 w-3" strokeWidth={2} />
                  Save to persist edits
                </span>
              ) : null}
            </div>
          </div>
        </section>
      </div>
    </SlideOver>
  );
}
