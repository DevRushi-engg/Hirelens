import { useEffect, useState } from "react";
import { Route, Routes } from "react-router-dom";
import { api } from "./api";
import { Layout } from "./components/Layout";
import JobDetailPage from "./pages/JobDetailPage";
import JobsPage from "./pages/JobsPage";
import LoginPage from "./pages/LoginPage";
import NotFoundPage from "./pages/NotFoundPage";

type AuthState = "checking" | "authenticated" | "anonymous";

export default function App() {
  const [auth, setAuth] = useState<AuthState>("checking");

  useEffect(() => {
    let cancelled = false;
    api
      .me()
      .then(() => {
        if (!cancelled) setAuth("authenticated");
      })
      .catch(() => {
        if (!cancelled) setAuth("anonymous");
      });

    const onUnauthorized = () => setAuth("anonymous");
    window.addEventListener("shortlistos:unauthorized", onUnauthorized);
    return () => {
      cancelled = true;
      window.removeEventListener("shortlistos:unauthorized", onUnauthorized);
    };
  }, []);

  async function handleLogout() {
    try {
      await api.logout();
    } finally {
      setAuth("anonymous");
    }
  }

  if (auth === "checking") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-[7px] bg-primary text-sm font-bold tracking-tight text-white">
            S
          </span>
          <span className="text-[15px] font-semibold tracking-[-0.015em] text-ink">
            ShortlistOS
          </span>
        </div>
      </div>
    );
  }

  if (auth === "anonymous") {
    return <LoginPage onSuccess={() => setAuth("authenticated")} />;
  }

  return (
    <Layout onLogout={handleLogout}>
      <Routes>
        <Route path="/" element={<JobsPage />} />
        <Route path="/jobs/:jobId" element={<JobDetailPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Layout>
  );
}
