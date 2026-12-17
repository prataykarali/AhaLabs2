import type { BoardPrimitive, BoardStep, CourseDeadline } from '../shared/types';

export const BOARD_WIDTH = 1400;
export const BOARD_HEIGHT = 840;

export function clampCoord(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

/**
 * Normalizes primitives onto the full 1400x840 canvas.
 * If an older or LLM-emitted step sits inside legacy 1000x600 bounds,
 * callers can optionally scale it cleanly to fill the full wide board.
 */
export function normalizePrimitive(p: BoardPrimitive, scaleFromLegacy = false): BoardPrimitive {
  const sx = scaleFromLegacy ? 1.4 : 1;
  const sy = scaleFromLegacy ? 1.4 : 1;
  return {
    ...p,
    x: clampCoord(p.x * sx, 24, BOARD_WIDTH - 40),
    y: clampCoord(p.y * sy, 20, BOARD_HEIGHT - 30),
    ...(p.x2 !== undefined ? { x2: clampCoord(p.x2 * sx, 24, BOARD_WIDTH - 24) } : {}),
    ...(p.y2 !== undefined ? { y2: clampCoord(p.y2 * sy, 20, BOARD_HEIGHT - 20) } : {}),
    ...(p.cx !== undefined ? { cx: clampCoord(p.cx * sx, 24, BOARD_WIDTH - 24) } : {}),
    ...(p.cy !== undefined ? { cy: clampCoord(p.cy * sy, 20, BOARD_HEIGHT - 20) } : {}),
    ...(p.w !== undefined ? { w: clampCoord(p.w * sx, 36, BOARD_WIDTH - 40) } : {}),
    ...(p.h !== undefined ? { h: clampCoord(p.h * sy, 28, BOARD_HEIGHT - 40) } : {}),
    ...(p.r !== undefined ? { r: clampCoord(p.r * sx, 10, 260) } : {}),
  };
}

/**
 * Wraps long text into clean multi-line chunks for SVG <tspan> rendering
 * so labels never clip or overflow boxes.
 */
export function wrapBoardText(text: string, maxCharsPerLine = 38, maxLines = 6): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (word.length > maxCharsPerLine) {
      if (current) {
        lines.push(current);
        current = '';
      }
      for (let i = 0; i < word.length; i += maxCharsPerLine) {
        lines.push(word.slice(i, i + maxCharsPerLine));
      }
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
    if (lines.length >= maxLines) break;
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines.slice(0, maxLines);
}

export function formatStopwatch(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function estimateStepDurationSeconds(step: BoardStep): number {
  const words = (step.spokenNarration || '').trim().split(/\s+/).filter(Boolean).length;
  // ~2.3 words/sec speaking speed + 2.5s visual absorb buffer
  return Math.max(8, Math.min(45, Math.round(words / 2.3) + 3));
}

export function isLongLecture(estimatedMinutes: number): boolean {
  return estimatedMinutes >= 30;
}

export interface LectureSizePlan {
  scope: 'small' | 'medium' | 'big';
  estimatedMinutes: number;
  plannedChapters: number;
  sizeLabel: string;
  depthBadge: string;
}

const BIG_CONCEPT_REGEX =
  /\b(architecture|operating system|kernel|distributed|consensus|raft|compiler|database|dbms|machine learning|deep learning|neural network|transformer|kubernetes|microservices|full[- ]?stack|system design|cryptography|networking|tcp\/ip|blockchain|quantum|organic chemistry|thermodynamics|calculus|linear algebra|data structures|algorithms|electromagnetism|complete|from scratch|deep dive|mastery|everything about)\b/i;

const SMALL_CONCEPT_REGEX =
  /\b(what is a |define |definition of|quick|summary|shortcut|formula for|syntax of|difference between|vs\.?\s|example of|how to write a )\b/i;

/**
 * Automatically sizes a lecture from 10 to 40 minutes based on concept breadth
 * (unless the student explicitly chose a manual duration override).
 */
export function classifyLectureSize(options: {
  prompt: string;
  manualDepth?: 'auto' | 'quick' | 'standard' | 'deep';
  aiScope?: string;
  aiEstimatedMinutes?: number;
  aiPlannedChapters?: number;
  hasAttachment?: boolean;
}): LectureSizePlan {
  const { prompt, manualDepth = 'auto', aiScope, aiEstimatedMinutes, aiPlannedChapters, hasAttachment } = options;

  if (manualDepth === 'quick') {
    const mins = Math.max(10, Math.min(15, Math.round(aiEstimatedMinutes || 12)));
    return {
      scope: 'small',
      estimatedMinutes: mins,
      plannedChapters: 3,
      sizeLabel: 'Focused Concept',
      depthBadge: `Focused · ~${mins} min`,
    };
  }
  if (manualDepth === 'standard') {
    const mins = Math.max(16, Math.min(25, Math.round(aiEstimatedMinutes || 22)));
    return {
      scope: 'medium',
      estimatedMinutes: mins,
      plannedChapters: 5,
      sizeLabel: 'Core Lecture',
      depthBadge: `Core Lecture · ~${mins} min`,
    };
  }
  if (manualDepth === 'deep') {
    const mins = Math.max(30, Math.min(40, Math.round(aiEstimatedMinutes || 36)));
    return {
      scope: 'big',
      estimatedMinutes: mins,
      plannedChapters: 7,
      sizeLabel: 'Deep-Dive Lecture',
      depthBadge: `Deep-Dive · ~${mins} min`,
    };
  }

  // Auto mode: combine AI scope judgment + prompt complexity heuristic
  const clean = (prompt || '').trim();
  const wordCount = clean.split(/\s+/).filter(Boolean).length;
  const normalizedAiScope = (aiScope || '').toLowerCase();

  let scope: 'small' | 'medium' | 'big' = 'medium';
  if (normalizedAiScope === 'big' || normalizedAiScope === 'deep' || normalizedAiScope === 'large') {
    scope = 'big';
  } else if (normalizedAiScope === 'small' || normalizedAiScope === 'focused' || normalizedAiScope === 'quick') {
    scope = 'small';
  } else if (normalizedAiScope === 'medium' || normalizedAiScope === 'standard') {
    scope = 'medium';
  } else if (hasAttachment || BIG_CONCEPT_REGEX.test(clean) || wordCount >= 14) {
    scope = 'big';
  } else if (SMALL_CONCEPT_REGEX.test(clean) && wordCount <= 8) {
    scope = 'small';
  }

  if (scope === 'big') {
    const raw = typeof aiEstimatedMinutes === 'number' && aiEstimatedMinutes >= 26 ? aiEstimatedMinutes : 34;
    const mins = Math.max(28, Math.min(40, Math.round(raw)));
    const chapters = Math.max(6, Math.min(8, Math.round(aiPlannedChapters || 7)));
    return {
      scope: 'big',
      estimatedMinutes: mins,
      plannedChapters: chapters,
      sizeLabel: 'Deep-Dive Concept',
      depthBadge: `Deep-Dive · ~${mins} min · ${chapters} chapters`,
    };
  }

  if (scope === 'small') {
    const raw = typeof aiEstimatedMinutes === 'number' && aiEstimatedMinutes >= 8 && aiEstimatedMinutes <= 16 ? aiEstimatedMinutes : 12;
    const mins = Math.max(10, Math.min(15, Math.round(raw)));
    const chapters = Math.max(3, Math.min(4, Math.round(aiPlannedChapters || 3)));
    return {
      scope: 'small',
      estimatedMinutes: mins,
      plannedChapters: chapters,
      sizeLabel: 'Focused Concept',
      depthBadge: `Focused · ~${mins} min · ${chapters} chapters`,
    };
  }

  const raw = typeof aiEstimatedMinutes === 'number' && aiEstimatedMinutes >= 15 && aiEstimatedMinutes <= 27 ? aiEstimatedMinutes : 20;
  const mins = Math.max(16, Math.min(26, Math.round(raw)));
  const chapters = Math.max(4, Math.min(6, Math.round(aiPlannedChapters || 5)));
  return {
    scope: 'medium',
    estimatedMinutes: mins,
    plannedChapters: chapters,
    sizeLabel: 'Core Concept',
    depthBadge: `Full Lecture · ~${mins} min · ${chapters} chapters`,
  };
}

/**
 * Slices wrapped text lines progressively for smooth character-by-character
 * live handwriting animation on the SVG whiteboard.
 */
export function sliceLinesByProgress(
  lines: string[],
  progress: number
): { visibleLines: string[]; activeLineIdx: number; activeCharCol: number } {
  if (progress >= 0.999) {
    const lastIdx = Math.max(0, lines.length - 1);
    return { visibleLines: lines, activeLineIdx: lastIdx, activeCharCol: lines[lastIdx]?.length ?? 0 };
  }
  const totalChars = lines.reduce((sum, l) => sum + l.length, 0);
  if (totalChars === 0) return { visibleLines: [], activeLineIdx: 0, activeCharCol: 0 };

  let remaining = Math.max(1, Math.ceil(totalChars * Math.max(0, progress)));
  const visibleLines: string[] = [];
  let activeLineIdx = 0;
  let activeCharCol = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (remaining <= 0) break;
    if (remaining >= line.length) {
      visibleLines.push(line);
      remaining -= line.length;
      activeLineIdx = i;
      activeCharCol = line.length;
    } else {
      visibleLines.push(line.slice(0, remaining));
      activeLineIdx = i;
      activeCharCol = remaining;
      remaining = 0;
    }
  }
  return { visibleLines, activeLineIdx, activeCharCol };
}

/**
 * Computes a bounded watchdog duration (in ms) so TTS / SpeechSynthesis failures
 * or browser autoplay blocks can NEVER stall whiteboard auto-continuation.
 */
export function computeStepAudioWatchdogMs(step: BoardStep, audioEnabled: boolean): number {
  const words = (step.spokenNarration || '').trim().split(/\s+/).filter(Boolean).length;
  if (!audioEnabled) {
    // Smooth readable silent pace: 4.5s to 11s
    return Math.max(4500, Math.min(11000, words * 280 + 2200));
  }
  // Bounded audio watchdog: 6.5s to 16s max before guaranteeing step progression
  return Math.max(6500, Math.min(16000, words * 420 + 2800));
}

export type StepCompletionAction =
  | { action: 'show_quiz'; quiz: import('../shared/types').QuizQuestion }
  | { action: 'show_socratic' }
  | { action: 'advance'; nextStepIndex: number }
  | { action: 'complete' };

/**
 * Pure state-machine resolver determining what happens the moment a step finishes
 * drawing & speaking: triggers an unanswered checkpoint quiz, pauses for a Homework
 * Socratic prompt, or automatically continues to the next step.
 */
export function resolveStepCompletionAction(
  step: BoardStep,
  stepIndex: number,
  totalSteps: number,
  quizList: import('../shared/types').QuizQuestion[],
  triggeredQuizIds: Record<string, boolean>,
  socraticCleared: boolean
): StepCompletionAction {
  if (step.checkpointQuizId && !triggeredQuizIds[step.checkpointQuizId]) {
    const foundQuiz = quizList.find(
      (q) => q.id === step.checkpointQuizId && q.selectedIndex === undefined
    );
    if (foundQuiz) {
      return { action: 'show_quiz', quiz: foundQuiz };
    }
  }

  if (step.socraticPrompt && step.socraticPrompt.trim().length > 0 && !socraticCleared) {
    return { action: 'show_socratic' };
  }

  if (stepIndex < totalSteps - 1) {
    return { action: 'advance', nextStepIndex: stepIndex + 1 };
  }

  return { action: 'complete' };
}

/**
 * Measures the horizontal bounding box of a step's primitives and ensures the
 * entire 1400x840 whiteboard is used cleanly from left edge to right edge
 * (instead of clustering only in the middle).
 */
export function ensureFullBoardSpread(primitives: BoardPrimitive[]): BoardPrimitive[] {
  if (!primitives || primitives.length === 0) return [];
  const normalized = primitives.map((p) => normalizePrimitive(p));

  const getBounds = (p: BoardPrimitive): { left: number; right: number; top: number; bottom: number } => {
    if (p.type === 'circle') {
      const r = p.r ?? 32;
      return { left: p.x - r, right: p.x + r, top: p.y - r, bottom: p.y + r };
    }
    if (p.type === 'arrow' || p.type === 'line' || p.type === 'curve') {
      const x2 = p.x2 ?? p.x + 140;
      const y2 = p.y2 ?? p.y;
      return {
        left: Math.min(p.x, x2, p.cx ?? p.x),
        right: Math.max(p.x, x2, p.cx ?? x2),
        top: Math.min(p.y, y2, p.cy ?? p.y),
        bottom: Math.max(p.y, y2, p.cy ?? y2),
      };
    }
    const w = p.w ?? (p.type === 'text' ? 320 : 200);
    const h = p.h ?? (p.type === 'text' ? 50 : 100);
    return { left: p.x, right: p.x + w, top: p.y, bottom: p.y + h };
  };

  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of normalized) {
    const b = getBounds(p);
    if (b.left < minX) minX = b.left;
    if (b.right > maxX) maxX = b.right;
  }

  const currentSpan = maxX - minX;
  const targetLeft = 36;
  const targetRight = BOARD_WIDTH - 36; // 1364
  const targetSpan = targetRight - targetLeft; // 1328

  // Already well spread across the board (>= 76% width and starts near left)
  if (!Number.isFinite(currentSpan) || currentSpan < 80 || (currentSpan >= targetSpan * 0.76 && minX <= 120)) {
    return normalized;
  }

  // Scale and shift cleanly across left-to-right full width while keeping arrows & boxes aligned
  const scaleX = Math.min(2.5, targetSpan / currentSpan);
  const scaledWidth = currentSpan * scaleX;
  const startOffset = targetLeft + Math.max(0, (targetSpan - scaledWidth) / 2);

  const mapX = (val: number) => clampCoord(startOffset + (val - minX) * scaleX, 24, BOARD_WIDTH - 28);

  return normalized.map((p) => {
    const mapped: BoardPrimitive = {
      ...p,
      x: mapX(p.x),
    };
    if (p.x2 !== undefined) mapped.x2 = mapX(p.x2);
    if (p.cx !== undefined) mapped.cx = mapX(p.cx);
    if (p.w !== undefined) {
      const maxAllowedW = Math.max(80, BOARD_WIDTH - 24 - mapped.x);
      mapped.w = clampCoord(Math.min(p.w * scaleX, maxAllowedW), 60, BOARD_WIDTH - 48);
    }
    return mapped;
  });
}

