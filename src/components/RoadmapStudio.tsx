import React, { useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowUp,
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Code2,
  Copy,
  DollarSign,
  Download,
  ExternalLink,
  FileCode2,
  FolderArchive,
  Github,
  Heart,
  Layers,
  Loader2,
  Lock,
  MessageSquare,
  Play,
  Plus,
  Rocket,
  Search,
  Sparkles,
  Terminal,
  Unlock,
  Video,
} from 'lucide-react';
import type {
  ByokKeys,
  MascotTone,
  NextWorkCatalogItem,
  RoadmapMilestone,
  RoadmapPlan,
  RoadmapPlanMode,
  RoadmapProject,
} from '../shared/types';
import { ClientApiError, apiPostJson } from '../lib/apiClient';
import { NEXTWORK_CATALOG_ITEMS, SAMPLE_ROADMAP } from '../data/demoPresets';
import {
  applyMilestoneCompletion,
  buildPortfolioSummary,
  calculateDailyUsage,
  calculateWeeklyUsage,
  canCompleteMilestone,
  computeRoadmapProgress,
  getTodayDateKey,
} from '../utils/pacing';
import {
  buildLocalMcpBridgeScript,
  buildVsCodeMcpConfig,
  sanitizeRelativeFilePath,
  toSafeHttpUrl,
} from '../utils/whiteboardMath';
import { OWL_TUTOR_IMAGE, PreppingScreen } from './PreppingScreen';
import { RoadmapCreatorModal } from './RoadmapCreatorModal';
import { RoadmapSplitBuilder } from './RoadmapSplitBuilder';
import { AppleScrollyCanvas, type ScrollyBeatChapter } from './AppleScrollyCanvas';
import { ScrollReveal } from './ScrollReveal';

const ROADMAP_DISCOVER_CHAPTERS: ScrollyBeatChapter[] = [
  { id: 'rm-hero', label: '01 · Studio Hero', targetPercent: 0 },
  { id: 'rm-catalog', label: '02 · Roadmaps & Projects', targetPercent: 0.48 },
  { id: 'rm-launch', label: '03 · Custom Track CTA', targetPercent: 0.94 },
];

interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

interface RoadmapStudioProps {
  roadmap: RoadmapPlan | null;
  studentName: string;
  mcpToken: string;
  byok: ByokKeys;
  initialSubTab?: 'roadmap' | 'vscode';
  isGeneratingPlan: boolean;
  onSetGeneratingPlan: (busy: boolean) => void;
  onSetRoadmap: (next: RoadmapPlan) => void;
  onTeachOnBoard: (prompt: string) => Promise<void>;
  onByokNeeded: (err: ClientApiError, retry: () => void, highlight?: 'nvidia' | 'tavily' | 'github') => void;
  onMascotReact: (mood: string, message: string, tone?: MascotTone) => void;
}

