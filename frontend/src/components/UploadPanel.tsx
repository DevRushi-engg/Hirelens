import { useRef, useState, type DragEvent } from "react";
import { FileText, Lock, Upload, X } from "lucide-react";
import { api } from "../api";
import type { Candidate } from "../types";
import { Modal } from "./Modal";

interface UploadPanelProps {
  open: boolean;
  jobId: string;
  onClose: () => void;
  onScreened: (candidates: Candidate[]) => void;
  onError: (message: string) => void;
}

const MAX_FILES = 20;
const MAX_BYTES = 10 * 1024 * 1024;

function prettySize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UploadPanel({ open, jobId, onClose, onScreened, onError }: UploadPanelProps) {
  const [files, setFiles] = useState<File[]>([]);
  const [blindMode, setBlindMode] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [validation, setValidation] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const addFiles = (incoming: FileList | File[]) => {
    setValidation(null);
    const accepted: File[] = [];
    for (const file of Array.from(incoming)) {
      if (!file.name.toLowerCase().endsWith(".pdf")) {
        setValidation(`"${file.name}" is not a PDF. Only PDF resumes are accepted.`);
        continue;
      }
      if (file.size > MAX_BYTES) {
        setValidation(`"${file.name}" is larger than 10 MB.`);
        continue;
      }
      if (!files.some((existing) => existing.name === file.name && existing.size === file.size)) {
        accepted.push(file);
      }
    }
    const next = [...files, ...accepted].slice(0, MAX_FILES);
    if (files.length + accepted.length > MAX_FILES) {
      setValidation(`Screen at most ${MAX_FILES} resumes at once.`);
    }
    setFiles(next);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (event.dataTransfer.files.length > 0) addFiles(event.dataTransfer.files);
  };

  const close = () => {
    if (busy) return;
    setFiles([]);
    setValidation(null);
    onClose();
  };

  const submit = async () => {
    if (files.length === 0) {
      setValidation("Add at least one PDF resume.");
      return;
    }
    setBusy(true);
    try {
      const screened = await api.screen(jobId, files, blindMode);
      onScreened(screened);
      setFiles([]);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Screening failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Screen resumes"
      description="Upload PDFs and the agents will gate, score and verify each candidate. Nothing is shortlisted below your threshold."
      size="lg"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn-primary" onClick={() => void submit()} disabled={busy || files.length === 0}>
            <Upload className="h-4 w-4" strokeWidth={2} />
            {busy ? "Screening..." : `Screen ${files.length || ""} resume${files.length === 1 ? "" : "s"}`.replace("  ", " ")}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-9 text-center transition ${
            dragging ? "border-accent bg-blue-50/60" : "border-zinc-300 bg-canvas/60"
          }`}
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-white text-ink shadow-xs">
            <Upload className="h-4 w-4" strokeWidth={1.8} />
          </div>
          <p className="mt-3 text-sm font-medium text-ink">
            Drop PDF resumes here, or{" "}
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="font-semibold text-accent underline decoration-accent/30 underline-offset-2 hover:decoration-accent"
            >
              browse files
            </button>
          </p>
          <p className="mt-1 text-xs text-muted">PDF only · up to 20 files · 10 MB each</p>
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            className="sr-only"
            onChange={(event) => {
              if (event.target.files) addFiles(event.target.files);
              event.target.value = "";
            }}
          />
        </div>

        {files.length > 0 ? (
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-white">
            {files.map((file) => (
              <li key={`${file.name}-${file.size}`} className="flex items-center gap-3 px-3 py-2.5">
                <FileText className="h-4 w-4 shrink-0 text-muted" strokeWidth={1.7} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-ink">{file.name}</p>
                  <p className="font-mono text-[10px] tnum text-muted">{prettySize(file.size)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setFiles(files.filter((entry) => entry !== file))}
                  aria-label={`Remove ${file.name}`}
                  className="rounded p-1 text-muted transition hover:bg-zinc-100 hover:text-ink"
                  disabled={busy}
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2} />
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line bg-canvas/60 px-4 py-3">
          <input
            type="checkbox"
            checked={blindMode}
            onChange={(event) => setBlindMode(event.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-zinc-300 accent-[#18181B]"
            disabled={busy}
          />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
              <Lock className="h-3.5 w-3.5 text-muted" strokeWidth={1.9} />
              Blind screening
            </span>
            <span className="mt-0.5 block text-xs leading-relaxed text-body">
              Names, emails, phone numbers and LinkedIn are redacted before evaluation. Identity can be
              revealed later from the candidate drawer.
            </span>
          </span>
        </label>

        {busy ? (
          <p className="flex items-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-700">
            <span className="h-1.5 w-1.5 animate-dot-pulse rounded-full bg-blue-600" />
            Agents are running intake, gates, scoring and GitHub verification. This can take a few seconds per resume.
          </p>
        ) : null}

        {validation ? (
          <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {validation}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
