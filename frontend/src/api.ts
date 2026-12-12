import type {
  AuthStatus,
  Candidate,
  CandidatePatch,
  CopilotResponse,
  HealthResponse,
  Job,
  JobCreate,
  Stage,
} from "./types";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function readError(response: Response): Promise<string> {
  try {
    const data = await response.json();
    const detail = data?.detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      return detail
        .map((entry) => (typeof entry?.msg === "string" ? entry.msg : JSON.stringify(entry)))
        .join("; ");
    }
    return response.statusText || `Request failed with status ${response.status}`;
  } catch {
    return response.statusText || `Request failed with status ${response.status}`;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError(0, "Cannot reach the ShortlistOS API. Is the backend running?");
  }

  if (!response.ok) {
    if (response.status === 401 && !path.startsWith("/auth/login")) {
      window.dispatchEvent(new Event("shortlistos:unauthorized"));
    }
    throw new ApiError(response.status, await readError(response));
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export const api = {
  health(): Promise<HealthResponse> {
    return request<HealthResponse>("/health");
  },

  login(password: string): Promise<AuthStatus> {
    return request<AuthStatus>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    });
  },

  logout(): Promise<AuthStatus> {
    return request<AuthStatus>("/auth/logout", { method: "POST" });
  },

  me(): Promise<AuthStatus> {
    return request<AuthStatus>("/auth/me");
  },

  listJobs(): Promise<Job[]> {
    return request<Job[]>("/api/jobs");
  },

  createJob(payload: JobCreate): Promise<Job> {
    return request<Job>("/api/jobs", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  seedSampleJob(): Promise<Job> {
    return request<Job>("/api/jobs/seed-sample", { method: "POST" });
  },

  getJob(jobId: string): Promise<Job> {
    return request<Job>(`/api/jobs/${jobId}`);
  },

  deleteJob(jobId: string): Promise<void> {
    return request<void>(`/api/jobs/${jobId}`, { method: "DELETE" });
  },

  listCandidates(jobId: string, stage?: Stage): Promise<Candidate[]> {
    const query = stage ? `?stage=${stage}` : "";
    return request<Candidate[]>(`/api/jobs/${jobId}/candidates${query}`);
  },

  screen(jobId: string, files: File[], blindMode: boolean): Promise<Candidate[]> {
    const form = new FormData();
    for (const file of files) form.append("files", file);
    form.append("blind_mode", blindMode ? "true" : "false");
    return request<Candidate[]>(`/api/jobs/${jobId}/screen`, {
      method: "POST",
      body: form,
    });
  },

  seedCandidates(jobId: string, blindMode: boolean): Promise<Candidate[]> {
    return request<Candidate[]>(
      `/api/jobs/${jobId}/seed-candidates?blind_mode=${blindMode ? "true" : "false"}`,
      { method: "POST" },
    );
  },

  patchCandidate(jobId: string, candidateId: string, patch: CandidatePatch): Promise<Candidate> {
    return request<Candidate>(`/api/jobs/${jobId}/candidates/${candidateId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  copilot(jobId: string, message: string): Promise<CopilotResponse> {
    return request<CopilotResponse>(`/api/jobs/${jobId}/copilot`, {
      method: "POST",
      body: JSON.stringify({ message }),
    });
  },

  inviteUrl(jobId: string, candidateId: string): string {
    return `/api/jobs/${jobId}/candidates/${candidateId}/invite.ics`;
  },

  exportUrl(jobId: string): string {
    return `/api/jobs/${jobId}/export.csv`;
  },
};
