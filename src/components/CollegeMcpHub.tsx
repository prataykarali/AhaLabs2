import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  ExternalLink,
  FileUp,
  Globe,
  Link2,
  Search,
  Server,
  ShieldAlert,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import type { ByokKeys, CollegeCourse, MascotTone, McpToolSpec } from '../shared/types';
import { ClientApiError, apiGetJson, apiPostJson, uploadAndExtractFile } from '../lib/apiClient';
import { SAMPLE_COURSES } from '../data/demoPresets';
import { parseIcsDeadlines } from '../utils/whiteboardMath';
import { AppleScrollyCanvas, type ScrollyBeatChapter } from './AppleScrollyCanvas';
import { ScrollReveal } from './ScrollReveal';

const COLLEGE_CHAPTERS: ScrollyBeatChapter[] = [
  { id: 'col-hero', label: '01 · Syllabus Hub', targetPercent: 0 },
  { id: 'col-connect', label: '02 · Import & Cram', targetPercent: 0.48 },
  { id: 'col-mcp', label: '03 · Live MCP RPC', targetPercent: 0.94 },
];

interface CollegeMcpHubProps {
  courses: CollegeCourse[];
  byok: ByokKeys;
  mcpToken: string;
  onAddCourse: (course: CollegeCourse) => void;
  onLaunchCramBoard: (course: CollegeCourse, focusTopic?: string) => Promise<void>;
  onByokNeeded: (err: ClientApiError, retry: () => void) => void;
  onMascotReact: (mood: string, message: string, tone?: MascotTone) => void;
}

