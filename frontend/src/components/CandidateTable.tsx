import { ChevronRight } from "lucide-react";
import type { CSSProperties } from "react";
import type { Candidate, Stage } from "../types";
import { cn, initials, scoreTextClass } from "../lib/format";
import { BlindBadge, GithubStatus, SecurityFlag, StageSelect } from "./Badges";

interface CandidateTableProps {
  candidates: Candidate[];
  busyId: string | null;
  onOpen: (candidate: Candidate) => void;
  onStageChange: (candidate: Candidate, stage: Stage) => void;
}

function Avatar({ name }: { name: string }) {
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-canvas text-[11px] font-semibold tracking-wide text-body">
      {initials(name)}
    </span>
  );
}

function gatesSummary(candidate: Candidate) {
  const passed = candidate.hard_gates.filter((gate) => gate.passed).length;
  return { passed, total: candidate.hard_gates.length };
}

export function CandidateTable({ candidates, busyId, onOpen, onStageChange }: CandidateTableProps) {
  return (
    <>
      {/* Desktop table */}
      <div className="hidden overflow-hidden rounded-xl border border-line bg-white md:block">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-line bg-canvas/70 text-[10px] uppercase tracking-[0.1em] text-muted">
              <th className="px-5 py-2.5 font-semibold">Candidate</th>
              <th className="px-4 py-2.5 font-semibold">Score</th>
              <th className="px-4 py-2.5 font-semibold">Gates</th>
              <th className="px-4 py-2.5 font-semibold">GitHub</th>
              <th className="px-4 py-2.5 font-semibold">Signals</th>
              <th className="px-4 py-2.5 font-semibold">Stage</th>
              <th className="w-10 px-2 py-2.5" aria-label="Open candidate" />
            </tr>
          </thead>
          <tbody>
            {candidates.map((candidate, index) => {
              const gates = gatesSummary(candidate);
              return (
                <tr
                  key={candidate.candidate_id}
                  onClick={() => onOpen(candidate)}
                  className="stagger-row group cursor-pointer border-b border-line/80 last:border-b-0 hover:bg-canvas/70"
                  style={{ "--row-index": index } as CSSProperties}
                >
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar name={candidate.display_name} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-ink">
                            {candidate.display_name}
                          </span>
                          {candidate.blind_mode && !candidate.identity_revealed ? <BlindBadge /> : null}
                        </div>
                        <p className="mt-0.5 truncate font-mono text-[10.5px] text-muted">
                          {candidate.filename}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "font-mono text-[13px] font-semibold tnum",
                          scoreTextClass(candidate.overall_score),
                        )}
                      >
                        {candidate.overall_score}
                      </span>
                      <div className="h-1 w-12 overflow-hidden rounded-full bg-zinc-100">
                        <div
                          className={cn(
                            "h-full rounded-full",
                            candidate.overall_score >= 75
                              ? "bg-emerald-500"
                              : candidate.overall_score >= 50
                                ? "bg-amber-500"
                                : "bg-rose-500",
                          )}
                          style={{ width: `${candidate.overall_score}%` }}
                        />
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={cn(
                        "font-mono text-xs tnum",
                        gates.passed === gates.total ? "text-emerald-700" : "text-body",
                      )}
                    >
                      {gates.passed}/{gates.total}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <GithubStatus verification={candidate.github_verification} />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SecurityFlag detected={candidate.prompt_injection_detected} compact />
                      {!candidate.prompt_injection_detected ? (
                        <span className="truncate text-[11px] text-muted">
                          {candidate.skill_gaps.length > 0
                            ? `${candidate.skill_gaps.length} gap${candidate.skill_gaps.length === 1 ? "" : "s"}`
                            : "No gaps"}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-4 py-3" onClick={(event) => event.stopPropagation()}>
                    <StageSelect
                      value={candidate.stage}
                      label={`Stage for ${candidate.display_name}`}
                      disabled={busyId === candidate.candidate_id}
                      onChange={(stage) => onStageChange(candidate, stage)}
                    />
                  </td>
                  <td className="px-2 py-3">
                    <ChevronRight
                      className="h-4 w-4 text-muted transition group-hover:translate-x-0.5 group-hover:text-ink"
                      strokeWidth={1.8}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile cards */}
      <div className="space-y-3 md:hidden">
        {candidates.map((candidate, index) => {
          const gates = gatesSummary(candidate);
          return (
            <article
              key={candidate.candidate_id}
              onClick={() => onOpen(candidate)}
              className="stagger-row panel cursor-pointer p-4 active:bg-canvas"
              style={{ "--row-index": index } as CSSProperties}
            >
              <div className="flex items-start gap-3">
                <Avatar name={candidate.display_name} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <h3 className="truncate text-[13px] font-semibold text-ink">
                      {candidate.display_name}
                    </h3>
                    {candidate.blind_mode && !candidate.identity_revealed ? <BlindBadge /> : null}
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[10.5px] text-muted">
                    {candidate.filename}
                  </p>
                </div>
                <span
                  className={cn(
                    "font-mono text-lg font-semibold tnum leading-none",
                    scoreTextClass(candidate.overall_score),
                  )}
                >
                  {candidate.overall_score}
                </span>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <GithubStatus verification={candidate.github_verification} />
                <SecurityFlag detected={candidate.prompt_injection_detected} compact />
                <span className="chip font-mono tnum">
                  gates {gates.passed}/{gates.total}
                </span>
              </div>

              <div
                className="mt-3 flex items-center justify-between border-t border-line pt-3"
                onClick={(event) => event.stopPropagation()}
              >
                <StageSelect
                  value={candidate.stage}
                  label={`Stage for ${candidate.display_name}`}
                  disabled={busyId === candidate.candidate_id}
                  onChange={(stage) => onStageChange(candidate, stage)}
                />
                <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-accent">
                  Open
                  <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
                </span>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
