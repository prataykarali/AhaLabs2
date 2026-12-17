import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  DollarSign,
  Layers,
  Loader2,
  Paperclip,
  Sparkles,
  Terminal,
  Calendar,
} from 'lucide-react';
import type { ByokKeys, NextWorkCatalogItem, RoadmapPlanMode } from '../shared/types';
import { ClientApiError, apiPostJson, uploadAndExtractFile } from '../lib/apiClient';
import { NEXTWORK_CATALOG_ITEMS } from '../data/demoPresets';
import { OWL_TUTOR_IMAGE } from './PreppingScreen';

interface ArchitectQuestion {
  id: string;
  prompt: string;
  options: string[];
}

interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
  thoughtProcess?: string;
}

interface RoadmapSplitBuilderProps {
  initialTopic: string;
  planMode: RoadmapPlanMode;
  initialAttachmentText?: string;
  byok: ByokKeys;
  isGeneratingPlan: boolean;
  errorNotice?: string | null;
  onCancel: () => void;
  onOpenCatalogItem: (item: NextWorkCatalogItem) => void;
  onGenerateFinalPlan: (params: {
    goal: string;
    planMode: RoadmapPlanMode;
    skillLevel: string;
    attachmentText?: string;
  }) => Promise<void>;
  onByokNeeded: (err: ClientApiError, retry: () => void) => void;
}

const LIVE_BUILD_STEPS = [
  'Analyzing your topic, experience level & shipping goal',
  'Fetching live YouTube walkthroughs, official docs & study guides',
  'Architecting projects, weekly milestones & daily pacing limits',
  'Composing 30-Second Summary, coding tasks & VS Code MCP starter kit',
];