export function RoadmapStudio({
  roadmap,
  studentName,
  mcpToken,
  byok,
  initialSubTab = 'roadmap',
  isGeneratingPlan,
  onSetGeneratingPlan,
  onSetRoadmap,
  onTeachOnBoard,
  onByokNeeded,
  onMascotReact,
}: RoadmapStudioProps) {
  const activeRoadmap = roadmap ?? SAMPLE_ROADMAP;
  const [studioMode, setStudioMode] = useState<'discover' | 'create_split' | 'workspace'>(
    initialSubTab === 'vscode' ? 'workspace' : roadmap ? 'workspace' : 'discover'
  );
  const [creatorOpen, setCreatorOpen] = useState(false);
  const [splitInitPayload, setSplitInitPayload] = useState<{
    topic: string;
    planMode: RoadmapPlanMode;
    attachmentText?: string;
  } | null>(null);
  const [pendingPlanMeta, setPendingPlanMeta] = useState<{
    topic: string;
    planMode: RoadmapPlanMode;
  } | null>(null);
  const genTokenRef = useRef(0);

  // Discover filters
  const [searchQuery, setSearchQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'single_project' | 'course_x_project'>('all');
  const [bookmarkedCatalog, setBookmarkedCatalog] = useState<Record<string, boolean>>({});
  const [bookmarkedWorkspace, setBookmarkedWorkspace] = useState(false);

  // Workspace state
  const [selectedProjectId, setSelectedProjectId] = useState<string>(activeRoadmap.projects[0]?.id ?? '');
  const [selectedMilestoneId, setSelectedMilestoneId] = useState<string>(
    activeRoadmap.projects[0]?.milestones[0]?.id ?? ''
  );
  const [stretchOverride, setStretchOverride] = useState(false);
  const [showAnswerHint, setShowAnswerHint] = useState(false);
  const [reflectionInput, setReflectionInput] = useState('');
  const [troubleshootingInput, setTroubleshootingInput] = useState('');
  const [limitNotice, setLimitNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [studioTab, setStudioTab] = useState<'learn' | 'vscode' | 'portfolio'>(
    initialSubTab === 'vscode' ? 'vscode' : 'learn'
  );
  const [scaffoldBusy, setScaffoldBusy] = useState(false);
  const [githubPushBusy, setGithubPushBusy] = useState(false);
  const [githubRepoUrl, setGithubRepoUrl] = useState<string | null>(null);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);

  // NextWork.ai Left Sticky AI Copilot state
  const [copilotMode, setCopilotMode] = useState<'ask' | 'quiz' | 'coach'>('ask');
  const [copilotMessages, setCopilotMessages] = useState<CopilotMessage[]>([]);
  const [copilotInput, setCopilotInput] = useState('');
  const [copilotBusy, setCopilotBusy] = useState(false);
  const copilotInputRef = useRef<HTMLInputElement | null>(null);

  const selectedProject: RoadmapProject | undefined =
    activeRoadmap.projects.find((p) => p.id === selectedProjectId) ?? activeRoadmap.projects[0];
  const selectedMilestone: RoadmapMilestone | undefined =
    selectedProject?.milestones.find((m) => m.id === selectedMilestoneId) ??
    selectedProject?.milestones[0] ??
    activeRoadmap.projects[0]?.milestones[0];

  const todayKey = getTodayDateKey();
  const dailyUsage = useMemo(() => calculateDailyUsage(activeRoadmap, todayKey), [activeRoadmap, todayKey]);
  const weeklyUsage = useMemo(
    () => calculateWeeklyUsage(activeRoadmap, selectedMilestone?.weekNumber ?? 1),
    [activeRoadmap, selectedMilestone?.weekNumber]
  );
  const overallProgress = useMemo(() => computeRoadmapProgress(activeRoadmap), [activeRoadmap]);
  const portfolioMarkdown = useMemo(
    () => activeRoadmap.portfolioSummary || buildPortfolioSummary(activeRoadmap, studentName),
    [activeRoadmap, studentName]
  );

  const totalEstimatedMins = useMemo(
    () =>
      activeRoadmap.projects.reduce(
        (sum, p) => sum + p.milestones.reduce((mSum, m) => mSum + (m.estimatedMinutes || 30), 0),
        0
      ),
    [activeRoadmap]
  );

  const combinedStack = useMemo(() => {
    const set = new Set<string>();
    for (const p of activeRoadmap.projects) {
      for (const s of p.techStack ?? []) set.add(s);
    }
    return Array.from(set).slice(0, 4);
  }, [activeRoadmap]);

  const filteredCatalog = useMemo(() => {
    return NEXTWORK_CATALOG_ITEMS.filter((item) => {
      if (modeFilter !== 'all' && item.planMode !== modeFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          item.author.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [modeFilter, searchQuery]);

  const firstName = studentName.split(' ')[0] || 'Builder';

  const handleOpenCatalogItem = (item: NextWorkCatalogItem) => {
    onSetRoadmap(item.roadmap);
    const firstProj = item.roadmap.projects[0];
    if (firstProj) {
      setSelectedProjectId(firstProj.id);
      if (firstProj.milestones[0]) setSelectedMilestoneId(firstProj.milestones[0].id);
    }
    setCopilotMessages([]);
    setStudioMode('workspace');
    setStudioTab('learn');
    onMascotReact(
      item.planMode === 'single_project' ? 'Side Project Ready' : 'Course × Project Ready',
      `Opened "${item.title}" in the NextWork Split-Screen Studio.`,
      'celebrate'
    );
  };

  const handleGenerateParallelPlan = async (params: {
    goal: string;
    planMode: RoadmapPlanMode;
    skillLevel: string;
    attachmentText?: string;
  }) => {
    const token = ++genTokenRef.current;
    setPendingPlanMeta({
      topic: splitInitPayload?.topic || params.goal,
      planMode: params.planMode,
    });
    onSetGeneratingPlan(true);
    setErrorMsg(null);
    setLimitNotice(null);

    const run = async () => {
      try {
        const res = await apiPostJson<{ roadmap: RoadmapPlan; tavilyNotice?: string }>(
          '/api/roadmap/generate',
          {
            goal: params.goal,
            planMode: params.planMode,
            skillLevel: params.skillLevel,
            dailyLimitMinutes: 60,
            dailyTaskCap: 2,
            weeklyHourCap: 6,
            projectCount: params.planMode === 'single_project' ? 1 : 3,
            attachmentText: params.attachmentText,
          },
          byok
        );
        if (token !== genTokenRef.current) return;
        onSetRoadmap(res.roadmap);
        const firstProj = res.roadmap.projects[0];
        if (firstProj) {
          setSelectedProjectId(firstProj.id);
          if (firstProj.milestones[0]) setSelectedMilestoneId(firstProj.milestones[0].id);
        }
        setCopilotMessages([
          {
            id: `sys_${Date.now()}`,
            role: 'assistant',
            content: `Your "${res.roadmap.title}" ${
              res.roadmap.planMode === 'single_project' ? 'project' : 'roadmap'
            } is live on the right! Ask me anything, click "Quiz me on this project", or launch any milestone straight onto the AI Whiteboard.`,
          },
        ]);
        setStudioMode('workspace');
        setStudioTab('learn');
        onMascotReact('Track Ready', `Built "${res.roadmap.title}" live in Split-Screen Studio!`, 'celebrate');
      } catch (err) {
        if (token !== genTokenRef.current) return;
        if (err instanceof ClientApiError && err.isByokRecoverable) {
          onByokNeeded(err, () => void run(), err.provider || 'nvidia');
        } else {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to generate roadmap.');
        }
      } finally {
        if (token === genTokenRef.current) {
          onSetGeneratingPlan(false);
        }
      }
    };
    await run();
  };

  const sendCopilotMessage = async (text: string, overrideMode?: 'ask' | 'quiz' | 'coach') => {
    const clean = text.trim();
    if (!clean || copilotBusy) return;
    const modeToUse = overrideMode ?? copilotMode;
    if (overrideMode) setCopilotMode(overrideMode);

    const userMsg: CopilotMessage = { id: `u_${Date.now()}`, role: 'user', content: clean };
    const nextHistory = [...copilotMessages, userMsg];
    setCopilotMessages(nextHistory);
    setCopilotInput('');
    setCopilotBusy(true);

    try {
      const res = await apiPostJson<{ reply: string }>(
        '/api/roadmap/copilot-chat',
        {
          roadmapTitle: activeRoadmap.title,
          roadmapGoal: activeRoadmap.goal,
          projectTitle: selectedProject?.title,
          milestoneTitle: selectedMilestone?.title,
          milestoneConcept: selectedMilestone?.teachingConcept,
          mode: modeToUse,
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
        },
        byok
      );
      setCopilotMessages((prev) => [
        ...prev,
        { id: `a_${Date.now()}`, role: 'assistant', content: res.reply },
      ]);
    } catch (err) {
      setCopilotMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          content: err instanceof Error ? err.message : 'Could not reach AI Copilot right now. Try again in a moment.',
        },
      ]);
    } finally {
      setCopilotBusy(false);
    }
  };

  const handleCompleteMilestone = () => {
    if (!selectedMilestone) return;
    const check = canCompleteMilestone(activeRoadmap, selectedMilestone.id, todayKey, stretchOverride);
    if (!check.allowed) {
      setLimitNotice(check.reason);
      onMascotReact('Pacing Guard', check.reason || 'Daily limit reached.', 'warning');
      return;
    }
    const updated = applyMilestoneCompletion(
      activeRoadmap,
      selectedMilestone.id,
      todayKey,
      reflectionInput.trim() || undefined,
      troubleshootingInput.trim() || undefined
    );
    onSetRoadmap(updated);
    setReflectionInput('');
    setTroubleshootingInput('');
    setLimitNotice(null);
    onMascotReact('Milestone Complete', `Logged "${selectedMilestone.title}" to your portfolio!`, 'celebrate');
  };

  const handleDownloadStarterZip = async () => {
    if (!selectedProject) return;
    setScaffoldBusy(true);
    try {
      let files = selectedProject.scaffoldFiles ?? [];
      if (files.length === 0) {
        const res = await apiPostJson<{ files: Array<{ path: string; language: string; content: string }> }>(
          '/api/roadmap/scaffold',
          {
            projectTitle: selectedProject.title,
            summary: selectedProject.summary,
            techStack: selectedProject.techStack,
            milestones: selectedProject.milestones,
          },
          byok
        );
        files = res.files;
      }

      const zip = new JSZip();
      for (const f of files) {
        zip.file(sanitizeRelativeFilePath(f.path), f.content);
      }
      const origin = window.location.origin;
      zip.file('.vscode/mcp.json', buildVsCodeMcpConfig(origin, mcpToken));
      zip.file('ahaboard-mcp-bridge.mjs', buildLocalMcpBridgeScript(origin, mcpToken));
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${selectedProject.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (err instanceof ClientApiError && err.isByokRecoverable) {
        onByokNeeded(err, () => void handleDownloadStarterZip());
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to package starter kit.');
      }
    } finally {
      setScaffoldBusy(false);
    }
  };

  const handlePushToGithub = async () => {
    if (!selectedProject || githubPushBusy) return;
    setGithubPushBusy(true);
    setErrorMsg(null);
    try {
      const files = selectedProject.scaffoldFiles?.length
        ? selectedProject.scaffoldFiles
        : [{ path: 'README.md', language: 'markdown', content: `# ${selectedProject.title}\n\n${selectedProject.summary}\n` }];
      const res = await apiPostJson<{ repoUrl?: string; htmlUrl?: string }>(
        '/api/roadmap/export-github',
        {
          repoName: selectedProject.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48),
          description: selectedProject.summary,
          files,
        },
        byok
      );
      const createdUrl = res.repoUrl || res.htmlUrl || '';
      setGithubRepoUrl(createdUrl);
      onMascotReact('Pushed to GitHub', `Created repository ${createdUrl}`, 'celebrate');
    } catch (err) {
      if (err instanceof ClientApiError && err.isByokRecoverable) {
        onByokNeeded(err, () => void handlePushToGithub(), 'github');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'GitHub push failed.');
      }
    } finally {
      setGithubPushBusy(false);
    }
  };

  const copyText = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedLabel(label);
      window.setTimeout(() => setCopiedLabel(null), 1600);
    } catch {
      // Ignore
    }
  };

  const videos = (selectedMilestone?.resources ?? []).filter((r) => r.type === 'video');
  const studyDocs = (selectedMilestone?.resources ?? []).filter((r) => r.type !== 'video');

  // VIEW 0: Dedicated Pixar Constellation Architect Prepping Screen while generating a Roadmap or Side Project
  if (isGeneratingPlan) {
    const modeTitle =
      (pendingPlanMeta?.planMode ?? splitInitPayload?.planMode) === 'single_project'
        ? 'Single Side Project Blueprint'
        : (pendingPlanMeta?.planMode ?? splitInitPayload?.planMode) === 'course_x_project'
          ? 'Course × Project Curriculum'
          : 'Multi-Project Learning Roadmap';
    return (
      <PreppingScreen
        variant="roadmap"
        topic={pendingPlanMeta?.topic || splitInitPayload?.topic || 'Custom Learning Roadmap'}
        subtitle={modeTitle}
        onCancel={() => {
          genTokenRef.current += 1;
          onSetGeneratingPlan(false);
        }}
      />
    );
  }

  // VIEW 1: NextWork.ai Live Split-Screen Builder (AI talking/processing on left + Page constructing live on right!)
  if (studioMode === 'create_split' && splitInitPayload) {
    return (
      <RoadmapSplitBuilder
        initialTopic={splitInitPayload.topic}
        planMode={splitInitPayload.planMode}
        initialAttachmentText={splitInitPayload.attachmentText}
        byok={byok}
        isGeneratingPlan={isGeneratingPlan}
        errorNotice={errorMsg}
        onCancel={() => setStudioMode('discover')}
        onOpenCatalogItem={handleOpenCatalogItem}
        onGenerateFinalPlan={handleGenerateParallelPlan}
        onByokNeeded={(err, retry) => onByokNeeded(err, retry, 'nvidia')}
      />
    );
  }

  // VIEW 2: NextWork.ai Split-Screen Roadmap & Project Workspace (Left Sticky AI Copilot + Right Document & Multi-Project Roadmap!)
  if (studioMode === 'workspace') {
    const modeTag =
      activeRoadmap.planMode === 'single_project'
        ? 'Side Project'
        : activeRoadmap.planMode === 'course_x_project'
          ? 'Course × Project Roadmap'
          : 'Multi-Project Roadmap';
    const refreshedLabel = new Date().toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: '2-digit',
    });

    return (
      <div
        data-testid="nextwork-split-workspace"
        className="min-h-[calc(100vh-4rem)] relative z-10 text-[var(--text-ink)] flex flex-col lg:flex-row"
      >
        {/* LEFT PANE (~34%): NextWork.ai Sticky AI Copilot */}
        <aside className="w-full lg:w-[35%] xl:w-[33%] lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] border-b lg:border-b-0 lg:border-r border-[var(--hairline)] bg-[var(--bg-surface)] flex flex-col justify-between p-5 sm:p-6">
          <div className="flex-1 overflow-y-auto pr-1 space-y-5 flex flex-col">
            {/* Top Greeting / Owl Badge */}
            <div className="flex items-center justify-between">
              <div className="inline-flex items-center gap-2">
                <img
                  src={OWL_TUTOR_IMAGE}
                  alt="Owl AI Copilot"
                  className="w-8 h-8 rounded-full object-cover border border-[var(--accent-gold)]"
                />
                <span className="text-xs font-semibold text-[var(--text-muted)]">AI Roadmap Copilot</span>
              </div>
              {copilotMessages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCopilotMessages([])}
                  className="text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                >
                  Clear chat
                </button>
              )}
            </div>

            {copilotMessages.length === 0 ? (
              <div className="my-auto py-6 space-y-6">
                <div className="space-y-1.5">
                  <h2 className="font-display text-2xl sm:text-3xl font-semibold leading-snug text-[var(--text-ink)]">
                    Welcome {firstName}!
                    <br />
                    How can I help you today?
                  </h2>
                  <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                    Chat alongside your {modeTag.toLowerCase()} — ask questions, get quizzed, or launch any concept on the AI Whiteboard.
                  </p>
                </div>

                {/* NextWork-style Quick Action Cards with corner arrow */}
                <div className="space-y-2.5">
                  {[
                    {
                      label: `Tell me about this ${activeRoadmap.planMode === 'single_project' ? 'project' : 'roadmap'}`,
                      prompt: `Give me a quick practical breakdown of "${activeRoadmap.title}" and how each milestone connects.`,
                      mode: 'ask' as const,
                    },
                    {
                      label: 'Quiz me on this project',
                      prompt: `Quiz me with one sharp conceptual question about "${selectedMilestone?.title || activeRoadmap.title}".`,
                      mode: 'quiz' as const,
                    },
                    {
                      label: 'My goal is...',
                      prompt: 'Help me tailor my study pace and focus areas for this roadmap so I ship faster.',
                      mode: 'coach' as const,
                    },
                  ].map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => void sendCopilotMessage(item.prompt, item.mode)}
                      className="w-full px-4 py-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/75 hover:bg-[var(--bg-elevated)] hover:border-[var(--accent-gold)]/70 text-left text-xs sm:text-sm font-medium text-[var(--text-ink)] flex items-center justify-between gap-2 transition-all"
                    >
                      <span>{item.label}</span>
                      <ArrowDownRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    </button>
                  ))}

                  {selectedMilestone && (
                    <button
                      type="button"
                      onClick={() => void onTeachOnBoard(selectedMilestone.boardPrompt)}
                      className="w-full px-4 py-3 rounded-xl border border-[var(--accent-gold)]/55 bg-[var(--accent-gold)]/12 hover:bg-[var(--accent-gold)]/20 text-left text-xs sm:text-sm font-semibold text-[var(--accent-gold)] flex items-center justify-between gap-2 transition-all"
                    >
                      <span>Draw “{selectedMilestone.title.slice(0, 28)}…” on Whiteboard</span>
                      <Play className="w-3.5 h-3.5 shrink-0" />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3 py-2">
                {copilotMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={msg.role === 'user' ? 'flex justify-end' : 'flex items-start gap-2.5'}
                  >
                    {msg.role === 'assistant' && (
                      <img
                        src={OWL_TUTOR_IMAGE}
                        alt="Copilot"
                        className="w-7 h-7 rounded-full object-cover border border-[var(--accent-gold)]/70 shrink-0 mt-0.5"
                      />
                    )}
                    <div
                      className={`rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                        msg.role === 'user'
                          ? 'max-w-[85%] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-ink)]'
                          : 'flex-1 bg-[var(--bg-input)]/80 border border-[var(--border-subtle)] text-[var(--text-ink)]'
                      }`}
                    >
                      {msg.content}
                    </div>
                  </div>
                ))}
                {copilotBusy && (
                  <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] pl-1">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-gold)]" />
                    <span>Thinking with your roadmap context…</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bottom NextWork-style Composer */}
          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendCopilotMessage(copilotInput);
              }}
              className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 space-y-2 focus-within:border-[var(--accent-gold)]/70 transition-colors"
            >
              <input
                ref={copilotInputRef}
                type="text"
                value={copilotInput}
                onChange={(e) => setCopilotInput(e.target.value)}
                placeholder="Ask anything about this roadmap or project…"
                aria-label="Ask AI Copilot anything"
                className="w-full bg-transparent px-1.5 py-1 text-xs sm:text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-1.5">
                  <select
                    value={copilotMode}
                    onChange={(e) => setCopilotMode(e.target.value as 'ask' | 'quiz' | 'coach')}
                    aria-label="Copilot mode"
                    className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-ink)] focus:outline-none"
                  >
                    <option value="ask">Ask mode</option>
                    <option value="quiz">Quiz mode</option>
                    <option value="coach">Coach mode</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={!copilotInput.trim() || copilotBusy}
                  aria-label="Send copilot question"
                  className="p-2 rounded-xl bg-[var(--accent-gold)] text-[#2c2119] disabled:opacity-35 hover:brightness-105 transition-all"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          </div>
        </aside>

        {/* RIGHT PANE (~66%): Scrollable NextWork.ai Roadmap & Project Document */}
        <div className="flex-1 px-5 sm:px-10 lg:px-14 pt-6 pb-28 overflow-y-auto">
          <div className="max-w-4xl mx-auto space-y-7">
            {/* Top Slim Nav + Progress Line */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 flex-1 min-w-[200px]">
                <button
                  type="button"
                  onClick={() => setStudioMode('discover')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-ink)] shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                  All Roadmaps &amp; Projects
                </button>
                <div className="flex-1 h-1.5 rounded-full bg-[var(--bg-input)] overflow-hidden max-w-xs">
                  <div
                    className="h-full bg-[var(--accent-gold)] rounded-full transition-all duration-500"
                    style={{ width: `${Math.max(8, overallProgress.percent)}%` }}
                  />
                </div>
                <span className="text-[11px] font-mono-tabular text-[var(--text-muted)] shrink-0">
                  {overallProgress.completedMilestones}/{overallProgress.totalMilestones} ({overallProgress.percent}%)
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setStretchOverride((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                    stretchOverride
                      ? 'bg-[var(--accent-gold)] text-[#2c2119] border-[var(--accent-gold)]'
                      : 'space-pill-btn'
                  }`}
                >
                  {stretchOverride ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                  {stretchOverride ? 'Stretch On' : 'Pacing Guard'}
                </button>
                <button
                  type="button"
                  data-testid="nw-open-creator-modal"
                  onClick={() => setCreatorOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[var(--accent-gold)] text-[#2c2119] text-xs font-bold hover:brightness-105 shadow-xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create New
                </button>
              </div>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="rounded-2xl px-4 py-3 text-xs"
                style={{
                  backgroundColor: 'var(--alert-rose-bg)',
                  border: '1px solid var(--alert-rose-border)',
                  color: 'var(--alert-rose-text)',
                }}
              >
                {errorMsg}
              </div>
            )}

            {/* Editorial NextWork Header (Track Badge + Serif Title + Subtitle + Actions) */}
            <div className="space-y-4">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-semibold text-[var(--text-ink)]">
                <span>{modeTag}</span>
              </div>

              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-2 max-w-2xl">
                  <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight leading-[1.08] text-[var(--text-ink)]">
                    {activeRoadmap.title}
                  </h1>
                  <p className="text-sm sm:text-base text-[var(--text-muted)] leading-relaxed">
                    {activeRoadmap.goal}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0 pt-1">
                  <button
                    type="button"
                    aria-label="Bookmark roadmap"
                    onClick={() => setBookmarkedWorkspace((b) => !b)}
                    className="w-10 h-10 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-center hover:border-[var(--accent-gold)] transition-colors"
                  >
                    <Heart className={`w-4 h-4 ${bookmarkedWorkspace ? 'fill-rose-500 text-rose-500' : 'text-[var(--text-muted)]'}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadStarterZip()}
                    disabled={scaffoldBusy}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-gold)] text-xs font-semibold"
                  >
                    <FolderArchive className="w-3.5 h-3.5 text-[var(--accent-gold)]" />
                    {scaffoldBusy ? 'Zipping…' : 'Starter ZIP'}
                  </button>
                </div>
              </div>

              {/* 2-Row NextWork Metadata Grid (DIFFICULTY | TIME | REFRESHED / COST | STACK | PACE) */}
              <div className="border-t border-b border-[var(--hairline)] py-5 grid grid-cols-1 sm:grid-cols-3 gap-y-4 gap-x-6 text-xs">
                <div className="flex items-center gap-2.5">
                  <Terminal className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  <span className="font-bold uppercase tracking-wider text-[var(--text-ink)]">Difficulty</span>
                  <span className="text-[var(--text-muted)]">{activeRoadmap.difficulty}</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Clock className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  <span className="font-bold uppercase tracking-wider text-[var(--text-ink)]">Time</span>
                  <span className="text-[var(--text-muted)]">{totalEstimatedMins} Min total</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Calendar className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  <span className="font-bold uppercase tracking-wider text-[var(--text-ink)]">Refreshed</span>
                  <span className="text-[var(--text-muted)]">{refreshedLabel}</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <DollarSign className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  <span className="font-bold uppercase tracking-wider text-[var(--text-ink)]">Cost</span>
                  <span className="text-[var(--text-muted)]">Free</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Layers className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  <span className="font-bold uppercase tracking-wider text-[var(--text-ink)]">Stack</span>
                  <span className="text-[var(--text-muted)] truncate">{combinedStack.join(', ') || 'Full-Stack'}</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Award className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  <span className="font-bold uppercase tracking-wider text-[var(--text-ink)]">Daily Pace</span>
                  <span className="text-[var(--text-muted)]">
                    {dailyUsage.tasksCompletedToday}/{activeRoadmap.dailyTaskCap} today · {weeklyUsage.hoursCompletedThisWeek}/{activeRoadmap.weeklyHourCap}h wk
                  </span>
                </div>
              </div>
            </div>

            {/* 30 Second Summary Section */}
            <section className="space-y-2.5">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-ink)]">
                30 Second Summary
              </h2>
              <p className="text-sm sm:text-base text-[var(--text-ink)] opacity-90 leading-relaxed">
                {selectedProject?.summary || activeRoadmap.goal}{' '}
                This {activeRoadmap.projects.length > 1 ? `${activeRoadmap.projects.length}-project roadmap` : 'hands-on project'} pairs curated video walkthroughs and official docs with live whiteboard concept breakdowns and VS Code MCP synchronization.
              </p>
            </section>

            {/* MAIN TAB CONTENT: Build & Study | VS Code MCP | Portfolio */}
            {studioTab === 'learn' && (
              <div className="space-y-6">
                {/* Multi-Project Roadmap Switcher (supports Roadmaps with 2–3+ projects seamlessly!) */}
                {activeRoadmap.projects.length > 1 && (
                  <div className="space-y-2.5">
                    <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      Roadmap Projects ({activeRoadmap.projects.length} Modules)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {activeRoadmap.projects.map((proj, pIdx) => {
                        const active = proj.id === selectedProject?.id;
                        const doneCount = proj.milestones.filter((m) => m.status === 'completed').length;
                        return (
                          <button
                            key={proj.id}
                            type="button"
                            onClick={() => {
                              setSelectedProjectId(proj.id);
                              if (proj.milestones[0]) setSelectedMilestoneId(proj.milestones[0].id);
                            }}
                            className={`text-left p-4 rounded-2xl border transition-all space-y-1.5 ${
                              active
                                ? 'bg-[var(--bg-elevated)] border-[var(--accent-gold)] shadow-sm'
                                : 'bg-[var(--bg-surface)]/80 border-[var(--border-subtle)] hover:border-[var(--accent-gold)]/55'
                            }`}
                          >
                            <div className="flex items-center justify-between text-[11px] font-mono-tabular font-bold text-[var(--accent-gold)]">
                              <span>PROJECT 0{pIdx + 1} · {proj.weekRange}</span>
                              <span>{doneCount}/{proj.milestones.length}</span>
                            </div>
                            <p className="text-sm font-bold text-[var(--text-ink)] leading-snug">{proj.title}</p>
                            <p className="text-[11px] text-[var(--text-muted)] truncate">
                              {(proj.techStack ?? []).slice(0, 3).join(' · ')}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Horizontal Milestone Step Pills */}
                {selectedProject && (
                  <div className="space-y-2.5">
                    <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      Milestones in {selectedProject.title}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {selectedProject.milestones.map((m, idx) => {
                        const active = m.id === selectedMilestone?.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              setSelectedMilestoneId(m.id);
                              setShowAnswerHint(false);
                              setLimitNotice(null);
                            }}
                            className={`text-left p-3.5 rounded-2xl border flex items-start gap-2.5 transition-all ${
                              active
                                ? 'bg-[var(--bg-elevated)] border-[var(--accent-gold)]'
                                : 'bg-[var(--bg-surface)]/75 border-[var(--border-subtle)] hover:border-[var(--accent-gold)]/55'
                            }`}
                          >
                            <CheckCircle2
                              className={`w-4 h-4 shrink-0 mt-0.5 ${
                                m.status === 'completed' ? 'text-[var(--accent-emerald)]' : 'text-[var(--text-muted)]'
                              }`}
                            />
                            <div className="min-w-0">
                              <p className="text-[11px] font-mono-tabular text-[var(--accent-gold)] font-semibold">
                                Step {idx + 1} · {m.estimatedMinutes}m
                              </p>
                              <p className="text-xs font-bold leading-snug text-[var(--text-ink)]">{m.title}</p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Active Milestone Deep Dive Card */}
                {selectedMilestone && (
                  <div className="nw-card rounded-3xl p-6 sm:p-7 space-y-6">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="space-y-1">
                        <p className="text-xs font-mono-tabular font-semibold text-[var(--nw-amber)]">
                          Day {selectedMilestone.dayNumber} · Week {selectedMilestone.weekNumber} · {selectedMilestone.estimatedMinutes} min
                        </p>
                        <h3 className="font-display text-2xl font-bold">{selectedMilestone.title}</h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onTeachOnBoard(selectedMilestone.boardPrompt)}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--accent-cobalt)] text-white text-xs font-bold hover:brightness-105 shrink-0 shadow-xs"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Teach Concept on Whiteboard
                      </button>
                    </div>

                    <p className="text-sm text-[var(--nw-ink)] leading-relaxed">{selectedMilestone.teachingConcept}</p>

                    <ul className="space-y-2 text-xs sm:text-sm text-[var(--nw-muted)]">
                      {selectedMilestone.teachingKeyPoints.map((pt, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <Sparkles className="w-4 h-4 text-[var(--nw-amber)] shrink-0 mt-0.5" />
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>

                    {/* Live Videos + Study References */}
                    <div className="pt-4 border-t border-[var(--nw-border)] grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-2.5">
                        <p className="text-xs font-bold uppercase tracking-wider text-[var(--nw-amber)] flex items-center gap-1.5">
                          <Video className="w-3.5 h-3.5" />
                          Live Video Lectures &amp; Walkthroughs
                        </p>
                        {(videos.length > 0 ? videos : selectedMilestone.resources.slice(0, 1)).map((vid) => (
                          <a
                            key={vid.id}
                            href={toSafeHttpUrl(vid.url)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block p-3.5 rounded-xl space-input hover:border-[var(--accent-gold)] space-y-1 transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs font-bold text-[var(--nw-ink)]">
                              <span className="truncate">{vid.title}</span>
                              <ExternalLink className="w-3.5 h-3.5 shrink-0 text-[var(--nw-amber)]" />
                            </div>
                            <p className="text-[11px] text-[var(--nw-muted)] line-clamp-2">{vid.summary}</p>
                          </a>
                        ))}
                      </div>

                      <div className="space-y-2.5">
                        <p className="text-xs font-bold uppercase tracking-wider text-[var(--accent-cobalt)] flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5" />
                          Study References &amp; Official Docs
                        </p>
                        {(studyDocs.length > 0 ? studyDocs : selectedMilestone.resources).map((docItem) => (
                          <a
                            key={docItem.id}
                            href={toSafeHttpUrl(docItem.url)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block p-3.5 rounded-xl space-input hover:border-[var(--accent-cobalt)] space-y-1 transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs font-bold text-[var(--nw-ink)]">
                              <span className="truncate">{docItem.title}</span>
                              <ExternalLink className="w-3.5 h-3.5 shrink-0 text-[var(--accent-cobalt)]" />
                            </div>
                            <p className="text-[11px] text-[var(--nw-muted)] line-clamp-2">{docItem.summary}</p>
                          </a>
                        ))}
                      </div>
                    </div>

                    {/* Hands-On Coding Tasks */}
                    <div className="pt-4 border-t border-[var(--nw-border)] space-y-2.5">
                      <p className="text-xs font-bold uppercase tracking-wider text-[var(--nw-muted)]">Hands-On Coding Tasks</p>
                      <ul className="space-y-2">
                        {selectedMilestone.codingTasks.map((task, idx) => (
                          <li
                            key={idx}
                            className="p-3 rounded-xl space-input text-xs sm:text-sm text-[var(--nw-ink)] flex items-center gap-2.5"
                          >
                            <Code2 className="w-4 h-4 text-[var(--nw-amber)] shrink-0" />
                            <span>{task}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Knowledge Check + Completion Log */}
                    <div className="pt-4 border-t border-[var(--nw-border)] space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs sm:text-sm font-semibold text-[var(--nw-ink)]">
                          Knowledge Check: {selectedMilestone.checkQuestion}
                        </p>
                        <button
                          type="button"
                          onClick={() => setShowAnswerHint((v) => !v)}
                          className="text-xs font-semibold text-[var(--nw-amber)] hover:underline shrink-0"
                        >
                          {showAnswerHint ? 'Hide Hint' : 'Reveal Hint'}
                        </button>
                      </div>
                      {showAnswerHint && (
                        <p className="text-xs text-[var(--nw-ink)] space-input rounded-xl p-3">
                          {selectedMilestone.checkAnswerHint}
                        </p>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          type="text"
                          value={reflectionInput}
                          onChange={(e) => setReflectionInput(e.target.value)}
                          placeholder="What did you ship or discover?"
                          className="px-3.5 py-2.5 rounded-xl space-input text-xs"
                        />
                        <input
                          type="text"
                          value={troubleshootingInput}
                          onChange={(e) => setTroubleshootingInput(e.target.value)}
                          placeholder="Any bug/fix to remember?"
                          className="px-3.5 py-2.5 rounded-xl space-input text-xs"
                        />
                      </div>

                      {limitNotice && (
                        <p
                          className="text-xs rounded-xl px-3.5 py-2.5"
                          style={{
                            backgroundColor: 'var(--alert-amber-bg)',
                            border: '1px solid var(--alert-amber-border)',
                            color: 'var(--alert-amber-text)',
                          }}
                        >
                          {limitNotice}
                        </p>
                      )}

                      <button
                        type="button"
                        onClick={handleCompleteMilestone}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--accent-gold)] text-[#2c2119] text-xs font-bold hover:brightness-105 shadow-xs"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        {selectedMilestone.status === 'completed' ? 'Completed' : 'Log Milestone & Update Portfolio'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {studioTab === 'vscode' && selectedProject && (
              <div className="nw-card rounded-3xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="font-display text-2xl font-bold">VS Code MCP &amp; Starter Repository</h2>
                    <p className="text-xs text-[var(--nw-muted)]">
                      Download the runnable project scaffold pre-wired with `.vscode/mcp.json`, or push straight to GitHub.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      onClick={() => void handleDownloadStarterZip()}
                      disabled={scaffoldBusy}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--accent-gold)] text-[#2c2119] text-xs font-bold shadow-xs"
                    >
                      <FolderArchive className="w-4 h-4" />
                      {scaffoldBusy ? 'Packaging…' : 'Download Starter .ZIP'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePushToGithub()}
                      disabled={githubPushBusy}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl space-pill-btn text-xs font-bold"
                    >
                      <Github className="w-4 h-4" />
                      {githubPushBusy ? 'Pushing…' : 'Push to GitHub'}
                    </button>
                  </div>
                </div>

                {githubRepoUrl && (
                  <p className="text-xs text-[var(--accent-emerald)]">
                    Repository created:{' '}
                    <a href={toSafeHttpUrl(githubRepoUrl)} target="_blank" rel="noopener noreferrer" className="underline">
                      {githubRepoUrl}
                    </a>
                  </p>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span className="flex items-center gap-1.5">
                        <FileCode2 className="w-4 h-4 text-[var(--nw-amber)]" />
                        .vscode/mcp.json
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyText('mcp', buildVsCodeMcpConfig(window.location.origin, mcpToken))}
                        className="inline-flex items-center gap-1 text-[var(--nw-amber)]"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedLabel === 'mcp' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <pre className="rounded-xl bg-[var(--bg-code)] border border-[var(--nw-border)] p-4 text-xs font-mono-tabular text-[var(--text-on-code)] overflow-x-auto">
                      {buildVsCodeMcpConfig(window.location.origin, mcpToken)}
                    </pre>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>ahaboard-mcp-bridge.mjs (stdio bridge)</span>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText('bridge', buildLocalMcpBridgeScript(window.location.origin, mcpToken))
                        }
                        className="inline-flex items-center gap-1 text-[var(--nw-amber)]"
                      >
                        <Download className="w-3 h-3" />
                        {copiedLabel === 'bridge' ? 'Copied' : 'Copy Script'}
                      </button>
                    </div>
                    <pre className="rounded-xl bg-[var(--bg-code)] border border-[var(--nw-border)] p-4 text-xs font-mono-tabular text-[var(--text-on-code)] overflow-x-auto max-h-[220px]">
                      {buildLocalMcpBridgeScript(window.location.origin, mcpToken)}
                    </pre>
                  </div>
                </div>
              </div>
            )}

            {studioTab === 'portfolio' && (
              <div className="nw-card rounded-3xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-2xl font-bold">Compiled Proof-of-Work Portfolio</h2>
                  <button
                    type="button"
                    onClick={() => void copyText('portfolio', portfolioMarkdown)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl space-pill-btn text-xs font-semibold"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedLabel === 'portfolio' ? 'Copied Markdown' : 'Copy Markdown'}
                  </button>
                </div>
                <pre className="rounded-xl bg-[var(--bg-code)] border border-[var(--nw-border)] p-5 text-xs font-mono-tabular text-[var(--text-on-code)] whitespace-pre-wrap">
                  {portfolioMarkdown}
                </pre>
              </div>
            )}
          </div>

          {/* Floating NextWork-Style Bottom Action Dock */}
          <div className="fixed bottom-5 left-1/2 lg:left-[67%] -translate-x-1/2 z-20 inline-flex items-center gap-1.5 px-2.5 py-2 rounded-full bg-[var(--bg-surface)]/95 border border-[var(--border-strong)] shadow-2xl backdrop-blur-xl">
            <button
              type="button"
              onClick={() => copilotInputRef.current?.focus()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-ink)] whitespace-nowrap"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Ask
            </button>
            <button
              type="button"
              onClick={() => setStudioTab('learn')}
              className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-colors ${
                studioTab === 'learn'
                  ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-gold)]" />
              Build &amp; Study
            </button>
            <button
              type="button"
              onClick={() => setStudioTab('vscode')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                studioTab === 'vscode'
                  ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              VS Code MCP
            </button>
            <button
              type="button"
              onClick={() => setStudioTab('portfolio')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                studioTab === 'portfolio'
                  ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
              }`}
            >
              <Award className="w-3.5 h-3.5" />
              Portfolio
            </button>
          </div>
        </div>

        <RoadmapCreatorModal
          open={creatorOpen}
          byok={byok}
          onClose={() => setCreatorOpen(false)}
          onContinue={(payload) => {
            setCreatorOpen(false);
            setSplitInitPayload({
              topic: payload.topic,
              planMode: payload.planMode,
              attachmentText: payload.attachmentText,
            });
            setStudioMode('create_split');
          }}
        />
      </div>
    );
  }

  // VIEW 3: Restored Pixar Treehouse Discovery Hub (ALL original buttons & curated Roadmaps + Projects!)
  return (
    <AppleScrollyCanvas frameSet="roadmaps" chapters={ROADMAP_DISCOVER_CHAPTERS}>
      <div className="min-h-[calc(100vh-4rem)] text-[var(--nw-ink)] pb-16">
        <section className="max-w-7xl mx-auto px-4 md:px-8 pt-6 pb-8 flex flex-col justify-between min-h-[54dvh]">
          <div className="flex flex-wrap items-start justify-between gap-6 hero-open-text">
            <div className="space-y-2.5 max-w-xl mr-auto">
              <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-[0.22em] text-[var(--nw-amber)]">
                NextWork Split-Screen Roadmaps &amp; Projects Studio · Live AI Architect
              </p>
              <h1 className="font-display text-3xl sm:text-5xl font-bold text-[var(--nw-ink)] tracking-tight text-balance leading-[1.06]">
                Discover Roadmaps &amp; Hands-On Projects
              </h1>
              <p className="text-xs sm:text-sm text-[var(--nw-ink)] opacity-90 leading-relaxed font-medium">
                Pick a focused Single Side Project, a multi-week Course × Project curriculum, or a Multi-Project Roadmap — built live in our split-screen NextWork studio with AI Copilot on the left and your live page on the right.
              </p>
              <div className="flex flex-wrap items-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setStudioMode('workspace')}
                  className="px-4 py-2.5 rounded-xl sheer-dock text-xs font-bold text-[var(--nw-ink)] hover:brightness-105"
                >
                  Open Active Split Workspace
                </button>
                <button
                  type="button"
                  data-testid="nw-open-creator-modal"
                  data-cursor-label="Create"
                  onClick={() => setCreatorOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--accent-gold)] text-[#2c2119] text-xs font-bold hover:brightness-105 shadow-md"
                >
                  <Plus className="w-4 h-4" />
                  Create Roadmap or Project
                </button>
              </div>
            </div>
          </div>
        </section>

        <div className="max-w-7xl mx-auto px-4 md:px-8 pt-4 space-y-10">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-2xl px-4 py-3 text-xs"
              style={{
                backgroundColor: 'var(--alert-rose-bg)',
                border: '1px solid var(--alert-rose-border)',
                color: 'var(--alert-rose-text)',
              }}
            >
              {errorMsg}
            </div>
          )}

          <section className="space-y-6 min-h-[85dvh]">
            <div className="sheer-dock rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { id: 'all' as const, label: 'All Roadmaps & Projects' },
                  { id: 'single_project' as const, label: 'Single Side Projects' },
                  { id: 'course_x_project' as const, label: 'Course × Project Roadmaps' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setModeFilter(f.id)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                      modeFilter === f.id
                        ? 'bg-[var(--text-ink)] text-[var(--bg-canvas)] shadow-xs'
                        : 'space-pill-btn text-[var(--nw-muted)] hover:text-[var(--nw-ink)]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-[var(--nw-muted)] absolute left-3.5 top-3" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search roadmaps or projects…"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl space-input text-xs"
                />
              </div>
            </div>

            {roadmap && (
              <ScrollReveal>
                <div className="nw-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4 border-[var(--accent-gold)]/55">
                  <div className="space-y-1">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--nw-amber)]">
                      Your Active Custom Track · {roadmap.planMode === 'single_project' ? 'Single Side Project' : 'Course × Project Roadmap'}
                    </p>
                    <h2 className="font-display text-lg font-bold">{roadmap.title}</h2>
                    <p className="text-xs text-[var(--nw-muted)]">
                      {overallProgress.completedMilestones}/{overallProgress.totalMilestones} milestones completed ({overallProgress.percent}%)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStudioMode('workspace')}
                    className="px-4 py-2.5 rounded-xl bg-[var(--accent-gold)] text-[#2c2119] text-xs font-bold shadow-xs"
                  >
                    Continue in Split Studio
                  </button>
                </div>
              </ScrollReveal>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredCatalog.map((item, idx) => (
                <ScrollReveal key={item.id} delayMs={(idx % 3) * 70}>
                  <article className="nw-card rounded-3xl overflow-hidden flex flex-col justify-between group hover:border-[var(--accent-gold)]/75 transition-all h-full shadow-lg">
                    <div>
                      <div className="relative h-48 overflow-hidden">
                        <img
                          src={item.coverImage}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                        />
                        <span className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-[var(--bg-canvas)]/90 text-[var(--text-ink)] text-[11px] font-bold shadow-xs">
                          {item.difficulty}
                        </span>
                        <button
                          type="button"
                          aria-label={`Bookmark ${item.title}`}
                          onClick={() => setBookmarkedCatalog((p) => ({ ...p, [item.id]: !p[item.id] }))}
                          className="absolute top-3 right-3 w-8 h-8 rounded-full bg-[var(--bg-canvas)]/80 text-[var(--text-ink)] flex items-center justify-center shadow-xs"
                        >
                          <Heart className={`w-4 h-4 ${bookmarkedCatalog[item.id] ? 'fill-rose-500 text-rose-500' : ''}`} />
                        </button>
                        <span className="absolute bottom-3 right-3 px-2.5 py-1 rounded-lg bg-[var(--bg-canvas)]/88 text-[var(--text-ink)] text-[11px] font-mono-tabular font-semibold shadow-xs">
                          {item.durationLabel}
                        </span>
                      </div>

                      <div className="p-5 space-y-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nw-amber)]">
                          {item.planMode === 'single_project' ? 'Single Side Project' : 'Course × Project Roadmap'} · {item.category}
                        </p>
                        <h3 className="font-display text-lg font-bold text-[var(--nw-ink)] leading-snug">{item.title}</h3>
                        <p className="text-xs text-[var(--nw-muted)]">
                          {item.author} · {item.completions} completions · {item.publishedDate}
                        </p>
                      </div>
                    </div>

                    <div className="px-5 pb-5">
                      <button
                        type="button"
                        onClick={() => handleOpenCatalogItem(item)}
                        className="w-full py-2.5 rounded-xl space-pill-btn text-xs font-bold hover:bg-[var(--accent-gold)] hover:text-[#2c2119] transition-colors"
                      >
                        Start {item.planMode === 'single_project' ? 'Side Project' : 'Course × Project'}
                      </button>
                    </div>
                  </article>
                </ScrollReveal>
              ))}
            </div>
          </section>

          <section className="min-h-[55dvh] flex items-center justify-center py-10">
            <ScrollReveal>
              <div className="max-w-2xl text-center space-y-4 hero-open-text px-4">
                <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-[0.22em] text-[var(--accent-cobalt)]">
                  Ready When You Are
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-bold text-balance">
                  Architect a <span className="italic font-normal highlighter-mark">Custom Roadmap</span> Live
                </h2>
                <p className="text-sm text-[var(--nw-ink)] opacity-90 leading-relaxed font-medium">
                  Chat with the AI Architect on the left while your custom Single Side Project, Course × Project, or Multi-Project Roadmap constructs live on the right.
                </p>
                <div className="flex flex-wrap justify-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => setCreatorOpen(true)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--accent-gold)] text-[#2c2119] text-xs font-bold shadow-md hover:brightness-105"
                  >
                    <Rocket className="w-4 h-4" />
                    Launch Roadmap &amp; Project Creator
                  </button>
                  <button
                    type="button"
                    onClick={() => setStudioMode('workspace')}
                    className="px-5 py-2.5 rounded-xl sheer-dock text-xs font-semibold text-[var(--nw-ink)]"
                  >
                    Explore Active Sample Track
                  </button>
                </div>
              </div>
            </ScrollReveal>
          </section>
        </div>

        <RoadmapCreatorModal
          open={creatorOpen}
          byok={byok}
          onClose={() => setCreatorOpen(false)}
          onContinue={(payload) => {
            setCreatorOpen(false);
            setSplitInitPayload({
              topic: payload.topic,
              planMode: payload.planMode,
              attachmentText: payload.attachmentText,
            });
            setStudioMode('create_split');
          }}
        />
      </div>
    </AppleScrollyCanvas>
  );
}
