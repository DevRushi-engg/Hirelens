import { useState, type FormEvent } from "react";
import { Lock } from "lucide-react";
import { ApiError, api } from "../api";

interface LoginPageProps {
  onSuccess: () => void;
}

export default function LoginPage({ onSuccess }: LoginPageProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password || busy) return;

    setBusy(true);
    setError(null);
    try {
      await api.login(password);
      onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to sign in. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-[400px]">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-[7px] bg-primary text-sm font-bold tracking-tight text-white">
            S
          </span>
          <span className="text-[16px] font-semibold tracking-[-0.015em] text-ink">
            ShortlistOS
          </span>
        </div>

        <div className="panel p-6 sm:p-7">
          <span className="mb-4 flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-zinc-50 text-body">
            <Lock className="h-4 w-4" strokeWidth={2} />
          </span>

          <h1 className="text-xl font-semibold tracking-[-0.02em] text-ink">Sign in</h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
            Recruiter access. Candidate records stay hidden until you authenticate.
          </p>

          <form className="mt-6" onSubmit={handleSubmit}>
            <label className="label" htmlFor="password">
              Password
            </label>
            <input
              id="password"
              type="password"
              className="input"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              autoFocus
              disabled={busy}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "login-error" : undefined}
            />
            {error ? (
              <p id="login-error" className="error-text" role="alert">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              className="btn-primary mt-5 w-full"
              disabled={!password || busy}
            >
              {busy ? "Signing in…" : "Continue"}
            </button>
          </form>
        </div>

        <p className="mt-4 text-center text-[11px] leading-relaxed text-muted">
          Protected workspace · sessions expire automatically
        </p>
      </div>
    </div>
  );
}