export function RoadmapSplitBuilder({
  initialTopic,
  planMode: initialPlanMode,
  initialAttachmentText,
  byok,
  isGeneratingPlan,
  errorNotice,
  onCancel,
  onOpenCatalogItem,
  onGenerateFinalPlan,
  onByokNeeded,
}: RoadmapSplitBuilderProps) {
  const [planMode, setPlanMode] = useState<RoadmapPlanMode>(initialPlanMode);
  const [turns, setTurns] = useState<ChatTurn[]>([{ role: 'user', content: initialTopic }]);
  const [questions, setQuestions] = useState<ArchitectQuestion[]>([]);
  const [activeQIndex, setActiveQIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [customAnswer, setCustomAnswer] = useState('');
  const [messageInput, setMessageInput] = useState('');
  const [attachmentText, setAttachmentText] = useState<string | undefined>(initialAttachmentText);
  const [expandedThoughts, setExpandedThoughts] = useState<Record<number, boolean>>({});
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [buildStage, setBuildStage] = useState(0);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const initializedRef = useRef(false);

  // Advance live streaming construction stages on the right while AI talks on the left!
  useEffect(() => {
    if (!isGeneratingPlan) {
      setBuildStage(0);
      return;
    }
    setBuildStage(0);
    const t1 = window.setTimeout(() => setBuildStage(1), 1500);
    const t2 = window.setTimeout(() => setBuildStage(2), 3400);
    const t3 = window.setTimeout(() => setBuildStage(3), 5600);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [isGeneratingPlan]);

  const askArchitect = async (history: ChatTurn[]) => {
    setChatBusy(true);
    setChatError(null);
    const run = async () => {
      try {
        const res = await apiPostJson<{
          thoughtProcess?: string;
          assistantReply: string;
          readyToDraft?: boolean;
          questions?: ArchitectQuestion[];
        }>(
          '/api/roadmap/create-chat',
          {
            topic: initialTopic,
            planMode,
            messages: history.map((t) => ({ role: t.role, content: t.content })),
            attachmentText,
          },
          byok
        );
        setTurns((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: res.assistantReply,
            thoughtProcess: res.thoughtProcess,
          },
        ]);
        if (Array.isArray(res.questions) && res.questions.length > 0) {
          setQuestions(res.questions);
          setActiveQIndex(0);
        }
      } catch (err) {
        if (err instanceof ClientApiError && err.isByokRecoverable) {
          if (history.length <= 1) {
            setTurns((prev) => [
              ...prev,
              {
                role: 'assistant',
                thoughtProcess: 'Structuring clarifying questions and matching starter tracks.',
                content: `Let's tailor your ${
                  planMode === 'single_project'
                    ? 'Single Side Project'
                    : planMode === 'course_x_project'
                      ? 'Course × Project Roadmap'
                      : 'Multi-Project Roadmap'
                }. Answer the quick prompts below or click Build My Roadmap anytime.`,
              },
            ]);
            setQuestions([
              {
                id: 'q1',
                prompt: 'What is your current experience level with this topic?',
                options: ['Brand new beginner', 'Know the basics', 'Built small apps', 'Experienced engineer'],
              },
              {
                id: 'q2',
                prompt: 'How do you prefer to learn & build?',
                options: ['Hands-on coding + video walkthroughs', 'Concept-first lectures + diagrams', 'Fast production sprint'],
              },
              {
                id: 'q3',
                prompt: 'What final outcome do you want to ship?',
                options: ['Deployed web app + GitHub repo', 'Study portfolio + VS Code kit', 'Exam mastery + reference build'],
              },
            ]);
            setActiveQIndex(0);
          } else {
            onByokNeeded(err, () => void run());
          }
        } else {
          setChatError(err instanceof Error ? err.message : 'Unable to reach Roadmap Architect.');
        }
      } finally {
        setChatBusy(false);
      }
    };
    await run();
  };

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    void askArchitect([{ role: 'user', content: initialTopic }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentQuestion = questions[activeQIndex];

  const handleSelectOption = (optionText: string) => {
    if (!currentQuestion) return;
    const nextAnswers = { ...answers, [currentQuestion.id]: optionText };
    setAnswers(nextAnswers);
    if (activeQIndex + 1 < questions.length) {
      setActiveQIndex(activeQIndex + 1);
      setCustomAnswer('');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageInput.trim() || chatBusy) return;
    const nextTurns: ChatTurn[] = [...turns, { role: 'user', content: messageInput.trim() }];
    setTurns(nextTurns);
    setMessageInput('');
    await askArchitect(nextTurns);
  };

  const handleAttachFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const extracted = await uploadAndExtractFile(file, byok);
      setAttachmentText((prev) => `${prev ? `${prev}\n` : ''}${extracted.extractedText}`);
      setTurns((prev) => [
        ...prev,
        { role: 'user', content: `Attached reference: ${extracted.fileName}` },
      ]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Attachment could not be processed.');
    } finally {
      e.target.value = '';
    }
  };

  const handleBuildNow = async () => {
    const answerContext = Object.entries(answers)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' | ');
    const fullGoal = answerContext ? `${initialTopic} (${answerContext})` : initialTopic;
    await onGenerateFinalPlan({
      goal: fullGoal,
      planMode,
      skillLevel: answers.q1 || 'Intermediate Builder',
      attachmentText,
    });
  };

  const modeLabel =
    planMode === 'single_project'
      ? 'Side Project'
      : planMode === 'course_x_project'
        ? 'Course × Project Roadmap'
        : 'Multi-Project Roadmap';

  const plannedProjectCount = planMode === 'single_project' ? 1 : 3;

  return (
    <div
      data-testid="nextwork-split-builder"
      className="min-h-[calc(100vh-4rem)] relative z-10 text-[var(--text-ink)] flex flex-col lg:flex-row"
    >
      {/* LEFT PANE (~36%): NextWork.ai Sticky AI Talking & Live Processing Column */}
      <aside className="w-full lg:w-[36%] xl:w-[34%] lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] border-b lg:border-b-0 lg:border-r border-[var(--hairline)] bg-[var(--bg-surface)] flex flex-col justify-between p-5">
        <div className="space-y-4 overflow-y-auto pr-1 flex-1">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-ink)]"
            >
              <ArrowLeft className="w-4 h-4" />
              Library
            </button>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              {(['single_project', 'course_x_project', 'multi_project'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  disabled={isGeneratingPlan}
                  onClick={() => setPlanMode(m)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    planMode === m
                      ? 'bg-[var(--accent-gold)] text-[#2c2119]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                  }`}
                >
                  {m === 'single_project' ? 'Project' : m === 'course_x_project' ? 'Course × Proj' : 'Roadmap'}
                </button>
              ))}
            </div>
          </div>

          {/* Owl Architect Header */}
          <div className="flex items-center gap-3">
            <img
              src={OWL_TUTOR_IMAGE}
              alt="Owl Roadmap Architect"
              className="w-11 h-11 rounded-2xl object-cover border border-[var(--accent-gold)] shrink-0 shadow-sm"
            />
            <div>
              <h2 className="font-display text-lg font-bold leading-tight">
                {isGeneratingPlan ? 'Building your page live…' : 'AI Roadmap Architect'}
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {isGeneratingPlan ? 'Streaming projects & milestones to the right →' : 'Talk with AI on the left · Preview on the right'}
              </p>
            </div>
          </div>

          {/* Live AI Processing Stream when Generating */}
          {isGeneratingPlan ? (
            <div data-testid="live-ai-build-stream" className="space-y-3 pt-1">
              <div className="rounded-2xl p-4 bg-[var(--bg-elevated)] border border-[var(--accent-gold)]/55 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[var(--accent-gold)]">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Architecting “{initialTopic}”</span>
                </div>
                <p className="text-xs text-[var(--text-ink)] opacity-90 leading-relaxed">
                  I’m constructing your {modeLabel} live on the right — pulling real YouTube walkthroughs, official docs, hands-on coding tasks, and your VS Code starter kit.
                </p>
              </div>

              <ol className="space-y-2">
                {LIVE_BUILD_STEPS.map((label, idx) => {
                  const done = idx < buildStage;
                  const active = idx === buildStage;
                  return (
                    <li
                      key={label}
                      className={`flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border text-xs transition-all ${
                        active
                          ? 'bg-[var(--bg-elevated)] border-[var(--accent-gold)]/70 text-[var(--text-ink)] font-semibold'
                          : done
                            ? 'bg-[var(--bg-input)] border-[var(--accent-emerald)]/45 text-[var(--text-ink)]'
                            : 'bg-[var(--bg-input)]/50 border-[var(--border-subtle)] text-[var(--text-muted)] opacity-65'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 text-[10px] font-bold ${
                          done
                            ? 'bg-[var(--accent-emerald)] text-[#1a1630]'
                            : active
                              ? 'bg-[var(--accent-gold)] text-[#2c2119]'
                              : 'bg-[var(--bg-surface)] text-[var(--text-muted)]'
                        }`}
                      >
                        {done ? <Check className="w-3 h-3" /> : active ? <Loader2 className="w-3 h-3 animate-spin" /> : idx + 1}
                      </span>
                      <span className="leading-snug">{label}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : (
            <>
              {/* Conversation Stream */}
              <div className="space-y-3">
                {turns.map((turn, idx) => (
                  <div key={idx} className={turn.role === 'user' ? 'flex justify-end' : 'space-y-2'}>
                    {turn.role === 'user' ? (
                      <div className="max-w-[88%] rounded-2xl px-4 py-2.5 bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs sm:text-sm text-[var(--text-ink)]">
                        {turn.content}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {turn.thoughtProcess && (
                          <button
                            type="button"
                            onClick={() => setExpandedThoughts((p) => ({ ...p, [idx]: !p[idx] }))}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-gold)] hover:underline"
                          >
                            AI Processing Notes
                            {expandedThoughts[idx] ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                          </button>
                        )}
                        {turn.thoughtProcess && expandedThoughts[idx] && (
                          <p className="text-xs text-[var(--text-muted)] space-input rounded-xl p-3">
                            {turn.thoughtProcess}
                          </p>
                        )}
                        <p className="text-xs sm:text-sm text-[var(--text-ink)] opacity-90 leading-relaxed">{turn.content}</p>
                      </div>
                    )}
                  </div>
                ))}
                {chatBusy && (
                  <p className="text-xs text-[var(--text-muted)] flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-gold)]" />
                    AI Architect is thinking &amp; tailoring questions…
                  </p>
                )}
                {chatError && <p className="text-xs text-[var(--accent-coral)]">{chatError}</p>}
              </div>

              {/* Interactive Clarifying Prompt Card */}
              {currentQuestion && (
                <div className="rounded-2xl p-4 bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs font-semibold text-[var(--text-ink)]">
                      {activeQIndex + 1}. {currentQuestion.prompt}
                    </p>
                    <div className="flex items-center gap-1 text-[11px] font-mono-tabular text-[var(--text-muted)] shrink-0">
                      <button
                        type="button"
                        onClick={() => setActiveQIndex((i) => Math.max(0, i - 1))}
                        disabled={activeQIndex === 0}
                        className="p-1 rounded hover:bg-[var(--hover-row)] disabled:opacity-40"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <span>
                        {activeQIndex + 1}/{questions.length}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveQIndex((i) => Math.min(questions.length - 1, i + 1))}
                        disabled={activeQIndex >= questions.length - 1}
                        className="p-1 rounded hover:bg-[var(--hover-row)] disabled:opacity-40"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    {currentQuestion.options.map((opt, oIdx) => {
                      const chosen = answers[currentQuestion.id] === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => handleSelectOption(opt)}
                          className={`w-full text-left px-3 py-2 rounded-xl border text-xs flex items-center gap-2.5 transition-colors ${
                            chosen
                              ? 'bg-[var(--bg-elevated)] border-[var(--accent-gold)] text-[var(--text-ink)] font-semibold'
                              : 'space-pill-btn opacity-90 hover:opacity-100'
                          }`}
                        >
                          <span className="w-5 h-5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] flex items-center justify-center text-[11px] font-mono-tabular">
                            {oIdx + 1}
                          </span>
                          {opt}
                        </button>
                      );
                    })}

                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={customAnswer}
                        onChange={(e) => setCustomAnswer(e.target.value)}
                        placeholder="Custom preference..."
                        className="flex-1 px-3 py-1.5 rounded-xl space-input text-xs focus:outline-none"
                      />
                      {customAnswer.trim() && (
                        <button
                          type="button"
                          onClick={() => handleSelectOption(customAnswer.trim())}
                          className="px-3 py-1.5 rounded-xl bg-[var(--accent-gold)] text-[#2c2119] text-xs font-bold"
                        >
                          Use
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          activeQIndex + 1 < questions.length
                            ? setActiveQIndex(activeQIndex + 1)
                            : void handleBuildNow()
                        }
                        className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                      >
                        Skip
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Bottom Build CTA + Chat Input */}
        <div className="pt-4 space-y-2.5 border-t border-[var(--border-subtle)] mt-3">
          {errorNotice && (
            <div
              role="alert"
              className="rounded-xl px-3.5 py-2.5 text-xs leading-relaxed"
              style={{
                backgroundColor: 'var(--alert-amber-bg)',
                border: '1px solid var(--alert-amber-border)',
                color: 'var(--alert-amber-text)',
              }}
            >
              {errorNotice}
            </div>
          )}

          <button
            type="button"
            data-testid="nw-generate-final-plan"
            onClick={() => void handleBuildNow()}
            disabled={isGeneratingPlan}
            className="w-full py-3 rounded-2xl bg-[var(--accent-gold)] text-[#2c2119] text-sm font-bold hover:brightness-105 transition-all flex items-center justify-center gap-2 disabled:opacity-60 shadow-md"
          >
            {isGeneratingPlan ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Building Page Live on Right…
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Build {modeLabel} Now
              </>
            )}
          </button>

          <form onSubmit={handleSendMessage} className="flex items-center gap-2 rounded-2xl px-3 py-1.5 space-input">
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md"
              onChange={(e) => void handleAttachFile(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={isGeneratingPlan}
              onClick={() => fileRef.current?.click()}
              aria-label="Attach PDF or syllabus"
              className="p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-ink)] hover:bg-[var(--hover-row)]"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <input
              type="text"
              disabled={isGeneratingPlan}
              value={messageInput}
              onChange={(e) => setMessageInput(e.target.value)}
              placeholder="Ask anything or tweak your roadmap…"
              className="flex-1 bg-transparent text-xs text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!messageInput.trim() || chatBusy || isGeneratingPlan}
              aria-label="Send message"
              className="p-2 rounded-xl space-pill-btn disabled:opacity-40"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </form>
        </div>
      </aside>

      {/* RIGHT PANE (~64%): NextWork.ai Live Page Being Built Right Before Your Eyes! */}
      <section
        data-testid="nextwork-live-page-canvas"
        className="flex-1 px-6 sm:px-10 lg:px-14 py-8 space-y-8 overflow-y-auto"
      >
        {/* Top Live Blueprint Document (Visibly Constructs Section-by-Section!) */}
        <div className="max-w-3xl mx-auto space-y-7">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-semibold text-[var(--text-ink)]">
                {modeLabel}
              </span>
              <span className="text-xs font-mono-tabular text-[var(--accent-gold)] font-semibold">
                {isGeneratingPlan ? '● LIVE CONSTRUCTING PAGE' : '● LIVE BLUEPRINT PREVIEW'}
              </span>
            </div>

            <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight leading-tight text-[var(--text-ink)]">
              {initialTopic}
            </h1>
            <p className="text-sm sm:text-base text-[var(--text-muted)] leading-relaxed">
              {answers.q3
                ? `Goal: ${answers.q3}. Built with live YouTube walkthroughs, verified study docs, and VS Code MCP sync.`
                : `A hands-on ${modeLabel.toLowerCase()} with step-by-step milestones, live video guides, and runnable starter code.`}
            </p>
          </div>

          {/* 2-Row NextWork Metadata Grid */}
          <div className="border-t border-b border-[var(--hairline)] py-5 grid grid-cols-1 sm:grid-cols-3 gap-y-4 gap-x-6 text-xs">
            <div className="flex items-center gap-2.5">
              <Terminal className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              <span className="font-bold uppercase tracking-wider text-[var(--text-ink)]">Difficulty</span>
              <span className="text-[var(--text-muted)]">{answers.q1 || 'Intermediate'}</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Clock className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              <span className="font-bold uppercase tracking-wider text-[var(--text-ink)]">Time</span>
              <span className="text-[var(--text-muted)]">{planMode === 'single_project' ? '55–90 Min' : '3 Weeks · 6h/wk'}</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Calendar className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              <span className="font-bold uppercase tracking-wider text-[var(--text-ink)]">Refreshed</span>
              <span className="text-[var(--text-muted)]">Today (Live)</span>
            </div>
            <div className="flex items-center gap-2.5">
              <DollarSign className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              <span className="font-bold uppercase tracking-wider text-[var(--text-ink)]">Cost</span>
              <span className="text-[var(--text-muted)]">Free</span>
            </div>
            <div className="flex items-center gap-2.5 sm:col-span-2">
              <Layers className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              <span className="font-bold uppercase tracking-wider text-[var(--text-ink)]">Scope</span>
              <span className="text-[var(--text-muted)]">
                {plannedProjectCount === 1
                  ? '1 Focused Side Project · 3 Hands-On Milestones'
                  : `${plannedProjectCount} Progressive Projects · ${plannedProjectCount * 3} Milestones + Portfolio`}
              </span>
            </div>
          </div>

          {/* 30 Second Summary Section (Live Constructing!) */}
          <div className="space-y-3">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-ink)]">
              30 Second Summary
            </h2>
            {isGeneratingPlan ? (
              <div className="space-y-2.5">
                <p className="text-sm text-[var(--text-ink)] opacity-90 leading-relaxed">
                  {buildStage >= 1
                    ? `Synthesizing real tutorials, official docs, and hands-on milestones for "${initialTopic}" tailored to ${answers.q1 || 'your level'}…`
                    : `Drafting the executive summary and core architecture for "${initialTopic}"…`}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                  {Array.from({ length: plannedProjectCount }).map((_, idx) => {
                    const ready = buildStage > idx;
                    return (
                      <div
                        key={idx}
                        className={`rounded-2xl p-4 border transition-all space-y-2 ${
                          ready
                            ? 'bg-[var(--bg-surface)] border-[var(--accent-gold)]/70'
                            : 'bg-[var(--bg-input)]/70 border-[var(--border-subtle)] animate-pulse'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[var(--accent-gold)]">
                          <span>Project 0{idx + 1}</span>
                          {ready ? <Check className="w-3.5 h-3.5 text-[var(--accent-emerald)]" /> : <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        </div>
                        <p className="text-xs font-semibold text-[var(--text-ink)]">
                          {ready
                            ? idx === 0
                              ? 'Core Foundation & Live Setup'
                              : idx === 1
                                ? 'Interactive Build & Architecture'
                                : 'Production Polish & Portfolio Ship'
                            : 'Structuring milestones…'}
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          3 milestones · Live videos · Coding tasks · Whiteboard link
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="text-sm sm:text-base text-[var(--text-muted)] leading-relaxed">
                Answer the quick prompts on the left (or click <strong className="text-[var(--text-ink)]">Build {modeLabel} Now</strong>) and watch this document populate live with {plannedProjectCount === 1 ? 'a complete side project' : 'a full multi-project roadmap'}, curated videos, hands-on coding tasks, and a downloadable VS Code starter kit.
              </p>
            )}
          </div>

          {/* Curated Instant Tracks while chatting */}
          {!isGeneratingPlan && (
            <div className="pt-4 border-t border-[var(--hairline)] space-y-4">
              <div className="space-y-1">
                <h3 className="font-display text-xl font-bold text-[var(--text-ink)]">
                  Or jump straight into a ready-made Roadmap or Project
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Opens instantly in the same split-screen NextWork studio with AI Copilot on the left.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {NEXTWORK_CATALOG_ITEMS.map((item) => (
                  <article
                    key={item.id}
                    className="nw-card rounded-2xl overflow-hidden flex flex-col justify-between group hover:border-[var(--accent-gold)]/70 transition-colors"
                  >
                    <div className="relative h-36 overflow-hidden">
                      <img
                        src={item.coverImage}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-[var(--bg-canvas)]/90 text-[var(--text-ink)] text-[11px] font-bold">
                        {item.difficulty}
                      </span>
                      <span className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-[var(--bg-canvas)]/88 text-[var(--text-ink)] text-[11px] font-mono-tabular">
                        {item.durationLabel}
                      </span>
                    </div>
                    <div className="p-3.5 space-y-2.5">
                      <div>
                        <p className="text-[11px] uppercase tracking-wider text-[var(--nw-amber)] font-semibold">
                          {item.planMode === 'single_project' ? 'Side Project' : 'Course × Project Roadmap'}
                        </p>
                        <h4 className="font-display text-sm font-bold text-[var(--nw-ink)] leading-snug">{item.title}</h4>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenCatalogItem(item)}
                        className="w-full py-2 rounded-xl space-pill-btn text-xs font-bold hover:bg-[var(--accent-gold)] hover:text-[#2c2119] transition-colors"
                      >
                        Open in Split Studio
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
