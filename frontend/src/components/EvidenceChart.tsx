import { Bar, BarChart, Cell, ResponsiveContainer, XAxis, YAxis } from "recharts";
import type { Dimension, EvidenceItem } from "../types";

const SHORT_LABEL: Record<Dimension, string> = {
  technical_skills: "Technical",
  experience_depth: "Experience",
  project_impact: "Impact",
  role_alignment: "Alignment",
};

const COLORS: Record<string, string> = {
  technical_skills: "#2563EB",
  experience_depth: "#0F172A",
  project_impact: "#059669",
  role_alignment: "#64748B",
};

/**
 * Horizontal dimension bars. Recharts gives us accessible, animated rendering
 * without the chart-junk that makes AI dashboards look templated.
 */
export function EvidenceChart({ evidence }: { evidence: EvidenceItem[] }) {
  const data = evidence.map((item) => ({
    name: SHORT_LABEL[item.dimension],
    score: item.score,
    dimension: item.dimension,
  }));

  return (
    <div className="h-[168px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 18, bottom: 4, left: 0 }}>
          <XAxis type="number" domain={[0, 100]} hide />
          <YAxis
            type="category"
            dataKey="name"
            width={82}
            axisLine={false}
            tickLine={false}
            tick={{ fill: "#475569", fontSize: 11, fontFamily: "Inter" }}
          />
          <Bar dataKey="score" barSize={10} radius={[0, 5, 5, 0]} isAnimationActive>
            {data.map((entry) => (
              <Cell key={entry.dimension} fill={COLORS[entry.dimension] ?? "#94A3B8"} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
