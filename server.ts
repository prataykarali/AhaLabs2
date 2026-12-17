import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import type {
  BoardPrimitive,
  BoardStep,
  CollegeCourse,
  LectureDepth,
  LessonMode,
  QuizQuestion,
  RoadmapPlan,
  RoadmapPlanMode,
  ScaffoldFile,
  StudyResource,
  WhiteboardLesson,
} from './src/shared/types';
import {
  classifyLectureSize,
  ensureFullBoardSpread,
  isLongLecture,
  parseIcsDeadlines,
  sanitizeRelativeFilePath,
} from './src/utils/whiteboardMath';
import { verifyFirebaseIdToken } from './server/authSecurity';
import { synthesizeEdgeTtsBuffer } from './server/edgeTts';
import { auditTextWithGoldfish, auditUrlWithGoldfish } from './server/egmSecurityGuard';
import { processUploadedAttachment } from './server/fileProcessor';
import { callSmartAiJson, callSmartAiText, isGeminiConfigured } from './server/geminiClient';
import { handleGetWorkspaceState, handleMcpRpc, handleMcpSync } from './server/mcpServer';
import { ApiQuotaError, type NvidiaRequestContext } from './server/nvidiaClient';
import { getFramesManifest } from './server/omniMedia';
import {
  adaptiveScrapeUrl,
  extractTopicKeywords,
  fetchKeylessTopicInfo,
  scrapeGraphExtractSyllabus,
  searchTavilyStudyResources,
} from './server/scraperAndTavily';
import { assertSafeExternalUrl, fetchSafeExternal } from './server/urlSecurity';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Lightweight per-IP sliding window rate limiter
function rateLimit(maxPerMinute: number) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'local';
    const now = Date.now();
    const existing = buckets.get(ip);
    if (!existing || now > existing.resetAt) {
      buckets.set(ip, { count: 1, resetAt: now + 60_000 });
      return next();
    }
    if (existing.count >= maxPerMinute) {
      return res.status(429).json({
        errorCode: 'QUOTA_EXCEEDED',
        message: 'Too many requests in a minute. Please pause briefly and try again.',
      });
    }
    existing.count += 1;
    next();
  };
}

function getNvidiaCtx(req: Request): NvidiaRequestContext {
  return {
    apiKey: req.header('x-user-nvidia-key')?.trim() || undefined,
    baseUrl: req.header('x-user-nvidia-base-url')?.trim() || undefined,
  };
}

function sendRouteError(res: Response, err: unknown) {
  if (err instanceof ApiQuotaError) {
    return res.status(err.status).json({
      errorCode: err.errorCode,
      provider: err.provider,
      message: err.message,
    });
  }
  const message = err instanceof Error ? err.message : 'Unexpected server error.';
  console.error('[Ahaboard Server Error]', message);
  if (/\b503\b|high demand|overloaded|UNAVAILABLE/i.test(message)) {
    return res.status(503).json({
      errorCode: 'SERVICE_UNAVAILABLE',
      message: 'The AI service is experiencing a temporary high-demand spike. Please wait a moment and click retry.',
    });
  }
  return res.status(500).json({
    errorCode: 'INTERNAL_ERROR',
    message,
  });
}

function toProxiedImageUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (
      u.hostname === 'upload.wikimedia.org' ||
      u.hostname === 'commons.wikimedia.org' ||
      u.hostname === 'thumb.wikimedia.org' ||
      u.hostname.endsWith('.wikimedia.org')
    ) {
      return `/api/media/image-proxy?url=${encodeURIComponent(rawUrl)}`;
    }
  } catch {
    // fallback
  }
  return rawUrl;
}

