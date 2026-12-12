// Types mirror backend/models.py exactly. Do not rename fields.

export type Stage = "SHORTLISTED" | "REVIEW" | "REJECTED";

export type Dimension =
  | "technical_skills"
  | "experience_depth"
  | "project_impact"
  | "role_alignment";

export type QuestionCategory = "technical" | "gap_probe" | "behavioral";

export interface JobCreate {
  title: string;
  department: string;
  location: string;
  description: string;
  must_have_skills: string[];
  nice_to_have_skills: string[];
  min_years_experience: number;
  shortlist_threshold: number;
}

export interface Job extends JobCreate {
  job_id: string;
  created_at: string;
  candidate_count: number;
  shortlisted_count: number;
}

export interface EvidenceItem {
  dimension: Dimension;
  score: number;
  reasoning: string;
  verbatim_quote: string;
}

export interface GateResult {
  constraint: string;
  passed: boolean;
  evidence: string;
}

export interface GithubRepo {
  name: string;
  html_url: string;
  description: string;
  language: string;
  stars: number;
  updated_at: string;
}

export interface GithubVerification {
  username: string | null;
  verified: boolean;
  public_repos: number;
  top_languages: string[];
  recent_repos: GithubRepo[];
  verdict: string;
}

export interface InterviewQuestion {
  category: QuestionCategory;
  question: string;
  target_gap: string;
  strong_answer_signal: string;
}

export interface Candidate {
  candidate_id: string;
  job_id: string;
  created_at: string;
  display_name: string;
  real_name: string;
  email: string;
  github_username: string | null;
  blind_mode: boolean;
  identity_revealed: boolean;
  s3_key: string;
  filename: string;
  stage: Stage;
  overall_score: number;
  summary: string;
  prompt_injection_detected: boolean;
  prompt_injection_snippet: string | null;
  hard_gates: GateResult[];
  evidence_scores: EvidenceItem[];
  github_verification: GithubVerification;
  skill_gaps: string[];
  interview_kit: InterviewQuestion[];
  outreach_subject: string;
  outreach_body: string;
}

export interface CandidatePatch {
  stage?: Stage;
  identity_revealed?: boolean;
  outreach_subject?: string;
  outreach_body?: string;
}

export interface CopilotResponse {
  reply: string;
  actions_taken: string[];
  updated_candidate_ids: string[];
}

export interface HealthResponse {
  status: string;
  storage_mode: "local" | "aws";
  gemini_configured: boolean;
  model: string;
}

export interface AuthStatus {
  authenticated: boolean;
}

export const STAGES: Stage[] = ["SHORTLISTED", "REVIEW", "REJECTED"];
