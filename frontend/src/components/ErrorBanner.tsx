import { AlertTriangle, RefreshCw } from "lucide-react";

interface ErrorBannerProps {
  message: string;
  title?: string;
  onRetry?: () => void;
}

export function ErrorBanner({ message, title = "Something went wrong", onRetry }: ErrorBannerProps) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" strokeWidth={1.75} />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold text-rose-800">{title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-rose-700">{message}</p>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-100"
        >
          <RefreshCw className="h-3 w-3" strokeWidth={2} />
          Retry
        </button>
      ) : null}
    </div>
  );
}
