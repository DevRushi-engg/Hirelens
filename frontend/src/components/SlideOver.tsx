import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "../lib/format";

interface SlideOverProps {
  open: boolean;
  onClose: () => void;
  title: string;
  eyebrow?: string;
  children: ReactNode;
  footer?: ReactNode;
  widthClass?: string;
}

/**
 * Right-hand drawer used for candidate inspection and the recruiter Copilot.
 * Full width on phones, fixed width on desktop.
 */
export function SlideOver({
  open,
  onClose,
  title,
  eyebrow,
  children,
  footer,
  widthClass = "sm:max-w-[660px]",
}: SlideOverProps) {
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    panelRef.current?.focus();
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex justify-end">
      <div
        className="absolute inset-0 animate-fade-backdrop bg-ink/25"
        onClick={onClose}
        aria-hidden="true"
      />
      <section
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn(
          "relative flex h-full w-full animate-slide-in flex-col border-l border-line bg-surface shadow-panel focus:outline-none",
          widthClass,
        )}
      >
        <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 sm:px-6">
          <div className="min-w-0">
            {eyebrow ? (
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
                {eyebrow}
              </p>
            ) : null}
            <h2 className="truncate text-[17px] font-semibold tracking-[-0.01em] text-ink">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="btn-ghost -mr-1.5 shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto">{children}</div>

        {footer ? <div className="border-t border-line bg-white px-5 py-4 sm:px-6">{footer}</div> : null}
      </section>
    </div>,
    document.body,
  );
}