export function collectVisiblePrimitives(
  steps: BoardStep[],
  activeStepIndex: number,
  revealedInCurrentStep: number
): Array<BoardPrimitive & { isCurrentStep: boolean }> {
  const result: Array<BoardPrimitive & { isCurrentStep: boolean }> = [];
  const clampedStep = Math.max(0, Math.min(steps.length - 1, activeStepIndex));
  const current = steps[clampedStep];
  if (!current) return result;

  const spreadPrimitives = ensureFullBoardSpread(current.primitives);
  const maxIdx = Math.max(0, Math.min(spreadPrimitives.length, revealedInCurrentStep));
  for (let i = 0; i < maxIdx; i++) {
    result.push({
      ...spreadPrimitives[i],
      isCurrentStep: true,
    });
  }
  return result;
}

export function parseIcsDeadlines(icsText: string, referenceDate: Date = new Date()): CourseDeadline[] {
  const normalized = icsText.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const eventBlocks = normalized.split(/BEGIN:VEVENT/i).slice(1);
  const deadlines: CourseDeadline[] = [];

  for (let i = 0; i < eventBlocks.length; i++) {
    const block = eventBlocks[i].split(/END:VEVENT/i)[0] ?? '';
    const summaryMatch = block.match(/^SUMMARY(?:;[^:]*)?:(.*)$/im);
    const dtStartMatch = block.match(/^DTSTART(?:;[^:]*)?:(\d{8}(?:T\d{6}Z?)?)/im);
    const descMatch = block.match(/^DESCRIPTION(?:;[^:]*)?:(.*)$/im);
    if (!summaryMatch) continue;

    const title = summaryMatch[1].trim();
    const rawDate = dtStartMatch?.[1] ?? '';
    let isoDate = referenceDate.toISOString().slice(0, 10);
    if (/^\d{8}/.test(rawDate)) {
      const yyyy = rawDate.slice(0, 4);
      const mm = rawDate.slice(4, 6);
      const dd = rawDate.slice(6, 8);
      isoDate = `${yyyy}-${mm}-${dd}`;
    }

    const lower = title.toLowerCase();
    const kind: CourseDeadline['kind'] =
      lower.includes('exam') || lower.includes('midterm') || lower.includes('final')
        ? 'exam'
        : lower.includes('quiz')
          ? 'quiz'
          : lower.includes('lab')
            ? 'lab'
            : 'assignment';

    deadlines.push({
      id: `ics_${i + 1}`,
      title,
      dueDate: isoDate,
      kind,
      notes: descMatch?.[1]?.replace(/\\n/g, ' ').trim(),
    });
  }

  return deadlines.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

export function buildVsCodeMcpConfig(serverOrigin: string, token: string): string {
  const cleanOrigin = serverOrigin.replace(/\/$/, '');
  return JSON.stringify(
    {
      servers: {
        ahaboard: {
          type: 'http',
          url: `${cleanOrigin}/api/mcp`,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      },
    },
    null,
    2
  );
}

export function buildLocalMcpBridgeScript(serverOrigin: string, token: string): string {
  const cleanOrigin = serverOrigin.replace(/\/$/, '');
  return `#!/usr/bin/env node
/**
 * Ahaboard Studio Local MCP Bridge (stdio <-> HTTP JSON-RPC 2.0)
 * Usage in .vscode/mcp.json:
 *   { "servers": { "ahaboard-local": { "command": "node", "args": ["./ahaboard-mcp-bridge.mjs"] } } }
 */
import readline from 'node:readline';

const MCP_ENDPOINT = process.env.AHABOARD_MCP_URL || '${cleanOrigin}/api/mcp';
const MCP_TOKEN = process.env.AHABOARD_MCP_TOKEN || '${token}';

const rl = readline.createInterface({ input: process.stdin, terminal: false });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const payload = JSON.parse(trimmed);
    const res = await fetch(MCP_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + MCP_TOKEN,
      },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    process.stdout.write(JSON.stringify(json) + '\\n');
  } catch (err) {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
      }) + '\\n'
    );
  }
});
`;
}

export function toSafeHttpUrl(rawUrl?: string): string {
  if (!rawUrl) return '#';
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Reject invalid URLs
  }
  return '#';
}

export function sanitizeRelativeFilePath(rawPath: string): string {
  const clean = rawPath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  const segments = clean.split('/').filter((s) => s.length > 0 && s !== '.' && s !== '..');
  return segments.length > 0 ? segments.join('/') : 'file.txt';
}

export function generateCryptoMcpToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  let token = 'aha_';
  for (let i = 0; i < bytes.length; i++) {
    token += alphabet[bytes[i] % alphabet.length];
  }
  return token;
}