export function CollegeMcpHub({
  courses,
  byok,
  mcpToken,
  onAddCourse,
  onLaunchCramBoard,
  onByokNeeded,
  onMascotReact,
}: CollegeMcpHubProps) {
  const [activeConnector, setActiveConnector] = useState<'topic' | 'url' | 'ics' | 'file' | 'moodle'>('topic');
  const [topicQuery, setTopicQuery] = useState('');
  const [topicPreview, setTopicPreview] = useState<{
    summary: string;
    images: Array<{ url: string; title: string }>;
    resources: Array<{ id: string; title: string; url: string; source: string }>;
  } | null>(null);
  const [courseUrl, setCourseUrl] = useState('');
  const [icsUrl, setIcsUrl] = useState('');
  const [icsText, setIcsText] = useState('');
  const [moodleUrl, setMoodleUrl] = useState('');
  const [moodleToken, setMoodleToken] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [mcpTools, setMcpTools] = useState<McpToolSpec[]>([]);
  const [selectedTool, setSelectedTool] = useState('get_college_deadlines');
  const [toolArgsJson, setToolArgsJson] = useState('{}');
  const [toolOutput, setToolOutput] = useState<string>('');
  const [runningTool, setRunningTool] = useState(false);

  useEffect(() => {
    void apiPostJson<{ result?: { tools?: McpToolSpec[] } }>(
      '/api/mcp',
      { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      byok,
      { Authorization: `Bearer ${mcpToken}` }
    )
      .then((res) => {
        if (res.result?.tools) setMcpTools(res.result.tools);
      })
      .catch(() => {
        // Fallback when initializing
      });
  }, [byok, mcpToken]);

  const handleLoadSamples = () => {
    for (const c of SAMPLE_COURSES) onAddCourse(c);
    setStatusMessage('Loaded sample college syllabi & upcoming exam deadlines.');
    onMascotReact('Courses Loaded', 'Sample CS 301 & BIO 110 courses ready — launch any cram board!', 'celebrate');
  };

  const handleResearchTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topicQuery.trim() || isLoading) return;
    setIsLoading(true);
    setErrorMsg(null);
    setStatusMessage(null);

    const run = async () => {
      try {
        const res = await apiPostJson<{
          course: CollegeCourse;
          info: {
            summary: string;
            images: Array<{ url: string; title: string }>;
            resources: Array<{ id: string; title: string; url: string; source: string }>;
          };
        }>('/api/college/research-topic', { topic: topicQuery.trim() }, byok);
        onAddCourse(res.course);
        setTopicPreview(res.info);
        setTopicQuery('');
        setStatusMessage(
          `Built "${res.course.title}" with ${res.info.images.length} live web visual(s) and ${res.info.resources.length} study reference(s) — zero URL needed.`
        );
        onMascotReact('Topic Researched', `Fetched live web info & ${res.course.topics.length} exam targets!`, 'celebrate');
      } catch (err) {
        if (err instanceof ClientApiError && err.isByokRecoverable) {
          onByokNeeded(err, () => void run());
        } else {
          const msg = err instanceof Error ? err.message : 'Failed to research topic.';
          setErrorMsg(msg);
          onMascotReact('Notice', msg, 'warning');
        }
      } finally {
        setIsLoading(false);
      }
    };
    await run();
  };

  const handleScrapeUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!courseUrl.trim() || isLoading) return;
    setIsLoading(true);
    setErrorMsg(null);
    setStatusMessage(null);

    const run = async () => {
      try {
        const res = await apiPostJson<{ course: CollegeCourse; engine: string }>(
          '/api/college/scrape-url',
          { url: courseUrl.trim() },
          byok
        );
        onAddCourse(res.course);
        setCourseUrl('');
        setStatusMessage(`Extracted "${res.course.title}" via ${res.engine} + Goldfish URL verification.`);
        onMascotReact('Syllabus Parsed', `Extracted ${res.course.topics.length} study topics & traps!`, 'celebrate');
      } catch (err) {
        if (err instanceof ClientApiError && err.isByokRecoverable) {
          onByokNeeded(err, () => void run());
        } else {
          const msg = err instanceof Error ? err.message : 'Failed to scrape course URL.';
          setErrorMsg(msg);
          onMascotReact('Blocked', msg, 'warning');
        }
      } finally {
        setIsLoading(false);
      }
    };
    await run();
  };

  const handleImportIcs = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!icsUrl.trim() && !icsText.trim()) || isLoading) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      if (icsText.trim() && !icsUrl.trim()) {
        const deadlines = parseIcsDeadlines(icsText.trim());
        onAddCourse({
          id: `ics_${Date.now()}`,
          title: 'Imported Calendar Schedule',
          code: 'CAL-ICS',
          sourceType: 'ics',
          deadlines,
          topics: deadlines.map((d) => d.title).slice(0, 8),
          traps: [],
        });
        setIcsText('');
        setStatusMessage(`Imported ${deadlines.length} calendar deadlines.`);
      } else {
        const res = await apiPostJson<{ course: CollegeCourse }>(
          '/api/college/ics',
          { icsUrl: icsUrl.trim() || undefined, icsText: icsText.trim() || undefined },
          byok
        );
        onAddCourse(res.course);
        setIcsUrl('');
        setIcsText('');
        setStatusMessage(`Imported ${res.course.deadlines.length} calendar deadlines.`);
      }
      onMascotReact('Deadlines Synced', 'Imported calendar deadlines into your hub!', 'celebrate');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to parse ICS calendar.';
      setErrorMsg(msg);
      onMascotReact('ICS Notice', msg, 'warning');
    } finally {
      setIsLoading(false);
    }
  };

  const handleUploadSyllabus = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsLoading(true);
    setErrorMsg(null);
    setStatusMessage(null);

    const run = async () => {
      try {
        const extracted = await uploadAndExtractFile(file, byok);
        const res = await apiPostJson<{ course: CollegeCourse }>(
          '/api/college/parse-syllabus',
          { text: extracted.extractedText, fileName: extracted.fileName },
          byok
        );
        onAddCourse(res.course);
        setStatusMessage(`Parsed "${res.course.title}" (${res.course.topics.length} topics) via ${extracted.ocrEngine || 'Goldfish Gate'}.`);
        onMascotReact('Syllabus Uploaded', `Verified & extracted ${res.course.topics.length} topics from ${file.name}!`, 'celebrate');
      } catch (err) {
        if (err instanceof ClientApiError && err.isByokRecoverable) {
          onByokNeeded(err, () => void run());
        } else {
          const msg = err instanceof Error ? err.message : 'Failed to parse syllabus file.';
          setErrorMsg(msg);
          onMascotReact('Security Guard', msg, 'warning');
        }
      } finally {
        setIsLoading(false);
        e.target.value = '';
      }
    };
    await run();
  };

  const handleConnectMoodle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moodleUrl.trim() || !moodleToken.trim() || isLoading) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiPostJson<{ courses: CollegeCourse[] }>(
        '/api/college/moodle',
        { moodleUrl: moodleUrl.trim(), token: moodleToken.trim() },
        byok
      );
      for (const c of res.courses) onAddCourse(c);
      setStatusMessage(`Connected ${res.courses.length} Moodle courses.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to connect Moodle.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleRunMcpTool = async () => {
    if (runningTool) return;
    setRunningTool(true);
    try {
      const parsedArgs = toolArgsJson.trim() ? JSON.parse(toolArgsJson) : {};
      const res = await fetch('/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${mcpToken}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: { name: selectedTool, arguments: parsedArgs },
        }),
      });
      const json = await res.json();
      setToolOutput(JSON.stringify(json, null, 2));
    } catch (err) {
      setToolOutput(JSON.stringify({ error: err instanceof Error ? err.message : 'Invalid JSON arguments' }, null, 2));
    } finally {
      setRunningTool(false);
    }
  };

  const handleRefreshHealth = async () => {
    try {
      const res = await apiGetJson<{ egmGuardActive: boolean }>('/api/health');
      setStatusMessage(res.egmGuardActive ? 'Elephant-Goldfish Guard & MCP Endpoint healthy.' : 'Health verified.');
    } catch {
      // Ignore
    }
  };

  return (
    <AppleScrollyCanvas frameSet="college" chapters={COLLEGE_CHAPTERS}>
      <div className="max-w-7xl mx-auto px-4 md:px-8 pt-6 pb-16 space-y-10">
        {/* BEAT 1: Open-Air Left Hero Over Window Light (Studying Pixar Girl & Books Clear on Right) */}
        <section className="min-h-[76dvh] flex flex-col justify-between pt-4 pb-2">
          <div className="max-w-xl mr-auto space-y-3.5 hero-open-text">
            <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-[0.22em] text-[var(--accent-cobalt)]">
              College MCP Sync · Goldfish Protected
            </p>
            <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-balance leading-[1.06]">
              Import Syllabi, PDFs,{' '}
              <span className="italic font-normal highlighter-mark">Images &amp; Deadlines</span>
            </h1>
            <p className="text-sm text-[var(--text-ink)] opacity-90 leading-relaxed font-medium">
              Connect course pages, `.ics` calendars, PDF/image syllabi via Vision OCR, or Moodle LMS — vetted by Elephant-Goldfish Guard before launching your Exam Cram Board.
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleLoadSamples}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--accent-gold)] text-[#2c2119] text-xs font-bold hover:brightness-105 shadow-md"
              >
                <Sparkles className="w-4 h-4" />
                Load Sample Courses
              </button>
              <button
                type="button"
                onClick={() => void handleRefreshHealth()}
                className="px-3.5 py-2.5 rounded-xl sheer-dock text-xs font-semibold text-[var(--text-ink)]"
              >
                Verify Guard
              </button>
            </div>
          </div>

          <div className="sheer-dock rounded-3xl p-4 grid grid-cols-1 md:grid-cols-3 gap-4 mt-14">
            {[
              {
                label: '01 · Ingest Any Format',
                desc: 'Paste public course links, upload lecture slide images/PDFs, or drop .ics calendar schedules.',
              },
              {
                label: '02 · Goldfish Inspection',
                desc: 'Every file, image OCR payload, and external URL passes prompt-injection and SSRF checks.',
              },
              {
                label: '03 · One-Click Cram & MCP',
                desc: 'Click any topic tag to open a targeted Whiteboard Cram session or query deadlines from VS Code.',
              },
            ].map((step) => (
              <div key={step.label} className="space-y-1">
                <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-amber)]">
                  {step.label}
                </p>
                <p className="text-xs text-[var(--text-muted)] leading-snug">{step.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* BEAT 2: Connector Tabs + Synced Courses over Observatory Scene */}
        <section className="min-h-[85dvh] space-y-8">
          <div className="pixar-card rounded-3xl p-6 space-y-5">
            <div className="flex flex-wrap gap-2 border-b border-[var(--border-subtle)] pb-4">
              {[
                { id: 'topic' as const, label: 'Topic Research (No URL)', icon: Search },
                { id: 'url' as const, label: 'Optional Web URL', icon: Globe },
                { id: 'file' as const, label: 'PDF / Image / Text File', icon: FileUp },
                { id: 'ics' as const, label: 'ICS Calendar Feed', icon: Calendar },
                { id: 'moodle' as const, label: 'Moodle Token', icon: Server },
              ].map((tab) => {
                const Icon = tab.icon;
                const active = activeConnector === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveConnector(tab.id)}
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                      active ? 'bg-[var(--accent-gold)] text-[#2c2119] shadow-xs' : 'space-pill-btn'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

        {activeConnector === 'topic' && (
          <div className="space-y-4">
            <form onSubmit={handleResearchTopic} className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-3.5" />
                <input
                  type="text"
                  value={topicQuery}
                  onChange={(e) => setTopicQuery(e.target.value)}
                  placeholder="Enter any subject or course (e.g. Operating Systems Virtual Memory, Organic Chemistry)"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl space-input text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={isLoading || !topicQuery.trim()}
                className="px-5 py-2.5 rounded-xl bg-[var(--accent-cobalt)] text-white text-xs font-bold disabled:opacity-50"
              >
                {isLoading ? 'Fetching Info & Visuals…' : 'Research Topic'}
              </button>
            </form>

            {topicPreview && (topicPreview.images.length > 0 || topicPreview.summary) && (
              <div className="rounded-2xl p-4 space-y-3 bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                {topicPreview.summary && (
                  <p className="text-xs text-[var(--text-ink)] leading-relaxed">{topicPreview.summary}</p>
                )}
                {topicPreview.images.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {topicPreview.images.slice(0, 3).map((img) => (
                      <div key={img.url} className="rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                        <img
                          src={img.url}
                          alt={img.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-28 object-cover"
                        />
                        <p className="px-2.5 py-1.5 text-[11px] font-semibold truncate">{img.title}</p>
                      </div>
                    ))}
                  </div>
                )}
                {topicPreview.resources.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {topicPreview.resources.slice(0, 4).map((res) => (
                      <a
                        key={res.id}
                        href={res.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg space-pill-btn text-[11px] font-semibold"
                      >
                        <span className="truncate max-w-[180px]">{res.title}</span>
                        <ExternalLink className="w-3 h-3 text-[var(--accent-cobalt)] shrink-0" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeConnector === 'url' && (
          <form onSubmit={handleScrapeUrl} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Link2 className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-3.5" />
              <input
                type="url"
                value={courseUrl}
                onChange={(e) => setCourseUrl(e.target.value)}
                placeholder="https://ocw.mit.edu/... or public syllabus link"
                className="w-full pl-10 pr-4 py-2.5 rounded-xl space-input text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={isLoading || !courseUrl.trim()}
              className="px-5 py-2.5 rounded-xl bg-[var(--accent-cobalt)] text-white text-xs font-bold disabled:opacity-50"
            >
              {isLoading ? 'Extracting…' : 'Extract Syllabus'}
            </button>
          </form>
        )}

        {activeConnector === 'file' && (
          <div className="space-y-3">
            <label className="block text-xs text-[var(--text-muted)]">
              Upload syllabus PDF, photo/screenshot (PNG/JPG/WEBP), Markdown, or TXT. Audited by Elephant-Goldfish &amp; processed via NVIDIA Vision OCR / unpdf.
            </label>
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv"
              onChange={(e) => void handleUploadSyllabus(e)}
              disabled={isLoading}
              className="block w-full text-xs text-[var(--text-muted)] file:mr-4 file:py-2.5 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-[var(--accent-gold)] file:text-[#070B14] hover:file:brightness-105"
            />
          </div>
        )}

        {activeConnector === 'ics' && (
          <form onSubmit={handleImportIcs} className="space-y-3">
            <input
              type="url"
              value={icsUrl}
              onChange={(e) => setIcsUrl(e.target.value)}
              placeholder="Optional public .ics calendar URL"
              className="w-full px-3.5 py-2.5 rounded-xl space-input text-sm"
            />
            <textarea
              rows={3}
              value={icsText}
              onChange={(e) => setIcsText(e.target.value)}
              placeholder="Or paste raw BEGIN:VEVENT ... END:VEVENT calendar block"
              className="w-full px-3.5 py-2.5 rounded-xl space-input text-xs font-mono-tabular"
            />
            <button
              type="submit"
              disabled={isLoading || (!icsUrl.trim() && !icsText.trim())}
              className="px-5 py-2.5 rounded-xl bg-[var(--accent-cobalt)] text-white text-xs font-bold disabled:opacity-50"
            >
              Import Deadlines
            </button>
          </form>
        )}

        {activeConnector === 'moodle' && (
          <form onSubmit={handleConnectMoodle} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="url"
              value={moodleUrl}
              onChange={(e) => setMoodleUrl(e.target.value)}
              placeholder="https://lms.youruniversity.edu"
              className="px-3.5 py-2.5 rounded-xl space-input text-sm"
            />
            <input
              type="password"
              value={moodleToken}
              onChange={(e) => setMoodleToken(e.target.value)}
              placeholder="Moodle REST wstoken"
              className="px-3.5 py-2.5 rounded-xl space-input text-sm"
            />
            <button
              type="submit"
              disabled={isLoading || !moodleUrl.trim() || !moodleToken.trim()}
              className="px-5 py-2.5 rounded-xl bg-[var(--accent-cobalt)] text-white text-xs font-bold disabled:opacity-50"
            >
              Sync Moodle
            </button>
          </form>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="rounded-2xl px-4 py-3 text-xs flex items-start gap-2"
            style={{
              backgroundColor: 'var(--alert-rose-bg)',
              border: '1px solid var(--alert-rose-border)',
              color: 'var(--alert-rose-text)',
            }}
          >
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}
        {statusMessage && (
          <div
            className="rounded-2xl px-4 py-3 text-xs"
            style={{
              backgroundColor: 'var(--alert-emerald-bg)',
              border: '1px solid var(--alert-emerald-border)',
              color: 'var(--alert-emerald-text)',
            }}
          >
            {statusMessage}
          </div>
        )}
          </div>

          {/* Synced Courses */}
          <div className="space-y-4">
            <div className="flex items-center justify-between hero-open-text px-1">
              <h2 className="font-display text-2xl sm:text-3xl font-bold">Synced Courses &amp; Exam Cram Targets</h2>
              <span className="text-xs font-mono-tabular font-semibold px-3 py-1 rounded-full sheer-dock">
                {courses.length} course(s)
              </span>
            </div>

            {courses.length === 0 ? (
              <div className="pixar-card rounded-3xl p-8 text-center space-y-2">
                <p className="text-base font-semibold">No courses synced yet</p>
                <p className="text-sm text-[var(--text-muted)]">
                  Upload a PDF/image syllabus, paste a public course link, or click &ldquo;Load Sample Courses&rdquo;.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {courses.map((course, idx) => (
                  <ScrollReveal key={course.id} delayMs={(idx % 2) * 80}>
                    <article className="pixar-card rounded-3xl p-6 flex flex-col justify-between space-y-5 h-full">
                      <div className="space-y-4">
                        <div>
                          <p className="text-xs font-mono-tabular font-semibold text-[var(--accent-cobalt)]">
                            {course.code} · {course.sourceType.toUpperCase()}
                          </p>
                          <h3 className="font-display text-xl font-bold">{course.title}</h3>
                        </div>

                        {course.deadlines.length > 0 && (
                          <ul className="space-y-1.5">
                            {course.deadlines.slice(0, 4).map((dl) => (
                              <li
                                key={dl.id}
                                className="flex items-center justify-between gap-3 text-xs py-1.5 border-b border-[var(--border-subtle)] last:border-0"
                              >
                                <span className="font-medium truncate">{dl.title}</span>
                                <span className="font-mono-tabular text-[var(--accent-coral)] shrink-0">
                                  {dl.kind.toUpperCase()} · {dl.dueDate}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}

                        {course.topics.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {course.topics.slice(0, 6).map((topic) => (
                              <button
                                key={topic}
                                type="button"
                                onClick={() => void onLaunchCramBoard(course, topic)}
                                className="px-2.5 py-1 rounded-lg space-pill-btn hover:bg-[var(--accent-gold)] hover:text-[#2c2119] text-xs font-medium transition-colors"
                              >
                                {topic}
                              </button>
                            ))}
                          </div>
                        )}

                        {course.traps.length > 0 && (
                          <div
                            className="rounded-2xl p-3 space-y-1"
                            style={{
                              backgroundColor: 'var(--alert-amber-bg)',
                              border: '1px solid var(--alert-amber-border)',
                            }}
                          >
                            <p className="text-xs font-bold flex items-center gap-1.5" style={{ color: 'var(--alert-amber-title)' }}>
                              <AlertTriangle className="w-3.5 h-3.5" />
                              Exam Trap Alert
                            </p>
                            <p className="text-xs" style={{ color: 'var(--alert-amber-text)' }}>
                              {course.traps[0]}
                            </p>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => void onLaunchCramBoard(course)}
                        className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--accent-gold)] text-[#2c2119] text-xs font-bold hover:brightness-105 shadow-xs"
                      >
                        <Zap className="w-3.5 h-3.5" />
                        Launch Cram Board
                      </button>
                    </article>
                  </ScrollReveal>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* BEAT 3: Live MCP Inspector over Backpack Observatory */}
        <section className="min-h-[55dvh] flex items-center">
          <div className="pixar-card rounded-3xl p-6 w-full space-y-4">
            <h2 className="font-display text-2xl font-bold flex items-center gap-2">
              <Terminal className="w-5 h-5 text-[var(--accent-cobalt)]" />
              Live College &amp; Study MCP Tool Inspector
            </h2>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              <div className="lg:col-span-5 space-y-3">
                <select
                  value={selectedTool}
                  onChange={(e) => {
                    const name = e.target.value;
                    setSelectedTool(name);
                    if (name === 'scrape_college_syllabus') {
                      setToolArgsJson(JSON.stringify({ url: 'https://example.com' }, null, 2));
                    } else if (name === 'discover_study_resources') {
                      setToolArgsJson(JSON.stringify({ query: 'Dynamic programming memoization tutorial' }, null, 2));
                    } else {
                      setToolArgsJson('{}');
                    }
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl space-input text-sm font-mono-tabular"
                >
                  {(mcpTools.length > 0
                    ? mcpTools
                    : [
                        { name: 'get_college_deadlines', description: 'List synced college deadlines' },
                        { name: 'get_today_milestone', description: 'Fetch active roadmap milestone' },
                      ]
                  ).map((t) => (
                    <option key={t.name} value={t.name}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <textarea
                  rows={3}
                  value={toolArgsJson}
                  onChange={(e) => setToolArgsJson(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl space-input text-xs font-mono-tabular"
                />
                <button
                  type="button"
                  onClick={handleRunMcpTool}
                  disabled={runningTool}
                  className="px-4 py-2 rounded-xl bg-[var(--accent-cobalt)] text-white text-xs font-bold shadow-xs"
                >
                  {runningTool ? 'Executing RPC…' : 'Run MCP Tool'}
                </button>
              </div>
              <div className="lg:col-span-7">
                <pre className="rounded-2xl bg-[var(--bg-code)] border border-[var(--border-subtle)] text-[var(--text-on-code)] p-4 text-xs font-mono-tabular overflow-x-auto max-h-[220px]">
                  {toolOutput || '// Click "Run MCP Tool" to inspect the live JSON-RPC 2.0 response'}
                </pre>
              </div>
            </div>
          </div>
        </section>
      </div>
    </AppleScrollyCanvas>
  );
}
