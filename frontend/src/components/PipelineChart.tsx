import { Cell, Pie, PieChart, ResponsiveContainer } from "recharts";
import type { Candidate } from "../types";

const SEGMENTS = [
  { key: "SHORTLISTED", label: "Shortlisted", color: "#059669" },
  { key: "REVIEW", label: "Review", color: "#D97706" },
  { key: "REJECTED", label: "Rejected", color: "#E11D48" },
] as const;

export function PipelineChart({ candidates }: { candidates: Candidate[] }) {
  const total = candidates.length;
  const data = SEGMENTS.map((segment) => ({
    name: segment.label,
    value: candidates.filter((candidate) => candidate.stage === segment.key).length,
    color: segment.color,
  })).filter((entry) => entry.value > 0);

  if (total === 0) {
    return (
      <div className="flex h-[112px] w-[112px] items-center justify-center rounded-full border border-dashed border-line">
        <span className="font-mono text-[11px] text-muted">no data</span>
      </div>
    );
  }

  return (
    <div className="relative h-[112px] w-[112px]">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            dataKey="value"
            innerRadius={38}
            outerRadius={54}
            paddingAngle={data.length > 1 ? 2 : 0}
            stroke="#FFFFFF"
            strokeWidth={2}
            isAnimationActive
          >
            {data.map((entry) => (
              <Cell key={entry.name} fill={entry.color} />
            ))}
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-mono text-lg font-semibold tnum leading-none text-ink">{total}</span>
        <span className="mt-1 text-[9px] font-medium uppercase tracking-[0.12em] text-muted">total</span>
      </div>
    </div>
  );
}