function sanitizeSteps(
  rawSteps: Partial<BoardStep>[] | undefined,
  fallbackTitle: string,
  liveImages: Array<{ url: string; title: string }> = []
): BoardStep[] {
  const list = Array.isArray(rawSteps) && rawSteps.length > 0 ? rawSteps : [];
  const cleaned: BoardStep[] = list.map((s, idx) => {
    const rawPrims = Array.isArray(s.primitives) ? (s.primitives as BoardPrimitive[]) : [];
    const allowedLiveUrls = new Set(liveImages.map((im) => im.url));
    const safePrims = rawPrims
      .filter((p) => p && typeof p.type === 'string' && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
      .map((p, pIdx) => {
        let resolvedUrl = p.url;
        if (p.type === 'image') {
          if (!resolvedUrl || !allowedLiveUrls.has(resolvedUrl)) {
            const fallbackImg = liveImages[idx % Math.max(1, liveImages.length)];
            resolvedUrl = fallbackImg?.url;
          }
        }
        return {
          ...p,
          id: p.id || `p_${idx + 1}_${pIdx + 1}`,
          x: Number(p.x),
          y: Number(p.y),
          ...(p.x2 !== undefined ? { x2: Number(p.x2) } : {}),
          ...(p.y2 !== undefined ? { y2: Number(p.y2) } : {}),
          ...(p.cx !== undefined ? { cx: Number(p.cx) } : {}),
          ...(p.cy !== undefined ? { cy: Number(p.cy) } : {}),
          ...(p.w !== undefined ? { w: Number(p.w) } : {}),
          ...(p.h !== undefined ? { h: Number(p.h) } : {}),
          ...(p.r !== undefined ? { r: Number(p.r) } : {}),
          ...(resolvedUrl ? { url: toProxiedImageUrl(resolvedUrl) } : {}),
        };
      });

    // Inject verified live educational web diagram cleanly in the center column if AI didn't place one
    if (liveImages.length > 0 && idx < liveImages.length && !safePrims.some((p) => p.type === 'image')) {
      const img = liveImages[idx];
      safePrims.push({
        id: `live_img_${idx + 1}`,
        type: 'image',
        x: 490,
        y: 240,
        w: 430,
        h: 260,
        color: '#2563EB',
        url: toProxiedImageUrl(img.url),
        label: img.title.slice(0, 44),
      });
    }

    return {
      id: s.id || `step_${idx + 1}`,
      stepNumber: idx + 1,
      title: (s.title || `${fallbackTitle} · Part ${idx + 1}`).slice(0, 80),
      spokenNarration:
        (s.spokenNarration || `Let's examine ${s.title || fallbackTitle} step by step on the whiteboard.`).slice(0, 900),
      ...(s.socraticPrompt ? { socraticPrompt: s.socraticPrompt } : {}),
      ...(s.checkpointQuizId ? { checkpointQuizId: s.checkpointQuizId } : {}),
      primitives: ensureFullBoardSpread(safePrims),
    };
  });

  return cleaned;
}

function sanitizeQuizzes(rawQuizzes: Partial<QuizQuestion>[] | undefined): QuizQuestion[] {
  if (!Array.isArray(rawQuizzes)) return [];
  return rawQuizzes
    .filter((q) => q && q.question && Array.isArray(q.options) && q.options.length >= 2)
    .slice(0, 4)
    .map((q, idx) => ({
      id: q.id || `q_${idx + 1}`,
      question: String(q.question).slice(0, 260),
      options: q.options!.slice(0, 4).map((o) => String(o).slice(0, 140)),
      correctIndex: Math.max(0, Math.min((q.options?.length ?? 1) - 1, Number(q.correctIndex ?? 0))),
      trapNote: String(q.trapNote || 'Double-check the exact definitions and edge conditions.').slice(0, 220),
      explanation: String(q.explanation || 'Review the highlighted diagram step on the board.').slice(0, 320),
    }));
}

const WHITEBOARD_SYSTEM_PROMPT = `You are Ahaboard Studio's Visual Handwritten Whiteboard Professor.
Return STRICT valid JSON only (no markdown fences, no commentary outside JSON).

CRITICAL FULL-BOARD HANDWRITTEN LAYOUT RULES (1400px wide edge-to-edge, y from 28 to 560 per step):
- USE THE ENTIRE BOARD WIDTH FROM LEFT EDGE TO RIGHT EDGE (x from 28 to 1372). NEVER cluster everything only in the center!
- Compose EVERY step as a clean, breathable 3-column handwritten notebook page (just like a live professor writing on a giant ivory whiteboard):
  * LEFT COLUMN (x: 28..455): Big handwritten heading (type "text", fontSize: 32, handwritten: true, y: 48), warm yellow highlighted key phrase (type "highlight", color: "#FEF08A", y: 80, w: 420, h: 52), and handwritten notes / bullet distinctions (type "callout", y: 155, w: 425, h: 240)
  * CENTER COLUMN (x: 490..925): Visual diagram — either a verified live web "image" (w: 430, h: 270) OR connected "object" / "rect" nodes with "arrow"s / "axes"+"curve", plus a crisp handwritten formula or mechanism label below (y: 355..510)
  * RIGHT COLUMN (x: 965..1372): "Today's Path" numbered outline (Step 1) OR worked example / key distinction / mental model notes (type "callout", y: 36, w: 405, h: 260) and a crisp summary or comparison below (y: 330..510)
- Keep EVERY step vertically tight (y: 28..540) because steps append continuously down the infinite whiteboard — avoid huge empty vertical gaps!
- Never overlap primitives! Keep clear column gutters (455→490 and 925→965) and vertical spacing.
- Use natural fountain-pen colors on ivory paper: "#111827" (ink), "#2563EB" (cobalt), "#059669" (emerald), "#D97706" (amber), "#7C3AED" (violet), "#DC2626" (coral).
- Allowed primitive types: "highlight", "object", "rect", "circle", "arrow", "line", "axes", "curve", "barChart", "grid", "callout", "codebox", "text", "image".
- Allowed objectKind values: "cpu", "cloud", "database", "neural_net", "molecule", "rocket", "browser", "cell", "circuit", "force_block", "server", "user".
- Include 2 sharp conceptual MCQ quiz questions in "quiz" (3 or 4 concise options each) and attach their exact "id" to "checkpointQuizId" on step 1 and the last step so the board writes the quiz in handwriting and waits for the student's radio selection.`;

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '16mb' }));

  // 1. Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: isGeminiConfigured(),
      egmGuardActive: true,
      liveSearchMode: isGeminiConfigured() ? 'gemini-google-search+wikimedia' : 'keyless-wikimedia-ddg',
    });
  });

  // 2. Auth session check
  app.get('/api/auth/session', async (req, res) => {
    const token = req.header('x-firebase-id-token')?.trim();
    if (!token) {
      return res.json({ authenticated: false, message: 'Sign in with Google to enable cloud sync.' });
    }
    try {
      const identity = await verifyFirebaseIdToken(token);
      return res.json({ authenticated: true, uid: identity.uid, email: identity.email });
    } catch (err) {
      return res.json({
        authenticated: false,
        message: err instanceof Error ? err.message : 'Unable to verify Firebase session token.',
      });
    }
  });

  // 3. Media frames manifest
  app.get('/api/media/frames', (_req, res) => {
    res.json(getFramesManifest());
  });

  // 4. Safe educational image proxy (Wikimedia/Wikipedia -> same-origin for SVG & PNG export)
  app.get('/api/media/image-proxy', rateLimit(120), async (req, res) => {
    try {
      const rawUrl = String(req.query.url || '').trim();
      if (!rawUrl) return res.status(400).send('Missing url');
      const parsed = await assertSafeExternalUrl(rawUrl, { allowHttp: false });
      const allowedHosts = new Set([
        'upload.wikimedia.org',
        'commons.wikimedia.org',
        'thumb.wikimedia.org',
        'en.wikipedia.org',
      ]);
      if (!allowedHosts.has(parsed.hostname) && !parsed.hostname.endsWith('.wikimedia.org')) {
        return res.status(403).send('Host not allowed for whiteboard image proxy.');
      }
      const upstream = await fetchSafeExternal(parsed.toString(), {
        headers: { 'User-Agent': 'AhaboardStudio/1.0 (educational whiteboard)' },
        signal: AbortSignal.timeout(7000),
      });
      if (!upstream.ok) {
        return res.status(502).send('Upstream image unavailable');
      }
      const contentType = upstream.headers.get('content-type') || 'image/jpeg';
      if (!/^image\/(png|jpeg|jpg|webp|gif)/i.test(contentType)) {
        return res.status(415).send('Unsupported image content type');
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buf);
    } catch {
      res.status(502).send('Image proxy error');
    }
  });

  // 5. Upload & OCR / PDF extraction
  app.post('/api/upload/extract', rateLimit(30), async (req, res) => {
    try {
      const { fileName, mimeType, base64Data } = req.body as {
        fileName?: string;
        mimeType?: string;
        base64Data?: string;
      };
      if (!fileName || !base64Data) {
        return res.status(400).json({ errorCode: 'VALIDATION_ERROR', message: 'Missing fileName or file content.' });
      }
      const attachment = await processUploadedAttachment({
        fileName,
        mimeType: mimeType || 'application/octet-stream',
        base64Data,
        ctx: getNvidiaCtx(req),
      });
      res.json({ ok: true, attachment });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  // 6. Keyless Live Web Topic Research & Images (NO URL and NO Scrapling required!)
  app.post('/api/research/topic', rateLimit(60), async (req, res) => {
    try {
      const { topic } = req.body as { topic?: string };
      if (!topic?.trim()) {
        return res.status(400).json({ message: 'Please enter a topic to research.' });
      }
      const audit = await auditTextWithGoldfish(topic, { ctx: getNvidiaCtx(req), deepModelCheck: false });
      if (!audit.safe) {
        return res.status(400).json({ errorCode: 'EGM_SECURITY_BLOCK', message: audit.reason });
      }
      const info = await fetchKeylessTopicInfo(topic.trim());
      res.json({ info });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  // 7. Whiteboard Lecture Generation (Full 1400x840 Left-to-Right + Live Web Diagrams + MCQ Checkpoints)
  app.post('/api/tutor/lesson', rateLimit(30), async (req, res) => {
    try {
      const {
        mode = 'topic',
        lectureDepth = 'auto',
        prompt = '',
        language = 'English',
        sourceUrl,
        attachmentName,
        attachmentText,
        attachmentImageDataUrl,
      } = req.body as {
        mode?: LessonMode;
        lectureDepth?: LectureDepth;
        prompt?: string;
        language?: string;
        sourceUrl?: string;
        attachmentName?: string;
        attachmentText?: string;
        attachmentImageDataUrl?: string;
      };

      const cleanPrompt = prompt.trim() || (attachmentName ? `Teach and explain ${attachmentName}` : '');
      if (!cleanPrompt && !sourceUrl?.trim() && !attachmentText) {
        return res.status(400).json({
          errorCode: 'VALIDATION_ERROR',
          message: 'Please enter a topic or attach study material to start your whiteboard.',
        });
      }

      const audit = await auditTextWithGoldfish(`${cleanPrompt}\n${attachmentText || ''}`, {
        ctx: getNvidiaCtx(req),
        deepModelCheck: false,
      });
      if (!audit.safe) {
        return res.status(400).json({ errorCode: 'EGM_SECURITY_BLOCK', message: audit.reason });
      }

      // Parallel live web research capped at 2.4s so Stage-1 ALWAYS launches well under 15 seconds!
      const raceFallback = <T,>(p: Promise<T>, fallback: T, ms: number): Promise<T> =>
        Promise.race([
          p.catch(() => fallback),
          new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
        ]);

      const emptyLiveInfo = {
        keywords: cleanPrompt,
        summary: '',
        facts: [] as string[],
        images: [] as Array<{ url: string; title: string; source: 'wikipedia' | 'wikimedia-commons' }>,
        resources: [] as StudyResource[],
      };

      const [liveInfo, scrapedPage] = await Promise.all([
        raceFallback(fetchKeylessTopicInfo(cleanPrompt || sourceUrl || 'visual explanation'), emptyLiveInfo, 1200),
        sourceUrl?.trim() ? raceFallback(adaptiveScrapeUrl(sourceUrl.trim()), null, 2500) : Promise.resolve(null),
      ]);

      // Ultra-fast Stage-1: 1 crisp full-canvas Step 1 + 1 checkpoint quiz + concept scope sizing launches in ~5-10s (under 15s!),
      // while remaining chapters stream seamlessly up to 15-40 mins!
      const initialStepCount = 1;

      const userPrompt = `Create Stage-1 of an interactive visual whiteboard lecture in ${language}.
Topic: "${cleanPrompt}"
Teaching Mode: ${mode} (${
        mode === 'homework'
          ? 'Socratic coaching: guide with a socraticPrompt question without spoiling the final answer'
          : mode === 'exam'
            ? 'Exam cram: emphasize high-yield formulas, classic exam traps, and a sharp quiz checkpoint'
            : 'First-principles visual explanation with concrete intuition and diagrams'
      })
Concept Size Assessment: Judge honestly whether "${cleanPrompt}" is a "small" focused concept (10-15 min, 3-4 chapters), "medium" core concept (16-25 min, 5-6 chapters), or "big" deep system/topic (28-40 min max, 6-8 chapters).
Target Stage-1 Steps: ${initialStepCount} rich handwritten opening canvas (6–8 well-spaced primitives across ALL 3 columns x=28..1372 and y=30..530):
  1) Left column (x:28..455): big handwritten title "text" (fontSize:32, handwritten:true), yellow "highlight" key definition, and handwritten "callout" core intuition notes.
  2) Center column (x:490..925): main visual diagram (use the Verified Live Web Image below if provided at x:490, y:36, w:430, h:275, PLUS a crisp equation/mechanism box below it at x:490, y:340, w:430, h:130; or if no image, draw 2 connected visual objects + arrow + equation).
  3) Right column (x:965..1372): "Today's Path" numbered roadmap "callout" at x:965, y:36, w:405, h:260 plus a crisp "Key Insight" callout below at x:965, y:330, w:405, h:150.

Live Web Context:
Summary: ${(liveInfo.summary || 'None').slice(0, 260)}
Key Facts: ${liveInfo.facts.slice(0, 2).join(' | ') || 'None'}
${
  liveInfo.images.length > 0
    ? `Verified Live Web Image (place in Center Column at x:490, y:36, w:430, h:275):
- url: "${liveInfo.images[0].url}", label: "${liveInfo.images[0].title}"`
    : ''
}
${scrapedPage ? `Scraped Source (${scrapedPage.title}):\n${scrapedPage.extractedText.slice(0, 1400)}` : ''}
${attachmentText ? `Attached Document (${attachmentName || 'file'}):\n${attachmentText.slice(0, 1400)}` : ''}

Return STRICT JSON matching this exact shape:
{
  "title": "Concise engaging lecture title",
  "subject": "Short 1-3 word subject name",
  "conceptScope": "small | medium | big",
  "estimatedMinutes": 22,
  "plannedChapters": 5,
  "syllabusOutline": ["Chapter 1: ...", "Chapter 2: ...", "Chapter 3: ...", "Chapter 4: ...", "Chapter 5: ..."],
  "traps": ["2 common misconceptions or exam traps"],
  "quiz": [
    {
      "id": "q_1",
      "question": "Sharp conceptual multiple-choice question?",
      "options": ["Option A", "Option B", "Option C"],
      "correctIndex": 1,
      "trapNote": "Why the distractor is a common mistake",
      "explanation": "Clear 1-2 sentence explanation"
    }
  ],
  "steps": [
    {
      "id": "step_1",
      "stepNumber": 1,
      "title": "Short step title",
      "spokenNarration": "Natural warm 2-3 sentence spoken teacher narration explaining what is being written live from left to right.",
      "socraticPrompt": "${mode === 'homework' ? 'Guiding question for the student to think through' : ''}",
      "checkpointQuizId": "q_1",
      "primitives": [
        { "id": "s1_t", "type": "text", "x": 28, "y": 54, "w": 425, "fontSize": 32, "handwritten": true, "color": "#111827", "label": "What Is ...?" },
        { "id": "s1_h", "type": "highlight", "x": 28, "y": 82, "w": 420, "h": 52, "color": "#FEF08A", "label": "Core highlighted definition" }
      ]
    }
  ]
}`;

      const { data, modelUsed } = await callSmartAiJson<{
        title?: string;
        subject?: string;
        conceptScope?: string;
        estimatedMinutes?: number;
        plannedChapters?: number;
        syllabusOutline?: string[];
        traps?: string[];
        quiz?: Partial<QuizQuestion>[];
        steps?: Partial<BoardStep>[];
      }>({
        role: 'tutor_fast',
        systemInstruction: WHITEBOARD_SYSTEM_PROMPT,
        prompt: userPrompt,
        imageDataUrl: attachmentImageDataUrl,
        maxTokens: 2400,
        thinkingLevel: 'minimal',
        timeoutMs: 14500,
        ctx: getNvidiaCtx(req),
      });

      const title = (data.title || cleanPrompt.slice(0, 70) || 'Interactive Whiteboard Lecture').trim();
      const quiz = sanitizeQuizzes(data.quiz);
      const steps = sanitizeSteps(data.steps, title, liveInfo.images);
      const sizePlan = classifyLectureSize({
        prompt: cleanPrompt,
        manualDepth: lectureDepth,
        aiScope: data.conceptScope,
        aiEstimatedMinutes: typeof data.estimatedMinutes === 'number' ? data.estimatedMinutes : undefined,
        aiPlannedChapters: typeof data.plannedChapters === 'number' ? data.plannedChapters : undefined,
        hasAttachment: Boolean(attachmentText || attachmentImageDataUrl || sourceUrl),
      });

      // Wire checkpoint quiz onto Step 1 if not explicitly assigned so interactive quiz works reliably
      if (quiz.length > 0 && steps.length > 0 && !steps.some((s) => s.checkpointQuizId)) {
        steps[0].checkpointQuizId = quiz[0].id;
      }

      const lesson: WhiteboardLesson = {
        id: `board_${Date.now()}`,
        mode,
        lectureDepth: lectureDepth === 'auto' ? (sizePlan.scope === 'big' ? 'deep' : sizePlan.scope === 'small' ? 'quick' : 'standard') : lectureDepth,
        conceptScope: sizePlan.scope,
        plannedChapters: sizePlan.plannedChapters,
        estimatedMinutes: sizePlan.estimatedMinutes,
        longLectureWarning: isLongLecture(sizePlan.estimatedMinutes),
        elapsedSeconds: 0,
        syllabusOutline:
          Array.isArray(data.syllabusOutline) && data.syllabusOutline.length > 0
            ? data.syllabusOutline.slice(0, sizePlan.plannedChapters)
            : steps.map((s, i) => `Chapter ${i + 1}: ${s.title}`),
        // Always seamlessly expand deeper chapters right after fast Stage-1 opens!
        hasMoreChapters: steps.length < sizePlan.plannedChapters,
        title,
        subject: data.subject || extractTopicKeywords(cleanPrompt) || 'Visual Study',
        language,
        prompt: cleanPrompt,
        steps,
        transcript: steps.map((s, idx) => ({
          id: `tr_${Date.now()}_${idx}`,
          speaker: 'tutor',
          text: s.spokenNarration,
          stepIndex: idx,
          timestamp: new Date().toISOString(),
        })),
        quiz,
        traps: Array.isArray(data.traps) ? data.traps.slice(0, 4) : [],
        modelUsed,
      };

      res.json({ lesson, liveInfo });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  // 8. Expand Whiteboard Chapters progressively (fast background streaming for 15–40 min lectures)
  app.post('/api/tutor/lesson/expand', rateLimit(30), async (req, res) => {
    try {
      const { lesson, chapterIndex = 1 } = req.body as {
        lesson?: WhiteboardLesson;
        chapterIndex?: number;
      };
      if (!lesson) {
        return res.status(400).json({ message: 'Missing lesson context.' });
      }

      const existingTitles = lesson.steps.map((s) => s.title).join(', ');
      const upcomingChapters = (lesson.syllabusOutline ?? []).slice(lesson.steps.length, lesson.steps.length + 2);
      const prompt = `Continue this live handwritten whiteboard lecture in ${lesson.language} on "${lesson.title}".
Already covered steps: ${existingTitles}.
Next chapters to teach: ${upcomingChapters.length > 0 ? upcomingChapters.join(' -> ') : `Chapter ${chapterIndex + 1} deep dive & worked example`}.
Generate 2 rich next steps using our clean non-overlapping 3-COLUMN 1400px layout (Left x:28..455 title + yellow highlight + callout notes; Center x:490..925 visual diagram/objects/chart + mechanism/equation; Right x:965..1372 worked example/codebox + key takeaway, y:30..520), plus 1 new checkpoint MCQ quiz on the 2nd step.
CRITICAL: NEVER overlap two primitives! Every highlight MUST have a non-empty label.
Return STRICT JSON:
{
  "newQuiz": { "id": "q_exp_${chapterIndex}_${Date.now()}", "question": "...", "options": ["Option A", "Option B", "Option C"], "correctIndex": 0, "trapNote": "...", "explanation": "..." },
  "steps": [
    { "id": "exp_${chapterIndex}_1", "stepNumber": ${lesson.steps.length + 1}, "title": "...", "spokenNarration": "Warm 2-3 sentence spoken explanation guiding the student through the new notes.", "primitives": [...] },
    { "id": "exp_${chapterIndex}_2", "stepNumber": ${lesson.steps.length + 2}, "title": "...", "spokenNarration": "Warm 2-3 sentence spoken explanation leading into the quick check.", "checkpointQuizId": "q_exp_${chapterIndex}_${Date.now()}", "primitives": [...] }
  ]
}`;

      const { data } = await callSmartAiJson<{
        steps?: Partial<BoardStep>[];
        newQuiz?: Partial<QuizQuestion>;
      }>({
        role: 'tutor_fast',
        systemInstruction: WHITEBOARD_SYSTEM_PROMPT,
        prompt,
        maxTokens: 3000,
        thinkingLevel: 'minimal',
        timeoutMs: 18000,
        ctx: getNvidiaCtx(req),
      });

      const newQuizzes = data.newQuiz ? sanitizeQuizzes([data.newQuiz]) : [];
      const steps = sanitizeSteps(data.steps, lesson.title).map((s, idx) => ({
        ...s,
        stepNumber: lesson.steps.length + idx + 1,
      }));
      if (newQuizzes[0] && steps.length > 0 && !steps.some((s) => s.checkpointQuizId)) {
        steps[steps.length - 1].checkpointQuizId = newQuizzes[0].id;
      }

      res.json({ steps, newQuiz: newQuizzes[0] ?? null });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  // 9. Mid-lecture Student Interrupt & Visual Clarification
  app.post('/api/tutor/interrupt', rateLimit(40), async (req, res) => {
    try {
      const { lesson, studentQuestion, currentStepIndex = 0 } = req.body as {
        lesson?: WhiteboardLesson;
        studentQuestion?: string;
        currentStepIndex?: number;
      };
      if (!lesson || !studentQuestion?.trim()) {
        return res.status(400).json({ message: 'Please enter a question for the tutor.' });
      }
      const audit = await auditTextWithGoldfish(studentQuestion, { ctx: getNvidiaCtx(req), deepModelCheck: false });
      if (!audit.safe) {
        return res.status(400).json({ errorCode: 'EGM_SECURITY_BLOCK', message: audit.reason });
      }

      const activeStep = lesson.steps[currentStepIndex] ?? lesson.steps[0];
      const prompt = `A student paused the whiteboard lecture "${lesson.title}" at step "${activeStep?.title || 'Step 1'}" and asked:
"${studentQuestion.trim()}"
Answer warmly in ${lesson.language} and draw 1 fresh clarification board step using our clean NON-OVERLAPPING 3-column 1400px layout (Left x:28..455 title + yellow highlight + intuition callout; Center x:490..925 clear visual analogy/diagram objects with arrow; Right x:965..1372 concrete example/takeaway callout, y:30..500). NEVER nest boxes on top of each other and NEVER emit an empty highlight.
Return STRICT JSON:
{
  "reply": "Clear warm 2-3 sentence answer",
  "newStep": {
    "id": "clarify_${Date.now()}",
    "stepNumber": ${currentStepIndex + 2},
    "title": "Clarification: ...",
    "spokenNarration": "Spoken answer guiding through the visual clarification",
    "primitives": [...]
  }
}`;

      const { data } = await callSmartAiJson<{
        reply?: string;
        newStep?: Partial<BoardStep>;
      }>({
        role: 'tutor_fast',
        systemInstruction: WHITEBOARD_SYSTEM_PROMPT,
        prompt,
        maxTokens: 2400,
        thinkingLevel: 'minimal',
        timeoutMs: 16000,
        ctx: getNvidiaCtx(req),
      });

      const [cleanedStep] = sanitizeSteps(
        data.newStep ? [data.newStep] : [{ title: 'Visual Clarification', spokenNarration: data.reply, primitives: [] }],
        'Clarification'
      );

      res.json({
        reply: data.reply || cleanedStep.spokenNarration,
        newStep: cleanedStep,
      });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  // 10. Neural Edge TTS
  app.post('/api/tutor/tts', rateLimit(90), async (req, res) => {
    try {
      const { text, language } = req.body as { text?: string; language?: string };
      if (!text?.trim()) {
        return res.status(400).json({ message: 'Missing text for TTS.' });
      }
      const mp3 = await synthesizeEdgeTtsBuffer(text, language);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.send(mp3);
    } catch {
      // Client gracefully falls back to Web Speech API
      res.status(503).json({ message: 'Neural TTS temporarily unavailable; using browser speech.' });
    }
  });

  // 11. Roadmap Architect Chat (Interactive 3-question tailoring)
  app.post('/api/roadmap/create-chat', rateLimit(40), async (req, res) => {
    try {
      const { topic, planMode = 'course_x_project', messages = [], attachmentText } = req.body as {
        topic?: string;
        planMode?: RoadmapPlanMode;
        messages?: Array<{ role: string; content: string }>;
        attachmentText?: string;
      };
      if (!topic?.trim()) {
        return res.status(400).json({ message: 'Please enter a topic or project idea.' });
      }
      const audit = await auditTextWithGoldfish(`${topic}\n${attachmentText || ''}`, {
        ctx: getNvidiaCtx(req),
        deepModelCheck: false,
      });
      if (!audit.safe) {
        return res.status(400).json({ errorCode: 'EGM_SECURITY_BLOCK', message: audit.reason });
      }

      const transcript = messages.map((m) => `${m.role}: ${m.content}`).join('\n');
      const { data } = await callSmartAiJson<{
        thoughtProcess?: string;
        assistantReply?: string;
        readyToDraft?: boolean;
        questions?: Array<{ id: string; prompt: string; options: string[] }>;
      }>({
        role: 'roadmap_architect',
        systemInstruction:
          'You are a friendly project & course roadmap architect. Output STRICT JSON only with short, crisp clarifying prompts.',
        prompt: `User wants a ${planMode} roadmap for: "${topic.trim()}".
Conversation so far:
${transcript}
${attachmentText ? `Attached brief: ${attachmentText.slice(0, 1800)}` : ''}
Return JSON:
{
  "thoughtProcess": "1 short sentence explaining how you are tailoring the curriculum",
  "assistantReply": "Friendly 1-2 sentence reply acknowledging their goal",
  "readyToDraft": true,
  "questions": [
    { "id": "q1", "prompt": "What is your current comfort level?", "options": ["Beginner", "Know fundamentals", "Built small apps", "Advanced"] },
    { "id": "q2", "prompt": "Which stack or focus excites you most?", "options": ["3-4 concise tailored options for this exact topic"] },
    { "id": "q3", "prompt": "What finished artifact do you want to ship?", "options": ["3 concise tailored outcomes"] }
  ]
}`,
        maxTokens: 1200,
        thinkingLevel: 'minimal',
        ctx: getNvidiaCtx(req),
      });

      res.json({
        thoughtProcess: data.thoughtProcess || 'Tailoring scope, study guides, and hands-on milestones.',
        assistantReply:
          data.assistantReply ||
          `Awesome choice! Pick quick answers below or click Generate right away to build your ${topic.trim()} roadmap.`,
        readyToDraft: data.readyToDraft ?? true,
        questions:
          Array.isArray(data.questions) && data.questions.length > 0
            ? data.questions
            : [
                {
                  id: 'q1',
                  prompt: 'What is your current experience level?',
                  options: ['Brand new beginner', 'Know the basics', 'Built small projects', 'Experienced builder'],
                },
                {
                  id: 'q2',
                  prompt: 'How do you prefer to learn?',
                  options: ['Hands-on coding + video guides', 'Visual whiteboard theory first', 'Fast shipping sprint'],
                },
              ],
      });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  // 12. Roadmap Generation (Works with Gemini + Live Google Search Resources — ZERO Scrapling or Tavily key required!)
  app.post('/api/roadmap/generate', rateLimit(25), async (req, res) => {
    try {
      const {
        goal,
        planMode = 'course_x_project',
        skillLevel = 'Intermediate Builder',
        dailyLimitMinutes = 60,
        dailyTaskCap = 2,
        weeklyHourCap = 6,
        projectCount = 1,
        attachmentText,
      } = req.body as {
        goal?: string;
        planMode?: RoadmapPlanMode;
        skillLevel?: string;
        dailyLimitMinutes?: number;
        dailyTaskCap?: number;
        weeklyHourCap?: number;
        projectCount?: number;
        attachmentText?: string;
      };

      if (!goal?.trim()) {
        return res.status(400).json({ errorCode: 'VALIDATION_ERROR', message: 'Please enter a roadmap goal.' });
      }
      const audit = await auditTextWithGoldfish(`${goal}\n${attachmentText || ''}`, {
        ctx: getNvidiaCtx(req),
        deepModelCheck: false,
      });
      if (!audit.safe) {
        return res.status(400).json({ errorCode: 'EGM_SECURITY_BLOCK', message: audit.reason });
      }

      const tavilyKey = req.header('x-user-tavily-key')?.trim();
      const targetProjects = planMode === 'single_project' ? 1 : Math.max(2, Math.min(3, projectCount));

      // Run live grounded study search (capped at 4s) + AI roadmap architecting in parallel!
      const [resourceSearch, aiResult] = await Promise.all([
        Promise.race([
          searchTavilyStudyResources({ query: goal.trim(), tavilyApiKey: tavilyKey, maxResults: 8 }).catch(() => ({
            resources: [] as StudyResource[],
          })),
          new Promise<{ resources: StudyResource[] }>((resolve) =>
            setTimeout(() => resolve({ resources: [] }), 4000)
          ),
        ]),
        callSmartAiJson<Partial<RoadmapPlan>>({
          role: 'roadmap_architect',
          systemInstruction:
            'You are a world-class technical curriculum and side-project architect. Return STRICT valid JSON only.',
          prompt: `Design a practical, structured ${planMode} roadmap for:
Goal: "${goal.trim()}"
Skill Level: ${skillLevel}
Number of Projects/Modules: ${targetProjects} (each with 3 concrete milestones)
Daily pacing cap: ${dailyLimitMinutes} min/day, ${dailyTaskCap} tasks/day, ${weeklyHourCap}h/week
${attachmentText ? `Reference Notes:\n${attachmentText.slice(0, 2500)}` : ''}

Return STRICT JSON:
{
  "title": "Crisp engaging roadmap title",
  "difficulty": "Beginner | Intermediate | Advanced",
  "goal": "Clear 1-sentence learning & shipping outcome",
  "projects": [
    {
      "id": "proj_1",
      "order": 1,
      "title": "Project / Module Title",
      "summary": "2-sentence overview of what the learner builds",
      "techStack": ["3-5 real technologies"],
      "weekRange": "Week 1",
      "milestones": [
        {
          "id": "m_1_1",
          "dayNumber": 1,
          "weekNumber": 1,
          "title": "Action-oriented milestone title",
          "estimatedMinutes": 35,
          "teachingConcept": "Clear 2-3 sentence conceptual explanation",
          "teachingKeyPoints": ["3 concise key concepts"],
          "codingTasks": ["3 concrete hands-on coding tasks"],
          "checkQuestion": "Quick self-check question",
          "checkAnswerHint": "Helpful answer hint",
          "boardPrompt": "Prompt to launch a live visual whiteboard lecture on this exact milestone concept"
        }
      ],
      "scaffoldFiles": [
        { "path": "README.md", "language": "markdown", "content": "# Starter guide..." },
        { "path": "src/index.ts", "language": "typescript", "content": "// Starter entry code..." }
      ]
    }
  ]
}`,
          maxTokens: 3800,
          thinkingLevel: 'minimal',
          timeoutMs: 22000,
          ctx: getNvidiaCtx(req),
        }),
      ]);

      const discovered = resourceSearch.resources;
      const rawPlan = aiResult.data;
      const rawProjects = Array.isArray(rawPlan.projects) && rawPlan.projects.length > 0 ? rawPlan.projects : [];

      const projects = rawProjects.map((proj, pIdx) => {
        const rawMilestones = Array.isArray(proj.milestones) && proj.milestones.length > 0 ? proj.milestones : [];
        return {
          id: proj.id || `proj_${Date.now()}_${pIdx + 1}`,
          order: pIdx + 1,
          title: proj.title || `${goal.trim().slice(0, 48)} · Part ${pIdx + 1}`,
          summary: proj.summary || `Hands-on build module covering ${goal.trim()}.`,
          techStack: Array.isArray(proj.techStack) && proj.techStack.length > 0 ? proj.techStack : ['TypeScript', 'React'],
          weekRange: proj.weekRange || `Week ${pIdx + 1}`,
          milestones: rawMilestones.map((m, mIdx) => {
            const sliceStart = (pIdx * 2 + mIdx) % Math.max(1, discovered.length);
            const milestoneResources: StudyResource[] = [];
            if (discovered.length > 0) {
              for (let k = 0; k < Math.min(3, discovered.length); k++) {
                const item = discovered[(sliceStart + k) % discovered.length];
                milestoneResources.push({ ...item, id: `${item.id}_${pIdx}_${mIdx}_${k}` });
              }
            }
            if (!milestoneResources.some((r) => r.type === 'video')) {
              const q = `${m.title || goal.trim()} tutorial`;
              milestoneResources.unshift({
                id: `yt_${Date.now()}_${pIdx}_${mIdx}`,
                title: `Video Walkthrough: ${m.title || goal.trim()}`,
                url: `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
                type: 'video',
                source: 'youtube.com',
                summary: `Step-by-step video lectures covering ${m.title || goal.trim()}.`,
                durationMinutes: 15,
              });
            }

            return {
              id: m.id || `ms_${Date.now()}_${pIdx + 1}_${mIdx + 1}`,
              dayNumber: Number(m.dayNumber || pIdx * 3 + mIdx + 1),
              weekNumber: Number(m.weekNumber || pIdx + 1),
              title: m.title || `Milestone ${mIdx + 1}`,
              estimatedMinutes: Math.max(15, Math.min(90, Number(m.estimatedMinutes || 30))),
              status: 'pending' as const,
              teachingConcept: m.teachingConcept || `Learn the architecture and core workflow for ${m.title || goal}.`,
              teachingKeyPoints:
                Array.isArray(m.teachingKeyPoints) && m.teachingKeyPoints.length > 0
                  ? m.teachingKeyPoints
                  : ['Understand core inputs and outputs', 'Verify edge cases with small tests'],
              codingTasks:
                Array.isArray(m.codingTasks) && m.codingTasks.length > 0
                  ? m.codingTasks
                  : ['Initialize the module structure', 'Implement the primary feature and test locally'],
              checkQuestion: m.checkQuestion || `How would you explain ${m.title || 'this concept'} in one sentence?`,
              checkAnswerHint: m.checkAnswerHint || 'Focus on how data flows from input to verified output.',
              resources: milestoneResources,
              boardPrompt:
                m.boardPrompt || `Explain ${m.title || goal.trim()} visually on the whiteboard with architecture diagrams`,
            };
          }),
          scaffoldFiles:
            Array.isArray(proj.scaffoldFiles) && proj.scaffoldFiles.length > 0
              ? proj.scaffoldFiles.map((f) => ({
                  path: sanitizeRelativeFilePath(f.path || 'README.md'),
                  language: f.language || 'text',
                  content: f.content || '',
                }))
              : [
                  {
                    path: 'README.md',
                    language: 'markdown',
                    content: `# ${proj.title || goal.trim()}\n\n${proj.summary || ''}\n`,
                  },
                ],
        };
      });

      const roadmap: RoadmapPlan = {
        id: `rm_${Date.now()}`,
        planMode,
        difficulty:
          rawPlan.difficulty === 'Beginner' || rawPlan.difficulty === 'Advanced' ? rawPlan.difficulty : 'Intermediate',
        title: rawPlan.title || goal.trim().slice(0, 72),
        goal: rawPlan.goal || goal.trim(),
        dailyLimitMinutes,
        dailyTaskCap,
        weeklyHourCap,
        projects,
        dailyLog: {},
        modelUsed: aiResult.modelUsed,
      };

      res.json({ roadmap });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  // 12b. NextWork-Style Split-Screen AI Copilot Chat (Answers, Quizzes & Coaches on Active Roadmap/Project)
  app.post('/api/roadmap/copilot-chat', rateLimit(50), async (req, res) => {
    try {
      const {
        roadmapTitle,
        roadmapGoal,
        projectTitle,
        milestoneTitle,
        milestoneConcept,
        mode = 'ask',
        messages = [],
      } = req.body as {
        roadmapTitle?: string;
        roadmapGoal?: string;
        projectTitle?: string;
        milestoneTitle?: string;
        milestoneConcept?: string;
        mode?: 'ask' | 'quiz' | 'coach';
        messages?: Array<{ role: string; content: string }>;
      };

      const latestUser = [...messages].reverse().find((m) => m.role === 'user')?.content?.trim();
      if (!latestUser) {
        return res.status(400).json({ message: 'Please enter a message for the AI Copilot.' });
      }
      const audit = await auditTextWithGoldfish(latestUser, { ctx: getNvidiaCtx(req), deepModelCheck: false });
      if (!audit.safe) {
        return res.status(400).json({ errorCode: 'EGM_SECURITY_BLOCK', message: audit.reason });
      }

      const historyText = messages
        .slice(-8)
        .map((m) => `${m.role === 'user' ? 'Learner' : 'Copilot'}: ${m.content}`)
        .join('\n');

      const { text, modelUsed } = await callSmartAiText({
        role: 'roadmap_architect',
        systemInstruction:
          mode === 'quiz'
            ? 'You are a crisp, encouraging NextWork-style AI Project Coach running an interactive quiz. Ask one sharp conceptual or practical question at a time, evaluate answers clearly, and keep responses under 130 words.'
            : mode === 'coach'
              ? 'You are a practical engineering mentor helping a learner ship a roadmap project without overwhelm. Give clear, concrete next actions in under 140 words.'
              : 'You are a warm, knowledgeable NextWork-style AI Copilot inside a Roadmaps & Projects studio. Give clear, scannable, practical answers tailored to the learner’s active roadmap and milestone in under 150 words.',
        prompt: `Active Roadmap: "${roadmapTitle || 'Custom Roadmap'}"
Goal: ${roadmapGoal || 'Master by building'}
Current Project: ${projectTitle || 'Project 1'}
Active Milestone: ${milestoneTitle || 'Milestone 1'}
Concept Context: ${milestoneConcept || ''}

Conversation:
${historyText}

Respond helpfully to the learner's latest message:`,
        timeoutMs: 11000,
        ctx: getNvidiaCtx(req),
      });

      res.json({ reply: text, modelUsed });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  // 13. Roadmap Starter Scaffold
  app.post('/api/roadmap/scaffold', rateLimit(20), async (req, res) => {
    try {
      const { projectTitle, summary, techStack = [] } = req.body as {
        projectTitle?: string;
        summary?: string;
        techStack?: string[];
      };
      const { data } = await callSmartAiJson<{ files?: ScaffoldFile[] }>({
        role: 'roadmap_architect',
        systemInstruction: 'Return STRICT JSON with runnable starter repository files.',
        prompt: `Create 4 clean starter files (README.md, package.json, src/index.ts, .env.example) for project "${projectTitle || 'Starter Project'}" using ${techStack.join(', ')}.
Summary: ${summary || ''}
Return JSON: { "files": [{ "path": "README.md", "language": "markdown", "content": "..." }] }`,
        maxTokens: 2400,
        ctx: getNvidiaCtx(req),
      });

      const files = (data.files ?? []).map((f) => ({
        path: sanitizeRelativeFilePath(f.path || 'README.md'),
        language: f.language || 'text',
        content: f.content || '',
      }));
      res.json({ files });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  // 14. Roadmap Export to GitHub
  app.post('/api/roadmap/export-github', rateLimit(15), async (req, res) => {
    try {
      const token = req.header('x-user-github-token')?.trim();
      if (!token) {
        return res.status(401).json({
          errorCode: 'MISSING_KEY',
          provider: 'github',
          message: 'Enter a GitHub Personal Access Token (repo scope) in API Settings to push directly to GitHub.',
        });
      }
      const { repoName, description = 'Generated with Ahaboard Studio', files = [] } = req.body as {
        repoName?: string;
        description?: string;
        files?: ScaffoldFile[];
      };
      const cleanName = (repoName || `ahaboard-project-${Date.now()}`)
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .slice(0, 60);

      const createRes = await fetch('https://api.github.com/user/repos', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'User-Agent': 'AhaboardStudio',
        },
        body: JSON.stringify({ name: cleanName, description, auto_init: true, private: false }),
      });

      if (createRes.status === 401 || createRes.status === 403) {
        return res.status(401).json({
          errorCode: 'INVALID_KEY',
          provider: 'github',
          message: 'GitHub token was rejected. Verify it has repo creation scope.',
        });
      }
      if (!createRes.ok) {
        const text = await createRes.text();
        return res.status(400).json({ message: `GitHub error: ${text.slice(0, 180)}` });
      }
      const repoJson = (await createRes.json()) as { full_name: string; html_url: string };

      for (const f of files.slice(0, 10)) {
        const filePath = sanitizeRelativeFilePath(f.path);
        await fetch(`https://api.github.com/repos/${repoJson.full_name}/contents/${filePath}`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json',
            'User-Agent': 'AhaboardStudio',
          },
          body: JSON.stringify({
            message: `Add ${filePath}`,
            content: Buffer.from(f.content || '', 'utf8').toString('base64'),
          }),
        }).catch(() => {});
      }

      res.json({ repoUrl: repoJson.html_url, htmlUrl: repoJson.html_url });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  // 15. College MCP & Research Endpoints
  app.post('/api/college/research-topic', rateLimit(40), async (req, res) => {
    try {
      const { topic } = req.body as { topic?: string };
      if (!topic?.trim()) {
        return res.status(400).json({ message: 'Please enter a course or study topic.' });
      }
      const audit = await auditTextWithGoldfish(topic, { ctx: getNvidiaCtx(req), deepModelCheck: false });
      if (!audit.safe) {
        return res.status(400).json({ errorCode: 'EGM_SECURITY_BLOCK', message: audit.reason });
      }

      const info = await fetchKeylessTopicInfo(topic.trim());
      const cleanKeywords = info.keywords || extractTopicKeywords(topic.trim()) || topic.trim();
      const codeMatch = topic.match(/\b([A-Z]{2,5}[-\s]?\d{3,4}[A-Z]?)\b/i);
      const fallbackCode = codeMatch ? codeMatch[1].toUpperCase() : 'STUDY-101';

      let extracted: { title?: string; code?: string; topics?: string[]; traps?: string[] } | null = null;
      try {
        const { data } = await callSmartAiJson<{ title?: string; code?: string; topics?: string[]; traps?: string[] }>({
          role: 'tutor_fast',
          systemInstruction: 'Output strictly valid JSON only.',
          prompt: `Build a concise college exam study syllabus from this topic and live web facts:
Topic: "${topic.trim()}"
Live Web Summary: ${info.summary || cleanKeywords}
Facts: ${info.facts.join(' | ')}
Return JSON: { "title": "...", "code": "${fallbackCode}", "topics": ["5 to 7 testable subtopics"], "traps": ["3 classic exam traps"] }`,
          maxTokens: 1200,
          ctx: getNvidiaCtx(req),
        });
        extracted = data;
      } catch {
        extracted = null;
      }

      const course: CollegeCourse = {
        id: `topic_${Date.now()}`,
        title: extracted?.title || topic.trim(),
        code: extracted?.code || fallbackCode,
        sourceType: 'url',
        sourceUrl: info.resources[0]?.url,
        deadlines: [],
        topics: extracted?.topics?.length
          ? extracted.topics
          : [cleanKeywords, ...info.resources.map((r) => r.title.slice(0, 48))].slice(0, 6),
        traps: extracted?.traps?.length
          ? extracted.traps
          : [
              info.facts[0] || `Verify core definitions and edge cases for ${cleanKeywords}.`,
              'Distinguish asymptotic and boundary cases when solving timed exam problems.',
            ],
      };

      res.json({ course, info });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  app.post('/api/college/scrape-url', rateLimit(25), async (req, res) => {
    try {
      const { url } = req.body as { url?: string };
      if (!url?.trim()) {
        return res.status(400).json({ message: 'Please enter a public course or syllabus URL.' });
      }
      const scraped = await adaptiveScrapeUrl(url.trim());
      const parsed = await scrapeGraphExtractSyllabus(scraped, getNvidiaCtx(req));
      const course: CollegeCourse = {
        id: `web_${Date.now()}`,
        title: parsed.courseTitle || scraped.title,
        code: parsed.courseCode || 'WEB-101',
        sourceType: 'url',
        sourceUrl: scraped.url,
        deadlines: parsed.deadlines.map((d, idx) => ({ id: `dl_${idx + 1}`, ...d })),
        topics: parsed.topics,
        traps: parsed.traps,
      };
      res.json({ course, engine: scraped.engine });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  app.post('/api/college/parse-syllabus', rateLimit(25), async (req, res) => {
    try {
      const { rawText, fileName = 'Uploaded Syllabus' } = req.body as { rawText?: string; fileName?: string };
      if (!rawText?.trim()) {
        return res.status(400).json({ message: 'Missing syllabus text to parse.' });
      }
      const audit = await auditTextWithGoldfish(rawText, { ctx: getNvidiaCtx(req), deepModelCheck: false });
      if (!audit.safe) {
        return res.status(400).json({ errorCode: 'EGM_SECURITY_BLOCK', message: audit.reason });
      }
      const { data } = await callSmartAiJson<{
        title?: string;
        code?: string;
        topics?: string[];
        traps?: string[];
        deadlines?: Array<{ title: string; dueDate: string; kind: 'exam' | 'assignment' | 'lab' | 'quiz' }>;
      }>({
        role: 'tutor_fast',
        systemInstruction: 'Output strictly valid JSON only.',
        prompt: `Extract course structure from this syllabus (${fileName}):
${rawText.slice(0, 9000)}
Return JSON: { "title": "...", "code": "CS 101", "topics": ["up to 8"], "traps": ["up to 4"], "deadlines": [{ "title": "...", "dueDate": "YYYY-MM-DD", "kind": "exam|assignment|lab|quiz" }] }`,
        maxTokens: 1600,
        ctx: getNvidiaCtx(req),
      });

      const course: CollegeCourse = {
        id: `pdf_${Date.now()}`,
        title: data.title || fileName,
        code: data.code || 'SYL-101',
        sourceType: 'pdf',
        deadlines: (data.deadlines ?? []).map((d, idx) => ({ id: `dl_${idx + 1}`, ...d })),
        topics: data.topics?.length ? data.topics : ['Core Syllabus Topics'],
        traps: data.traps?.length ? data.traps : ['Watch boundary conditions and graded rubric criteria.'],
      };
      res.json({ course });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  app.post('/api/college/moodle', async (req, res) => {
    const body = req.body as { siteUrl?: string; moodleUrl?: string; token?: string };
    const targetSiteUrl = (body.siteUrl || body.moodleUrl || '').trim();
    const token = (body.token || '').trim();
    if (!targetSiteUrl || !token) {
      return res.status(400).json({ message: 'Both Moodle URL and REST token are required.' });
    }
    try {
      const urlAudit = await auditUrlWithGoldfish(targetSiteUrl);
      if (!urlAudit.safe) {
        return res.status(400).json({ errorCode: 'EGM_SECURITY_BLOCK', message: urlAudit.reason });
      }
      const parsedSiteUrl = await assertSafeExternalUrl(targetSiteUrl);
      const cleanBase = parsedSiteUrl.origin;
      const infoUrl = `${cleanBase}/webservice/rest/server.php?wstoken=${encodeURIComponent(
        token
      )}&wsfunction=core_webservice_get_site_info&moodlewsrestformat=json`;
      const infoRes = await fetchSafeExternal(infoUrl, { signal: AbortSignal.timeout(10000) });
      const infoJson = (await infoRes.json()) as { userid?: number; exception?: string; message?: string };
      if (!infoRes.ok || infoJson.exception || !infoJson.userid) {
        return res.status(401).json({
          errorCode: 'INVALID_KEY',
          message: infoJson.message || 'Moodle token could not be verified.',
        });
      }
      const coursesUrl = `${cleanBase}/webservice/rest/server.php?wstoken=${encodeURIComponent(
        token
      )}&wsfunction=core_enrol_get_users_courses&userid=${infoJson.userid}&moodlewsrestformat=json`;
      const coursesRes = await fetchSafeExternal(coursesUrl, { signal: AbortSignal.timeout(10000) });
      const rawCourses = (await coursesRes.json()) as Array<{ id: number; fullname?: string; shortname?: string }>;
      const courses: CollegeCourse[] = (Array.isArray(rawCourses) ? rawCourses : []).slice(0, 8).map((c) => ({
        id: `moodle_${c.id}`,
        title: c.fullname || `Course ${c.id}`,
        code: c.shortname || `MDL-${c.id}`,
        sourceType: 'moodle',
        sourceUrl: cleanBase,
        deadlines: [],
        topics: ['Synced from Moodle'],
        traps: ['Check lecture slide callouts & past quiz edge cases'],
      }));
      res.json({ courses });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  app.post('/api/college/ics', async (req, res) => {
    try {
      const { icsUrl, icsText, icsContent, courseTitle = 'College Calendar Schedule', courseCode = 'CAL-ICS' } = req.body as {
        icsUrl?: string;
        icsText?: string;
        icsContent?: string;
        courseTitle?: string;
        courseCode?: string;
      };
      let rawIcs = icsText ?? icsContent ?? '';
      if (icsUrl?.trim()) {
        const fetchUrl = icsUrl.trim().replace(/^webcal:\/\//i, 'https://');
        const urlAudit = await auditUrlWithGoldfish(fetchUrl);
        if (!urlAudit.safe) {
          return res.status(400).json({ errorCode: 'EGM_SECURITY_BLOCK', message: urlAudit.reason });
        }
        const icsRes = await fetchSafeExternal(fetchUrl, { signal: AbortSignal.timeout(10000) });
        if (!icsRes.ok) {
          return res.status(400).json({ message: `Could not fetch ICS feed (${icsRes.status}).` });
        }
        rawIcs = (await icsRes.text()).slice(0, 2 * 1024 * 1024);
      }
      if (!rawIcs.includes('VEVENT')) {
        return res.status(400).json({ message: 'No calendar VEVENT entries found in ICS feed.' });
      }
      const deadlines = parseIcsDeadlines(rawIcs).slice(0, 30);
      const course: CollegeCourse = {
        id: `ics_${Date.now()}`,
        title: courseTitle,
        code: courseCode,
        sourceType: 'ics',
        sourceUrl: icsUrl?.trim() || undefined,
        deadlines,
        topics: deadlines.slice(0, 8).map((d) => d.title),
        traps: ['Focus cram sessions on earliest exam dates first'],
      };
      res.json({ course });
    } catch (err) {
      sendRouteError(res, err);
    }
  });

  // 16. MCP Server Routes
  app.post('/api/mcp/sync', handleMcpSync);
  app.get('/api/mcp/workspace', handleGetWorkspaceState);
  app.post('/api/mcp', handleMcpRpc);

  // 17. Vite Dev Middleware / Production Static Assets
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output missing.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Ahaboard Studio server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();