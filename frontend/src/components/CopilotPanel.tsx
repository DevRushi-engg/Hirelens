import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, CheckCircle2, Sparkles, Wand2 } from "lucide-react";
import { api } from "../api";
import { SlideOver } from "./SlideOver";
import { cn } from "../lib/format";

interface CopilotPanelProps {
  open: boolean;
  jobId: string;
  jobTitle: string;
  onClose: () => void;
  onCandidatesUpdated: () => void;
  onError: (message: string) => void;
}

interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
  actions?: string[];
}

const STARTERS = [
  "Compare the top 2 candidates",
  "Summarize skill gaps across all applicants",
  "Move the highest-scoring Review candidate to Shortlisted",
];

export function CopilotPanel({
  open,
  jobId,
  jobTitle,
  onClose,
  onCandidatesUpdated,
  onError,
}: CopilotPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const counter = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setMessages([]);
      setInput("");
      setSending(false);
    }
  }, [open]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, sending]);

  const send = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    counter.current += 1;
    const userMessage: ChatMessage = { id: counter.current, role: "user", text: trimmed };
    setMessages((current) => [...current, userMessage]);
    setInput("");
    setSending(true);

    try {
      const response = await api.copilot(jobId, trimmed);
      counter.current += 1;
      setMessages((current) => [
        ...current,
        {
          id: counter.current,
          role: "assistant",
          text: response.reply,
          actions: response.actions_taken,
        },
      ]);
      if (response.updated_candidate_ids.length > 0) onCandidatesUpdated();
    } catch (error) {
      onError(error instanceof Error ? error.message : "The copilot could not answer.");
      counter.current += 1;
      setMessages((current) => [
        ...current,
        {
          id: counter.current,
          role: "assistant",
          text: "I could not complete that request. Check the API status and try again.",
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send(input);
    }
  };

  return (
    <SlideOver
      open={open}
      onClose={onClose}
      eyebrow={jobTitle}
      title="Recruiter Copilot"
      widthClass="sm:max-w-[520px]"
      footer={
        <div>
          <div className="flex items-end gap-2 rounded-xl border border-line bg-white p-2 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15">
            <textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={onKeyDown}
              rows={1}
              placeholder="Ask about candidates, gaps or next actions..."
              aria-label="Message the recruiter copilot"
              className="max-h-32 min-h-[38px] flex-1 resize-none bg-transparent px-2 py-2 text-[13px] text-ink placeholder:text-muted focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void send(input)}
              disabled={sending || !input.trim()}
              aria-label="Send message"
              className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-white transition hover:bg-zinc-800 disabled:opacity-40"
            >
              <ArrowUp className="h-4 w-4" strokeWidth={2.2} />
            </button>
          </div>
          <p className="mt-1.5 text-center text-[10px] text-muted">
            Enter to send · Shift+Enter for a new line · actions persist to storage
          </p>
        </div>
      }
    >
      <div ref={scrollRef} className="flex h-full flex-col overflow-y-auto px-5 py-5 sm:px-6">
        {messages.length === 0 ? (
          <div className="animate-fade-in">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-canvas text-ink">
              <Sparkles className="h-4 w-4" strokeWidth={1.8} />
            </div>
            <h3 className="mt-3 text-[15px] font-semibold text-ink">What should we do next?</h3>
            <p className="mt-1 text-[12.5px] leading-relaxed text-body">
              I can read this job's live candidate data. I never invent candidates, and I only change a
              stage when you explicitly ask.
            </p>
            <div className="mt-4 space-y-1.5">
              {STARTERS.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => void send(starter)}
                  className="group flex w-full items-center gap-2 rounded-lg border border-line bg-white px-3 py-2.5 text-left text-[12.5px] font-medium text-body transition hover:border-zinc-300 hover:bg-canvas hover:text-ink"
                >
                  <Wand2 className="h-3.5 w-3.5 shrink-0 text-muted group-hover:text-accent" strokeWidth={1.9} />
                  {starter}
                </button>
              ))}
            </div>
            <div className="mt-5 border-t border-line pt-3">
              <p className="text-[10.5px] leading-relaxed text-muted">
                The copilot uses the same storage as the UI. Stage moves it performs refresh the table
                immediately and survive a container restart.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {messages.map((message) =>
              message.role === "user" ? (
                <div key={message.id} className="flex justify-end">
                  <div className="max-w-[85%] animate-fade-in rounded-xl rounded-br-md bg-primary px-3.5 py-2.5 text-[12.5px] leading-relaxed text-white">
                    {message.text}
                  </div>
                </div>
              ) : (
                <div key={message.id} className="flex gap-2.5">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink">
                    <Sparkles className="h-3 w-3" strokeWidth={2} />
                  </span>
                  <div className="min-w-0 animate-fade-in">
                    <div className="whitespace-pre-wrap rounded-xl rounded-tl-md border border-line bg-white px-3.5 py-2.5 text-[12.5px] leading-relaxed text-ink">
                      {message.text}
                    </div>
                    {message.actions && message.actions.length > 0 ? (
                      <ul className="mt-2 space-y-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
                        {message.actions.map((action) => (
                          <li key={action} className="flex items-start gap-1.5 text-[11px] font-medium text-emerald-800">
                            <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" strokeWidth={2} />
                            {action}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </div>
              ),
            )}

            {sending ? (
              <div className="flex gap-2.5">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink">
                  <Sparkles className="h-3 w-3" strokeWidth={2} />
                </span>
                <div className="flex items-center gap-1 rounded-xl rounded-tl-md border border-line bg-white px-3.5 py-3">
                  {[0, 1, 2].map((dot) => (
                    <span
                      key={dot}
                      className={cn("h-1.5 w-1.5 animate-dot-pulse rounded-full bg-zinc-400")}
                      style={{ animationDelay: `${dot * 160}ms` }}
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </SlideOver>
  );
}
