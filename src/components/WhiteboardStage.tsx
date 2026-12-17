import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Download,
  Hand,
  HelpCircle,
  Loader2,
  Mic,
  MicOff,
  Minus,
  Pause,
  PenTool,
  Play,
  Plus,
  RotateCcw,
  Send,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import type { BoardAnnotation, BoardPrimitive, ByokKeys, MascotTone, QuizQuestion, WhiteboardLesson } from '../shared/types';
import { apiPostJson, ClientApiError } from '../lib/apiClient';
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  computeStepAudioWatchdogMs,
  ensureFullBoardSpread,
  formatStopwatch,
  isLongLecture,
  resolveStepCompletionAction,
} from '../utils/whiteboardMath';
import { BoardPrimitiveRenderer, getLivePenPosition, getPrimitiveBounds } from './BoardPrimitiveRenderer';
import { QUIZ_POINTER_AVATAR, WHITEBOARD_TUTOR_AVATAR } from './PreppingScreen';
import { UserScratchpad } from './UserScratchpad';

interface WhiteboardStageProps {
  lesson: WhiteboardLesson;
  scratchpadAnnotations: BoardAnnotation[];
  onUpdateScratchpad: (next: BoardAnnotation[]) => void;
  byok: ByokKeys;
  onUpdateLesson: (next: WhiteboardLesson) => void;
  onByokNeeded: (err: ClientApiError, retry: () => void) => void;
  onBackHome: () => void;
  onMascotReact: (mood: string, message: string, tone?: MascotTone) => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'];
const SPEED_OPTIONS = [1, 1.25, 1.5] as const;

function estimatePrimitiveBottom(p: BoardPrimitive): number {
  if (p.type === 'circle') return p.y + (p.r ?? 36) + 24;
  if (p.type === 'arrow' || p.type === 'line' || p.type === 'curve') {
    return Math.max(p.y, p.y2 ?? p.y, p.cy ?? p.y) + 28;
  }
  if (p.type === 'text') {
    const fs = p.fontSize ? Math.max(22, Math.min(36, Math.round(p.fontSize * 1.15))) : 26;
    const wrapW = p.w ?? 520;
    const approxLines = Math.max(1, Math.min(8, Math.ceil((p.label?.length ?? 20) / Math.max(18, wrapW / (fs * 0.48)))));
    return p.y + approxLines * Math.round(fs * 1.38) + 20;
  }
  if (p.type === 'callout') {
    const wrapW = p.w ?? 450;
    const titleLines = Math.max(1, Math.min(2, Math.ceil((p.label?.length ?? 16) / Math.max(18, wrapW / 13.5))));
    const bodyLines = Math.max(1, Math.min(7, Math.ceil((p.sublabel?.length ?? 40) / Math.max(20, wrapW / 11.5))));
    return p.y + 42 + titleLines * 32 + bodyLines * 31 + 18;
  }
  return p.y + Math.max(60, p.h ?? 130) + 24;
}

function getPencilAnchor(p?: BoardPrimitive): { x: number; y: number } | null {
  if (!p) return null;
  if (p.type === 'arrow' || p.type === 'line' || p.type === 'curve') {
    return { x: p.x2 ?? p.x + 120, y: p.y2 ?? p.y };
  }
  if (p.type === 'circle') {
    return { x: p.x + (p.r ?? 36), y: p.y };
  }
  return {
    x: Math.min(BOARD_WIDTH - 48, p.x + Math.min(320, (p.w ?? 260) * 0.72)),
    y: p.y + 34,
  };
}

export function WhiteboardStage({
  lesson,
  scratchpadAnnotations,
  onUpdateScratchpad,
  byok,
  onUpdateLesson,
  onByokNeeded,
  onBackHome,
  onMascotReact,
}: WhiteboardStageProps) {
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [revealedCount, setRevealedCount] = useState(1);
  const [activeWriteProgress, setActiveWriteProgress] = useState(0.05);
  const [isLivePlaying, setIsLivePlaying] = useState(true);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [playbackRate, setPlaybackRate] = useState<(typeof SPEED_OPTIONS)[number]>(1);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [audioDoneForStep, setAudioDoneForStep] = useState(false);
  const [boardSurfaceMode, setBoardSurfaceMode] = useState<'ai' | 'scratchpad'>('ai');

  // Stopwatch & duration warning
  const [elapsedSeconds, setElapsedSeconds] = useState(lesson.elapsedSeconds ?? 0);
  const [warningDismissed, setWarningDismissed] = useState(false);

  // On-board Quiz / Socratic WAIT state (ONLY pauses auto-advance when waiting for user input!)
  const [activeQuizPopup, setActiveQuizPopup] = useState<QuizQuestion | null>(null);
  const [triggeredQuizIds, setTriggeredQuizIds] = useState<Record<string, boolean>>({});
  const [revealedDontKnowIds, setRevealedDontKnowIds] = useState<Record<string, boolean>>({});
  const [waitingForSocratic, setWaitingForSocratic] = useState(false);
  const [socraticClearedSteps, setSocraticClearedSteps] = useState<Record<string, boolean>>({});
  const [lectureCompleted, setLectureCompleted] = useState(false);

  // Inline on-board Q&A interrupt + Resume-in-context
  const [interruptInput, setInterruptInput] = useState('');
  const [isInterrupting, setIsInterrupting] = useState(false);
  const [resumeContext, setResumeContext] = useState<{ stepIndex: number; title: string } | null>(null);
  const [qaBubble, setQaBubble] = useState<{ question: string; reply: string } | null>(null);

  // Background chapter expansion (resilient multi-wave streaming for 15–40m lectures!)
  const [isExpandingChapters, setIsExpandingChapters] = useState(false);
  const expandedWavesRef = useRef<Record<number, number>>({});
  const [expandRetryTick, setExpandRetryTick] = useState(0);

  const [isListening, setIsListening] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [selectedNote, setSelectedNote] = useState<{
    stepIdx: number;
    prim: BoardPrimitive;
    label: string;
    anchorXPercent: number;
    anchorYPercent: number;
  } | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const scrollAnchorRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speechSeqRef = useRef(0);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const lessonRef = useRef(lesson);
  lessonRef.current = lesson;

  const currentStep = lesson.steps[activeStepIndex] ?? lesson.steps[0];
  const longWarning = lesson.longLectureWarning || isLongLecture(lesson.estimatedMinutes);
  const isWaitingForUser = Boolean(activeQuizPopup || waitingForSocratic || isInterrupting);

  const stopAllAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      speechSeqRef.current += 1;
      stopAllAudio();
    };
  }, [stopAllAudio]);

  // Smoothly auto-scroll continuous ivory board to follow newly handwritten steps & quizzes
  useEffect(() => {
    if (boardSurfaceMode !== 'ai') return;
    if (activeStepIndex === 0 && !activeQuizPopup && !waitingForSocratic) return;
    const t = window.setTimeout(() => {
      scrollAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 180);
    return () => window.clearTimeout(t);
  }, [activeStepIndex, activeQuizPopup?.id, waitingForSocratic, boardSurfaceMode]);

  // Live Stopwatch — ticks continuously while LIVE and pauses cleanly on Pause / Quiz / Q&A
  useEffect(() => {
    if (!isLivePlaying || isWaitingForUser || lectureCompleted) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isLivePlaying, isWaitingForUser, lectureCompleted]);

  // Reset live handwriting cursor whenever we enter a new step
  useEffect(() => {
    if (!currentStep) return;
    setRevealedCount(1);
    setActiveWriteProgress(0.04);
    setWaitingForSocratic(false);
    setLectureCompleted(false);
  }, [activeStepIndex, currentStep?.id]);

  // LIVE CHARACTER-BY-CHARACTER HANDWRITING & STROKE DRAWING ENGINE (~30fps)
  useEffect(() => {
    if (!currentStep || !isLivePlaying || isWaitingForUser || selectedNote) return;
    const total = currentStep.primitives.length;
    if (total === 0) return;
    const activePrim = currentStep.primitives[Math.min(total - 1, Math.max(0, revealedCount - 1))];
    if (revealedCount >= total && activeWriteProgress >= 1) return;

    // Pacing per block based on character count so handwriting looks crisp, natural & alive!
    const textLen = (activePrim?.label?.length ?? 0) + (activePrim?.sublabel?.length ?? 0);
    const baseMs =
      activePrim?.type === 'image' || activePrim?.type === 'barChart'
        ? 900
        : Math.max(950, Math.min(2600, 700 + textLen * 14));
    const stepDelta = 34 / Math.max(350, baseMs / playbackRate);

    const timer = window.setInterval(() => {
      setActiveWriteProgress((prev) => {
        const next = prev + stepDelta;
        if (next >= 1) {
          if (revealedCount < total) {
            setRevealedCount((c) => Math.min(total, c + 1));
            return 0.04;
          }
          return 1;
        }
        return next;
      });
    }, 34);

    return () => window.clearInterval(timer);
  }, [
    currentStep,
    isLivePlaying,
    isWaitingForUser,
    selectedNote,
    revealedCount,
    activeWriteProgress,
    playbackRate,
  ]);

  // Speak text with bounded timeout + graceful Web Speech fallback
  const speakTextOnce = useCallback(
    async (textToSpeak: string, seq: number, rate: number, onComplete: () => void) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        if (seq === speechSeqRef.current) {
          setIsSpeaking(false);
          onComplete();
        }
      };

      try {
        setIsSpeaking(true);
        const controller = new AbortController();
        const fetchTimeout = window.setTimeout(() => controller.abort(), 4500);
        const res = await fetch('/api/tutor/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: textToSpeak, language: lessonRef.current.language }),
          signal: controller.signal,
        });
        window.clearTimeout(fetchTimeout);
        if (!res.ok) throw new Error('Edge TTS unavailable');
        const blob = await res.blob();
        if (seq !== speechSeqRef.current) return;
        if (blob.size < 100) throw new Error('Empty audio payload');

        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.playbackRate = rate;
        audioRef.current = audio;
        audio.onended = () => {
          URL.revokeObjectURL(url);
          done();
        };
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          done();
        };
        await audio.play();
      } catch {
        if (seq !== speechSeqRef.current) return;
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          try {
            window.speechSynthesis.cancel();
            const utter = new SpeechSynthesisUtterance(textToSpeak);
            utter.rate = rate;
            utter.onend = () => done();
            utter.onerror = () => done();
            window.speechSynthesis.speak(utter);
            return;
          } catch {
            // Fall through to silent pacing
          }
        }
        setIsSpeaking(false);
      }
    },
    []
  );

  // Guaranteed Audio + Watchdog per Step (NEVER stalls auto-continuation!)
  useEffect(() => {
    if (!currentStep) return;
    const seq = ++speechSeqRef.current;
    stopAllAudio();
    setAudioDoneForStep(false);

    if (!isLivePlaying || isWaitingForUser) {
      setIsSpeaking(false);
      return;
    }

    const baseWatchdogMs = computeStepAudioWatchdogMs(currentStep, audioEnabled);
    const watchdogMs = Math.max(3800, Math.round(baseWatchdogMs / playbackRate));
    const watchdogTimer = window.setTimeout(() => {
      if (seq === speechSeqRef.current) {
        setIsSpeaking(false);
        setAudioDoneForStep(true);
      }
    }, watchdogMs);

    if (audioEnabled && currentStep.spokenNarration?.trim()) {
      void speakTextOnce(currentStep.spokenNarration.trim(), seq, playbackRate, () => {
        window.clearTimeout(watchdogTimer);
        setAudioDoneForStep(true);
      });
    }

    return () => {
      speechSeqRef.current += 1;
      window.clearTimeout(watchdogTimer);
      stopAllAudio();
    };
  }, [
    activeStepIndex,
    isLivePlaying,
    audioEnabled,
    playbackRate,
    isWaitingForUser,
    currentStep?.id,
    currentStep?.spokenNarration,
    speakTextOnce,
    stopAllAudio,
  ]);

  // Speak quiz prompt aloud when Quiz triggers
  useEffect(() => {
    if (!activeQuizPopup || !audioEnabled) return;
    const seq = ++speechSeqRef.current;
    stopAllAudio();
    void speakTextOnce(`Take a look at the board. ${activeQuizPopup.question}`, seq, playbackRate, () => {});
  }, [activeQuizPopup?.id, audioEnabled, playbackRate, speakTextOnce, stopAllAudio]);

  // DETERMINISTIC AUTO-CONTINUATION ENGINE (waits for LIVE handwriting + audio, then advances seamlessly!)
  useEffect(() => {
    if (!currentStep || !isLivePlaying || isWaitingForUser || selectedNote) return;
    const totalPrimitives = currentStep.primitives.length;
    if (revealedCount < totalPrimitives || activeWriteProgress < 0.99) return;
    if (!audioDoneForStep) return;

    const decision = resolveStepCompletionAction(
      currentStep,
      activeStepIndex,
      lesson.steps.length,
      lesson.quiz ?? [],
      triggeredQuizIds,
      Boolean(socraticClearedSteps[currentStep.id])
    );

    if (decision.action === 'show_quiz') {
      const t = window.setTimeout(() => {
        setTriggeredQuizIds((prev) => ({ ...prev, [decision.quiz.id]: true }));
        setActiveQuizPopup(decision.quiz);
        onMascotReact('Your Turn!', 'Quiz written on the board — pick your answer below.', 'warning');
      }, 650);
      return () => window.clearTimeout(t);
    }

    if (decision.action === 'show_socratic') {
      const t = window.setTimeout(() => {
        setWaitingForSocratic(true);
      }, 650);
      return () => window.clearTimeout(t);
    }

    if (decision.action === 'advance') {
      const t = window.setTimeout(() => {
        setQaBubble(null);
        setActiveStepIndex(decision.nextStepIndex);
      }, 1100);
      return () => window.clearTimeout(t);
    }

    if (decision.action === 'complete' && !isExpandingChapters && !lesson.hasMoreChapters) {
      setLectureCompleted(true);
    }
  }, [
    currentStep,
    isLivePlaying,
    isWaitingForUser,
    selectedNote,
    revealedCount,
    activeWriteProgress,
    audioDoneForStep,
    activeStepIndex,
    lesson.steps.length,
    lesson.quiz,
    lesson.hasMoreChapters,
    isExpandingChapters,
    triggeredQuizIds,
    socraticClearedSteps,
    onMascotReact,
  ]);

  // Resilient Multi-Chapter Background Streaming (continues seamlessly up to 15–40 min lecture!)
  const targetTotalSteps = Math.max(
    3,
    Math.min(
      9,
      lesson.plannedChapters ??
        (lesson.lectureDepth === 'deep' ? 7 : lesson.lectureDepth === 'standard' ? 5 : 3)
    )
  );

  useEffect(() => {
    if (!lesson.hasMoreChapters || isExpandingChapters) return;
    if (lesson.id.startsWith('sample_')) return;
    if (lesson.steps.length >= targetTotalSteps) return;
    // Keep at least 2 steps buffered ahead of the student at all times!
    if (lesson.steps.length >= 3 && activeStepIndex < lesson.steps.length - 2) return;

    const waveKey = lesson.steps.length;
    const attempts = expandedWavesRef.current[waveKey] ?? 0;
    if (attempts >= 2) return;

    expandedWavesRef.current[waveKey] = attempts + 1;
    const chapterNumber = Math.max(1, Math.ceil(lesson.steps.length / 2));
    setIsExpandingChapters(true);

    void (async () => {
      try {
        const res = await apiPostJson<{
          steps: WhiteboardLesson['steps'];
          newQuiz?: QuizQuestion | null;
        }>('/api/tutor/lesson/expand', { lesson: lessonRef.current, chapterIndex: chapterNumber }, byok);

        if (res.steps && res.steps.length > 0) {
          const latest = lessonRef.current;
          const nextTranscript = [
            ...latest.transcript,
            ...res.steps.map((s, idx) => ({
              id: `tr_exp_${Date.now()}_${idx}`,
              speaker: 'tutor' as const,
              text: s.spokenNarration,
              stepIndex: latest.steps.length + idx,
              timestamp: new Date().toISOString(),
            })),
          ];
          const nextQuizzes =
            res.newQuiz && !(latest.quiz ?? []).some((q) => q.id === res.newQuiz!.id)
              ? [...(latest.quiz ?? []), res.newQuiz]
              : latest.quiz ?? [];

          const nextSteps = [...latest.steps, ...res.steps];
          onUpdateLesson({
            ...latest,
            steps: nextSteps,
            transcript: nextTranscript,
            quiz: nextQuizzes,
            hasMoreChapters: nextSteps.length < targetTotalSteps,
          });
        }
      } catch {
        // Retry once cleanly after 2.5s instead of killing the full lecture on a transient hiccup
        if (attempts === 0) {
          window.setTimeout(() => setExpandRetryTick((n) => n + 1), 2500);
        } else {
          onUpdateLesson({ ...lessonRef.current, hasMoreChapters: false });
        }
      } finally {
        setIsExpandingChapters(false);
      }
    })();
  }, [
    activeStepIndex,
    lesson.hasMoreChapters,
    lesson.steps.length,
    lesson.id,
    targetTotalSteps,
    isExpandingChapters,
    expandRetryTick,
    byok,
    onUpdateLesson,
  ]);

  // Continuous accumulated board steps (Steps 0..activeStepIndex stay visible top-to-bottom like a real whiteboard!)
  const visibleSteps = useMemo(() => {
    return lesson.steps.slice(0, activeStepIndex + 1).map((step, idx) => {
      const spread = ensureFullBoardSpread(step.primitives);
      const isCurrent = idx === activeStepIndex;
      const shownPrimitives = isCurrent ? spread.slice(0, Math.min(spread.length, revealedCount)) : spread;
      const maxBottom = spread.reduce((acc, p) => Math.max(acc, estimatePrimitiveBottom(p)), 360);
      const contentHeight = Math.max(380, Math.min(BOARD_HEIGHT, maxBottom + 16));
      const checkpointQuiz = step.checkpointQuizId
        ? (lesson.quiz ?? []).find((q) => q.id === step.checkpointQuizId) ?? null
        : null;
      const showHandwrittenQuizOnBoard = Boolean(
        checkpointQuiz &&
          (activeQuizPopup?.id === checkpointQuiz.id ||
            triggeredQuizIds[checkpointQuiz.id] ||
            checkpointQuiz.selectedIndex !== undefined ||
            idx < activeStepIndex)
      );
      return {
        step,
        idx,
        isCurrent,
        shownPrimitives,
        totalPrimitives: spread.length,
        contentHeight,
        checkpointQuiz,
        showHandwrittenQuizOnBoard,
      };
    });
  }, [lesson.steps, lesson.quiz, activeStepIndex, revealedCount, activeQuizPopup?.id, triggeredQuizIds]);

  const submitInterruptQuestion = async (rawQuestion: string) => {
    const q = rawQuestion.trim();
    if (!q || isInterrupting) return;

    const pausedAtStep = activeStepIndex;
    const pausedStepTitle = currentStep?.title || `Step ${pausedAtStep + 1}`;
    if (currentStep) {
      setSocraticClearedSteps((prev) => ({ ...prev, [currentStep.id]: true }));
    }
    setSelectedNote(null);
    setWaitingForSocratic(false);
    setActiveQuizPopup(null);
    setIsInterrupting(true);
    setErrorBanner(null);
    stopAllAudio();

    const runCall = async () => {
      try {
        const result = await apiPostJson<{
          reply: string;
          newStep: WhiteboardLesson['steps'][number];
        }>(
          '/api/tutor/interrupt',
          {
            lesson: lessonRef.current,
            studentQuestion: q,
            currentStepIndex: pausedAtStep,
          },
          byok
        );

        const latest = lessonRef.current;
        const insertAt = Math.min(latest.steps.length, pausedAtStep + 1);
        const nextSteps = [
          ...latest.steps.slice(0, insertAt),
          result.newStep,
          ...latest.steps.slice(insertAt),
        ].map((s, i) => ({ ...s, stepNumber: i + 1 }));

        const nextTranscript = [
          ...latest.transcript,
          {
            id: `tr_u_${Date.now()}`,
            speaker: 'student' as const,
            text: q,
            timestamp: new Date().toISOString(),
          },
          {
            id: `tr_t_${Date.now() + 1}`,
            speaker: 'tutor' as const,
            text: result.reply,
            stepIndex: insertAt,
            timestamp: new Date().toISOString(),
          },
        ];

        onUpdateLesson({
          ...latest,
          steps: nextSteps,
          transcript: nextTranscript,
        });
        setInterruptInput('');
        setQaBubble({ question: q, reply: result.reply });
        setActiveStepIndex(insertAt);
        setResumeContext({
          stepIndex: Math.min(
            nextSteps.length - 1,
            pausedAtStep + 2 < nextSteps.length ? pausedAtStep + 2 : insertAt
          ),
          title: pausedStepTitle,
        });
      } catch (err) {
        if (err instanceof ClientApiError && err.isByokRecoverable) {
          onByokNeeded(err, () => void runCall());
        } else {
          setErrorBanner(err instanceof Error ? err.message : 'Could not answer question right now.');
        }
      } finally {
        setIsInterrupting(false);
      }
    };

    await runCall();
  };

  const handleInterruptSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    await submitInterruptQuestion(interruptInput);
  };

  const handleSelectBoardNote = (stepIdx: number, prim: BoardPrimitive, contentHeight: number) => {
    if (selectedNote?.stepIdx === stepIdx && selectedNote?.prim.id === prim.id) {
      setSelectedNote(null);
      return;
    }
    const bounds = getPrimitiveBounds(prim);
    const centerXPercent = ((bounds.x + bounds.w / 2) / BOARD_WIDTH) * 100;
    const bottomYPercent = ((bounds.y + bounds.h) / contentHeight) * 100;
    const snippet = [prim.label, prim.sublabel].filter(Boolean).join(' — ').trim() || 'this diagram';
    setSelectedNote({
      stepIdx,
      prim,
      label: snippet.slice(0, 120),
      anchorXPercent: Math.max(18, Math.min(82, centerXPercent)),
      anchorYPercent: Math.max(8, Math.min(96, bottomYPercent)),
    });
  };

  const handleResumeAfterQuery = () => {
    if (!resumeContext) return;
    const target = Math.max(0, Math.min(lesson.steps.length - 1, resumeContext.stepIndex));
    setResumeContext(null);
    setQaBubble(null);
    setActiveStepIndex(target);
  };

  const toggleVoiceMic = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      inputRef.current?.focus();
      setErrorBanner('Voice input requires Chrome/Edge — type your question below anytime.');
      return;
    }

    const rec = new SpeechRec() as {
      lang: string;
      interimResults: boolean;
      onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onerror: () => void;
      onend: () => void;
      start: () => void;
      stop: () => void;
    };
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript;
      if (transcript) {
        setInterruptInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => setIsListening(false);
    rec.onend = () => setIsListening(false);
    recognitionRef.current = rec;
    setIsListening(true);
    rec.start();
  };

  const handleExportPng = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const xml = new XMLSerializer().serializeToString(svg);
    const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = BOARD_WIDTH;
      canvas.height = BOARD_HEIGHT;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFDF7';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngUrl = canvas.toDataURL('image/png');
        const link = document.createElement('a');
        link.href = pngUrl;
        link.download = `${lesson.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
        link.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const handleSelectQuizAnswer = (qId: string, optionIdx: number) => {
    const targetQ = (lesson.quiz ?? []).find((q) => q.id === qId);
    const updatedQuizList = (lesson.quiz ?? []).map((q) =>
      q.id === qId ? { ...q, selectedIndex: optionIdx } : q
    );
    onUpdateLesson({ ...lesson, quiz: updatedQuizList });

    if (activeQuizPopup && activeQuizPopup.id === qId) {
      setActiveQuizPopup({ ...activeQuizPopup, selectedIndex: optionIdx });
    }

    if (targetQ) {
      if (optionIdx === targetQ.correctIndex) {
        onMascotReact('Spot On!', 'Correct! Continuing your lesson.', 'celebrate');
      } else {
        onMascotReact('Trap Caught', targetQ.trapNote || 'Review the highlighted note before continuing.', 'warning');
      }
    }
  };

  const handleResumeFromQuizPopup = () => {
    setActiveQuizPopup(null);
    if (activeStepIndex < lesson.steps.length - 1) {
      setActiveStepIndex((i) => i + 1);
    } else if (!lesson.hasMoreChapters && !isExpandingChapters) {
      setLectureCompleted(true);
    }
  };

  const cycleSpeed = () => {
    const nextIdx = (SPEED_OPTIONS.indexOf(playbackRate) + 1) % SPEED_OPTIONS.length;
    setPlaybackRate(SPEED_OPTIONS[nextIdx]);
  };

  const targetTotalSec = Math.max(60, lesson.estimatedMinutes * 60);

  // Split narration into bold lead phrase + calm body (matches ahaboard.ai caption style!)
  const captionParts = useMemo(() => {
    const text = qaBubble?.reply || currentStep?.spokenNarration || '';
    const words = text.trim().split(/\s+/);
    if (words.length <= 5) return { lead: text, rest: '' };
    return {
      lead: words.slice(0, 5).join(' '),
      rest: words.slice(5).join(' '),
    };
  }, [qaBubble?.reply, currentStep?.spokenNarration]);

  return (
    <section
      data-testid="whiteboard-classroom-stage"
      data-step-index={activeStepIndex}
      data-total-steps={lesson.steps.length}
      className="fixed inset-0 z-40 w-screen h-screen bg-[#FFFDF7] text-[#161B2E] flex flex-col overflow-hidden"
      aria-label="Full-Screen AI Whiteboard Classroom"
    >
      {/* TOP-LEFT FLOATING PAPER PILLS: Back | Zoom | Live Stopwatch */}
      <div className="fixed top-4 left-4 z-30 flex items-center gap-2">
        <button
          type="button"
          onClick={onBackHome}
          aria-label="Back to home"
          className="w-10 h-10 rounded-full bg-white/95 border border-[#E7E1CF] shadow-sm hover:bg-[#FAF6E8] flex items-center justify-center text-[#1A1F36] transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <div className="inline-flex items-center gap-1.5 h-10 px-3 rounded-full bg-white/95 border border-[#E7E1CF] shadow-sm text-xs font-semibold text-[#1A1F36]">
          <button
            type="button"
            onClick={() => setZoomPercent((z) => Math.max(80, z - 10))}
            aria-label="Zoom out"
            className="p-1 rounded-full hover:bg-[#F5F0DF] transition-colors"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono-tabular w-10 text-center">{zoomPercent}%</span>
          <button
            type="button"
            onClick={() => setZoomPercent((z) => Math.min(130, z + 10))}
            aria-label="Zoom in"
            className="p-1 rounded-full hover:bg-[#F5F0DF] transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div
          data-testid="lecture-stopwatch"
          className="hidden sm:inline-flex items-center gap-2 h-10 px-3.5 rounded-full bg-white/95 border border-[#E7E1CF] shadow-sm text-xs font-medium text-[#475569]"
        >
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full ${
              isLivePlaying && !isWaitingForUser && !lectureCompleted
                ? 'bg-[#16A34A] animate-pulse'
                : 'bg-[#D97706]'
            }`}
          />
          <Clock className={`w-3.5 h-3.5 ${isLivePlaying && !isWaitingForUser && !lectureCompleted ? 'text-[#16A34A]' : 'text-[#D97706]'}`} />
          <span className="font-mono-tabular text-[#1A1F36] font-semibold">{formatStopwatch(elapsedSeconds)}</span>
          <span className="text-[#94A3B8]">/ {formatStopwatch(targetTotalSec)}</span>
          <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
          <span className="font-semibold text-[#1A1F36]">
            Ch {activeStepIndex + 1}/{Math.max(lesson.steps.length, lesson.hasMoreChapters ? targetTotalSteps : lesson.steps.length)}
          </span>
          {isLivePlaying && !isWaitingForUser && (revealedCount < (currentStep?.primitives.length ?? 0) || activeWriteProgress < 0.99) ? (
            <span data-testid="live-writing-badge" className="inline-flex items-center gap-1 text-[#15803D] font-bold">
              Writing live…
            </span>
          ) : isExpandingChapters ? (
            <span className="inline-flex items-center gap-1 text-[#B45309] font-semibold">
              <Loader2 className="w-3 h-3 animate-spin" />
              Next chapter…
            </span>
          ) : null}
        </div>
      </div>

      {/* TOP-RIGHT FLOATING PAPER PILLS: AI Board/Scratchpad | Speed | Sound | Export | Quiz | End Lesson */}
      <div className="fixed top-4 right-4 z-30 flex items-center gap-2">
        <div className="inline-flex items-center p-1 rounded-full bg-[#F3EFE0]/95 border border-[#E7E1CF] shadow-sm text-xs font-semibold">
          <button
            type="button"
            onClick={() => setBoardSurfaceMode('ai')}
            className={`px-3.5 py-1.5 rounded-full transition-all whitespace-nowrap ${
              boardSurfaceMode === 'ai'
                ? 'bg-white text-[#1A1F36] shadow-xs'
                : 'text-[#64748B] hover:text-[#1A1F36]'
            }`}
          >
            Interactive
          </button>
          <button
            type="button"
            data-testid="tab-scratchpad"
            onClick={() => setBoardSurfaceMode('scratchpad')}
            className={`inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full transition-all whitespace-nowrap ${
              boardSurfaceMode === 'scratchpad'
                ? 'bg-white text-[#1A1F36] shadow-xs'
                : 'text-[#64748B] hover:text-[#1A1F36]'
            }`}
          >
            <PenTool className="w-3 h-3" />
            Scratchpad
          </button>
        </div>

        <div className="hidden md:inline-flex items-center gap-1 h-10 px-2 rounded-full bg-white/95 border border-[#E7E1CF] shadow-sm text-xs font-semibold text-[#1A1F36]">
          <button
            type="button"
            onClick={cycleSpeed}
            aria-label="Change narration speed"
            className="px-2.5 py-1 rounded-full hover:bg-[#F5F0DF] font-mono-tabular"
          >
            {playbackRate}x
          </button>
          <button
            type="button"
            onClick={() => {
              const nextAudio = !audioEnabled;
              setAudioEnabled(nextAudio);
              if (!nextAudio) stopAllAudio();
            }}
            aria-label={audioEnabled ? 'Mute tutor voice' : 'Unmute tutor voice'}
            className="p-2 rounded-full hover:bg-[#F5F0DF] transition-colors"
          >
            {audioEnabled ? (
              <Volume2 className={`w-4 h-4 ${isSpeaking ? 'text-[#2563EB]' : 'text-[#1A1F36]'}`} />
            ) : (
              <VolumeX className="w-4 h-4 text-[#94A3B8]" />
            )}
          </button>
        </div>

        {(lesson.quiz?.length ?? 0) > 0 && (
          <button
            type="button"
            data-testid="pop-quiz-button"
            onClick={() => {
              const nextQ = (lesson.quiz ?? []).find((q) => q.selectedIndex === undefined) ?? lesson.quiz?.[0];
              if (nextQ) {
                stopAllAudio();
                setTriggeredQuizIds((prev) => ({ ...prev, [nextQ.id]: true }));
                setActiveQuizPopup(nextQ);
              }
            }}
            aria-label="Open live handwritten quiz"
            title="Live Quiz Check"
            className="w-10 h-10 rounded-full bg-white/95 border border-[#E7E1CF] shadow-sm hover:bg-[#FEF9C3] flex items-center justify-center text-[#1A1F36] transition-colors"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          onClick={handleExportPng}
          aria-label="Export whiteboard PNG"
          title="Export Board PNG"
          className="hidden sm:flex w-10 h-10 rounded-full bg-white/95 border border-[#E7E1CF] shadow-sm hover:bg-[#FAF6E8] items-center justify-center text-[#1A1F36] transition-colors"
        >
          <Download className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onBackHome}
          className="h-10 px-4 rounded-full bg-white/95 border border-[#E7E1CF] shadow-sm hover:bg-[#FAF6E8] text-xs font-bold text-[#1A1F36] whitespace-nowrap transition-colors"
        >
          End Lesson
        </button>
      </div>

      {/* Subtle Floating Banners (Long Lecture / Resume / Error) */}
      {(longWarning && !warningDismissed) || resumeContext || errorBanner ? (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-30 w-[min(92vw,680px)] space-y-2 pointer-events-auto">
          {longWarning && !warningDismissed && (
            <div
              role="status"
              data-testid="long-lecture-warning"
              className="rounded-2xl px-4 py-2.5 bg-[#FEF9C3]/95 border border-[#FDE047] text-[#713F12] shadow-md flex items-center justify-between gap-3 text-xs"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-[#CA8A04]" />
                <span>
                  <strong>Deep Lecture (~{lesson.estimatedMinutes} min):</strong> New handwritten chapters stream seamlessly as you learn.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setWarningDismissed(true)}
                className="px-2.5 py-1 rounded-lg font-bold hover:bg-black/5 shrink-0"
              >
                Got it
              </button>
            </div>
          )}

          {resumeContext && (
            <div
              data-testid="resume-lecture-banner"
              className="rounded-2xl px-4 py-2.5 bg-[#ECFDF5]/95 border border-[#6EE7B7] text-[#065F46] shadow-md flex items-center justify-between gap-3 text-xs"
            >
              <span>
                <strong>Clarification written on the board!</strong> Resume at <em>{resumeContext.title}</em>
              </span>
              <button
                type="button"
                onClick={handleResumeAfterQuery}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#1B1D36] text-white text-xs font-bold"
              >
                <Play className="w-3 h-3" />
                Resume
              </button>
            </div>
          )}

          {errorBanner && (
            <div
              role="alert"
              className="rounded-2xl px-4 py-2.5 bg-[#FFF1F2]/95 border border-[#FDA4AF] text-[#9F1239] shadow-md flex items-center justify-between gap-3 text-xs"
            >
              <span>{errorBanner}</span>
              <button type="button" onClick={() => setErrorBanner(null)} aria-label="Dismiss error">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      ) : null}

      {/* FULL-SCREEN WARM-IVORY WHITEBOARD SURFACE (EDGE-TO-EDGE LEFT TO RIGHT, TOP TO BOTTOM!) */}
      {boardSurfaceMode === 'ai' ? (
        <div
          onClick={() => setSelectedNote(null)}
          className="flex-1 w-full h-full overflow-y-auto overflow-x-auto notebook-paper"
        >
          <div
            className="mx-auto px-4 sm:px-8 pt-20 pb-96 space-y-10 transition-[width] duration-200"
            style={{ width: `${Math.max(100, zoomPercent)}%`, maxWidth: zoomPercent <= 100 ? '100%' : undefined }}
          >
            {visibleSteps.map(
              ({
                step,
                idx,
                isCurrent,
                shownPrimitives,
                totalPrimitives,
                contentHeight,
                checkpointQuiz,
                showHandwrittenQuizOnBoard,
              }) => {
                const newestPrim = shownPrimitives[shownPrimitives.length - 1];
                const isActivelyWriting =
                  isCurrent &&
                  isLivePlaying &&
                  !isWaitingForUser &&
                  !lectureCompleted &&
                  (revealedCount < totalPrimitives || activeWriteProgress < 0.99);
                const penPos =
                  newestPrim && (isActivelyWriting || (isCurrent && isLivePlaying && isSpeaking && !isWaitingForUser))
                    ? getLivePenPosition(newestPrim, isActivelyWriting ? activeWriteProgress : 1)
                    : null;

                return (
                  <article key={`${step.id}_${idx}`} className="w-full space-y-6">
                    {idx > 0 && <hr className="border-t border-dashed border-[#E6DFC9] my-2" />}

                    {/* Full Edge-to-Edge 1400px Handwritten Board SVG + Floating Click-to-Ask Pill */}
                    <div className="relative w-full">
                      <svg
                        ref={isCurrent ? svgRef : undefined}
                        data-testid={isCurrent ? 'whiteboard-svg' : `whiteboard-svg-step-${idx}`}
                        viewBox={`0 0 ${BOARD_WIDTH} ${contentHeight}`}
                        className="w-full h-auto block select-none"
                        preserveAspectRatio="xMidYMin meet"
                      >
                        <defs>
                          <marker id="ah-arrow" markerWidth="11" markerHeight="11" refX="8" refY="4" orient="auto">
                            <polygon points="0 0, 9 4, 0 8" fill="currentColor" />
                          </marker>
                        </defs>

                        {shownPrimitives.map((prim, pIdx) => {
                          const isNewest = isCurrent && pIdx === shownPrimitives.length - 1;
                          return (
                            <BoardPrimitiveRenderer
                              key={`${prim.id}_${idx}`}
                              prim={{ ...prim, isCurrentStep: isCurrent }}
                              writeProgress={isNewest ? activeWriteProgress : 1}
                              isSelected={selectedNote?.stepIdx === idx && selectedNote?.prim.id === prim.id}
                              onSelect={(clickedPrim) => handleSelectBoardNote(idx, clickedPrim, contentHeight)}
                            />
                          );
                        })}

                        {/* Animated Live Writing Pencil Nib tracking the exact character/stroke being written! */}
                        {penPos && (
                          <g transform={`translate(${penPos.x}, ${penPos.y})`} className="pen-scribble">
                            <path
                              d="M 0 0 L 8 -22 L 24 -38 L 32 -30 L 16 -14 Z"
                              fill="#FFFDF7"
                              stroke="#161B2E"
                              strokeWidth="2.4"
                              strokeLinejoin="round"
                            />
                            <path d="M 0 0 L 4 -10 L 10 -4 Z" fill="#161B2E" />
                            <line x1="18" y1="-32" x2="26" y2="-24" stroke="#FACC15" strokeWidth="4" />
                          </g>
                        )}
                      </svg>

                      {/* Floating "ASK | Explain this | Simpler | Example" Pill right below selected dashed box */}
                      {selectedNote && selectedNote.stepIdx === idx && (
                        <div
                          data-testid="board-quick-ask-pill"
                          role="toolbar"
                          aria-label="Ask about selected whiteboard note"
                          onClick={(e) => e.stopPropagation()}
                          style={{
                            left: `${selectedNote.anchorXPercent}%`,
                            top: `${selectedNote.anchorYPercent}%`,
                          }}
                          className="absolute -translate-x-1/2 mt-1.5 z-20 inline-flex items-center gap-5 sm:gap-6 px-5 sm:px-6 py-2.5 rounded-full bg-white border-[1.5px] border-[#1A1F36] shadow-[0_6px_16px_-4px_rgba(22,27,46,0.22)] whitespace-nowrap"
                        >
                          <span className="text-[11px] sm:text-xs font-bold tracking-wider uppercase text-[#64748B] select-none">
                            ASK
                          </span>
                          <button
                            type="button"
                            disabled={isInterrupting}
                            onClick={() =>
                              void submitInterruptQuestion(
                                `Explain "${selectedNote.label}" in more detail visually on the board.`
                              )
                            }
                            className="text-sm font-bold text-[#1A1F36] hover:text-[#2563EB] transition-colors disabled:opacity-50"
                          >
                            Explain this
                          </button>
                          <button
                            type="button"
                            disabled={isInterrupting}
                            onClick={() =>
                              void submitInterruptQuestion(
                                `Explain "${selectedNote.label}" much simpler using an intuitive everyday analogy.`
                              )
                            }
                            className="text-sm font-bold text-[#1A1F36] hover:text-[#2563EB] transition-colors disabled:opacity-50"
                          >
                            Simpler
                          </button>
                          <button
                            type="button"
                            disabled={isInterrupting}
                            onClick={() =>
                              void submitInterruptQuestion(
                                `Show a concrete step-by-step worked example of "${selectedNote.label}" on the board.`
                              )
                            }
                            className="text-sm font-bold text-[#1A1F36] hover:text-[#2563EB] transition-colors disabled:opacity-50"
                          >
                            Example
                          </button>
                        </div>
                      )}
                    </div>

                    {/* HANDWRITTEN QUIZ WRITTEN DIRECTLY ON THE WHITEBOARD! */}
                    {showHandwrittenQuizOnBoard && checkpointQuiz && (
                      <div
                        data-testid="handwritten-board-quiz"
                        className="pl-2 sm:pl-6 max-w-xl space-y-2.5 font-pen text-[#111827]"
                      >
                        <p className="text-2xl sm:text-[32px] font-bold leading-snug">
                          Quick check:
                        </p>
                        <p className="text-2xl sm:text-[30px] leading-snug text-[#161B2E]">
                          {checkpointQuiz.question}
                        </p>
                        <div className="space-y-1.5 pt-1">
                          {checkpointQuiz.options.map((opt, oIdx) => {
                            const isSelected = checkpointQuiz.selectedIndex === oIdx;
                            const isCorrect = checkpointQuiz.correctIndex === oIdx;
                            const answered = checkpointQuiz.selectedIndex !== undefined;
                            return (
                              <button
                                key={oIdx}
                                type="button"
                                onClick={() => handleSelectQuizAnswer(checkpointQuiz.id, oIdx)}
                                className={`group relative flex items-start gap-2.5 text-left w-full rounded-xl px-3 py-1 transition-colors text-xl sm:text-[27px] leading-snug ${
                                  answered && isCorrect
                                    ? 'bg-[#FEF08A]/65 text-[#0F172A] font-bold'
                                    : isSelected
                                      ? 'bg-[#DBEAFE]/70 text-[#1E3A8A] font-bold'
                                      : 'hover:bg-[#FEF9C3]/45 text-[#1E293B]'
                                }`}
                              >
                                {/* Blue hand-drawn left bracket on selected option (just like Attachment 7!) */}
                                {isSelected && (
                                  <span
                                    aria-hidden="true"
                                    className="absolute -left-2 top-1 bottom-1 w-1.5 rounded-full bg-[#2563EB]"
                                  />
                                )}
                                <span className="font-bold shrink-0">{OPTION_LETTERS[oIdx]})</span>
                                <span>{opt}</span>
                                {answered && isCorrect && (
                                  <CheckCircle2 className="w-6 h-6 text-[#15803D] shrink-0 mt-1 ml-1" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </article>
                );
              }
            )}

            {/* Lecture Complete Note directly on the ivory paper */}
            {lectureCompleted && !activeQuizPopup && !waitingForSocratic && (
              <div className="pl-2 sm:pl-6 py-4 flex flex-wrap items-center gap-4 font-pen">
                <p className="text-2xl sm:text-3xl font-bold text-[#15803D]">
                  All steps covered! Ask any follow-up below or replay from the top.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveStepIndex(0);
                    setElapsedSeconds(0);
                    setTriggeredQuizIds({});
                    setRevealedDontKnowIds({});
                    setSocraticClearedSteps({});
                    setActiveQuizPopup(null);
                    setLectureCompleted(false);
                  }}
                  className="font-sans inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#1B1D36] text-white text-xs font-bold hover:bg-[#25284A]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Replay Lesson
                </button>
              </div>
            )}

            <div ref={scrollAnchorRef} className="h-4" />
          </div>
        </div>
      ) : (
        <div className="flex-1 w-full h-full pt-20 pb-8 px-4 sm:px-8 overflow-y-auto notebook-paper">
          <div className="max-w-[1440px] mx-auto">
            <UserScratchpad
              title={`${lesson.title} — Student Notes`}
              annotations={scratchpadAnnotations}
              onChangeAnnotations={onUpdateScratchpad}
            />
          </div>
        </div>
      )}

      {/* BOTTOM-LEFT FLOATING PIXAR TUTOR AVATAR (Switches to Pointing Avatar during Quiz!) */}
      {boardSurfaceMode === 'ai' && (
        <div className="fixed bottom-5 left-5 z-30 flex items-center gap-2.5">
          <div className="relative">
            <button
              type="button"
              data-testid="whiteboard-tutor-avatar"
              onClick={() => inputRef.current?.focus()}
              aria-label="Ask AI Whiteboard Tutor a question"
              className={`w-16 h-16 sm:w-20 sm:h-20 rounded-full overflow-hidden bg-[#FFFDF7] shadow-xl transition-all duration-300 ${
                activeQuizPopup || waitingForSocratic
                  ? 'ring-4 ring-[#FACC15] scale-110'
                  : isSpeaking || (isLivePlaying && activeWriteProgress < 0.99)
                    ? 'ring-4 ring-[#22C55E]'
                    : 'ring-2 ring-[#E7E1CF]'
              }`}
            >
              <img
                src={activeQuizPopup || waitingForSocratic ? QUIZ_POINTER_AVATAR : WHITEBOARD_TUTOR_AVATAR}
                alt={activeQuizPopup || waitingForSocratic ? 'Pixar Tutor pointing to you for your quiz answer' : 'Pixar Whiteboard Tutor'}
                className="w-full h-full object-cover object-top"
              />
            </button>
            {(activeQuizPopup || waitingForSocratic) && (
              <div
                data-testid="quiz-user-pointer"
                className="absolute -top-2 -right-4 px-2.5 py-0.5 rounded-full bg-[#FACC15] text-[#1A1F36] text-[11px] font-extrabold shadow-md flex items-center gap-1 pointer-nudge whitespace-nowrap border border-[#1A1F36]/20"
              >
                <span>Your turn</span>
                <ArrowRight className="w-3 h-3" />
              </div>
            )}
          </div>
        </div>
      )}

      {/* BOTTOM-CENTER FLOATING WHITE INTERACTIVE QUIZ / TUTOR CAPTION CARD (matches ahaboard.ai!) */}
      {boardSurfaceMode === 'ai' && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-30 w-[min(92vw,630px)]">
          {activeQuizPopup ? (
            <div
              role="dialog"
              aria-modal="false"
              data-testid="live-quiz-popup"
              className="rounded-[26px] bg-white border border-[#E8E2D2] shadow-[0_20px_54px_-12px_rgba(22,27,46,0.22)] p-5 sm:p-6 space-y-3.5 text-[#1A1F36]"
            >
              <h2 className="text-center text-base sm:text-lg font-bold leading-snug text-[#1A1F36] px-2">
                {activeQuizPopup.question}
              </h2>

              {/* Warm Cream Selectable Radio Option Cards (matching Attachment 7!) */}
              <fieldset className="space-y-2">
                <legend className="sr-only">Choose the best answer</legend>
                {activeQuizPopup.options.map((opt, idx) => {
                  const answered =
                    activeQuizPopup.selectedIndex !== undefined || Boolean(revealedDontKnowIds[activeQuizPopup.id]);
                  const isSelected = activeQuizPopup.selectedIndex === idx;
                  const isCorrect = activeQuizPopup.correctIndex === idx;
                  return (
                    <label
                      key={idx}
                      className={`flex items-center gap-3 w-full px-4 py-3 rounded-2xl cursor-pointer transition-all text-sm border ${
                        answered && isCorrect
                          ? 'bg-[#DCFCE7] border-[#4ADE80] font-semibold text-[#14532D]'
                          : answered && isSelected && !isCorrect
                            ? 'bg-[#FFE4E6] border-[#FB7185] text-[#881337]'
                            : isSelected
                              ? 'bg-[#EAE2C6] border-[#1B1D36]/40 font-semibold text-[#1A1F36]'
                              : 'bg-[#F4EFE0] hover:bg-[#ECE5CE] border-transparent text-[#1A1F36] font-medium'
                      }`}
                    >
                      <input
                        type="radio"
                        name={`live_mcq_${activeQuizPopup.id}`}
                        value={idx}
                        checked={isSelected}
                        onChange={() => handleSelectQuizAnswer(activeQuizPopup.id, idx)}
                        className="sr-only"
                      />
                      <span
                        className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 shadow-2xs ${
                          answered && isCorrect
                            ? 'bg-[#16A34A] text-white'
                            : answered && isSelected && !isCorrect
                              ? 'bg-[#E11D48] text-white'
                              : 'bg-white text-[#1A1F36]'
                        }`}
                      >
                        {OPTION_LETTERS[idx] || idx + 1}
                      </span>
                      <span className="flex-1 leading-snug">{opt}</span>
                      {answered && isCorrect && <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />}
                      {answered && isSelected && !isCorrect && <XCircle className="w-4 h-4 text-[#E11D48] shrink-0" />}
                    </label>
                  );
                })}
              </fieldset>

              {/* Explanation / "I don't know" / Continue CTA */}
              {activeQuizPopup.selectedIndex !== undefined || revealedDontKnowIds[activeQuizPopup.id] ? (
                <div className="space-y-3 pt-1">
                  <div className="rounded-2xl px-4 py-2.5 bg-[#FAF7EB] border border-[#EAE4D2] text-xs text-[#334155] leading-relaxed space-y-1">
                    <p>
                      <strong className="text-[#15803D]">Explanation:</strong> {activeQuizPopup.explanation}
                    </p>
                    <p className="text-[#64748B]">
                      <strong>Watch out:</strong> {activeQuizPopup.trapNote}
                    </p>
                  </div>
                  <div className="flex justify-center">
                    <button
                      type="button"
                      data-testid="quiz-resume-button"
                      onClick={handleResumeFromQuizPopup}
                      className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#1B1D36] hover:bg-[#25284A] text-white text-xs font-bold shadow-sm transition-colors"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Continue Lesson
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-center gap-4 pt-0.5">
                  <button
                    type="button"
                    onClick={() =>
                      setRevealedDontKnowIds((prev) => ({ ...prev, [activeQuizPopup.id]: true }))
                    }
                    className="text-xs font-semibold text-[#64748B] hover:text-[#1A1F36] transition-colors"
                  >
                    I don&apos;t know
                  </button>
                  <button
                    type="button"
                    data-testid="quiz-resume-button"
                    onClick={handleResumeFromQuizPopup}
                    className="text-xs font-semibold text-[#94A3B8] hover:text-[#1A1F36] transition-colors"
                  >
                    Skip
                  </button>
                </div>
              )}

              {/* Inline Message Composer right inside Quiz Card (matches Attachment 7!) */}
              <form
                onSubmit={handleInterruptSubmit}
                className="flex items-center gap-2 rounded-full border border-[#E8E2D2] bg-[#FFFDF9] p-1.5 pr-2"
              >
                <button
                  type="button"
                  onClick={toggleVoiceMic}
                  aria-label={isListening ? 'Stop voice input' : 'Speak question'}
                  className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-all shadow-xs ${
                    isListening ? 'bg-[#E11D48] text-white animate-pulse' : 'bg-[#D90429] hover:bg-[#EF233C] text-white'
                  }`}
                >
                  {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
                <input
                  ref={inputRef}
                  type="text"
                  value={interruptInput}
                  onChange={(e) => setInterruptInput(e.target.value)}
                  placeholder="Type a message"
                  className="flex-1 bg-transparent px-2 text-sm text-[#1A1F36] placeholder:text-[#94A3B8] focus:outline-none"
                />
                {interruptInput.trim() && (
                  <button
                    type="submit"
                    disabled={isInterrupting}
                    aria-label="Send message"
                    className="w-8 h-8 rounded-full bg-[#1B1D36] text-white flex items-center justify-center shrink-0"
                  >
                    {isInterrupting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  </button>
                )}
              </form>
            </div>
          ) : (
            /* Live Spoken Caption + Message Composer Pill (matches Attachments 5 & 6!) */
            <div className="rounded-[26px] bg-white/96 backdrop-blur-md border border-[#E8E2D2] shadow-[0_18px_46px_-14px_rgba(22,27,46,0.16)] px-5 py-4 space-y-3 text-center">
              {waitingForSocratic && currentStep?.socraticPrompt ? (
                <div data-testid="socratic-wait-card" className="space-y-2">
                  <p className="text-sm sm:text-base font-bold text-[#1A1F36] leading-snug">
                    {currentStep.socraticPrompt}
                  </p>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSocraticClearedSteps((prev) => ({ ...prev, [currentStep.id]: true }));
                        setWaitingForSocratic(false);
                      }}
                      className="px-4 py-1.5 rounded-full bg-[#1B1D36] text-white text-xs font-bold"
                    >
                      Continue Lesson →
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-sm sm:text-[15px] leading-relaxed text-[#475569] line-clamp-2">
                  <strong className="font-bold text-[#1A1F36]">{captionParts.lead}</strong>
                  {captionParts.rest ? ` ${captionParts.rest}` : ''}
                </p>
              )}

              <form
                onSubmit={handleInterruptSubmit}
                className="max-w-md mx-auto flex items-center gap-2 rounded-full border border-[#E8E2D2] bg-white p-1.5 pr-2 shadow-2xs"
              >
                <button
                  type="button"
                  onClick={toggleVoiceMic}
                  aria-label={isListening ? 'Stop voice input' : 'Speak question'}
                  className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-all shadow-xs ${
                    isListening ? 'bg-[#E11D48] text-white animate-pulse' : 'bg-[#D90429] hover:bg-[#EF233C] text-white'
                  }`}
                >
                  {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
                <input
                  ref={inputRef}
                  type="text"
                  value={interruptInput}
                  onChange={(e) => setInterruptInput(e.target.value)}
                  placeholder={isInterrupting ? 'Owl Tutor is writing your answer…' : 'Type a message'}
                  className="flex-1 bg-transparent px-2 text-sm text-[#1A1F36] placeholder:text-[#94A3B8] focus:outline-none"
                />
                {interruptInput.trim() && (
                  <button
                    type="submit"
                    disabled={isInterrupting}
                    aria-label="Ask Owl Tutor"
                    className="w-8 h-8 rounded-full bg-[#1B1D36] text-white flex items-center justify-center shrink-0"
                  >
                    {isInterrupting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  </button>
                )}
              </form>
            </div>
          )}
        </div>
      )}

      {/* BOTTOM-RIGHT FLOATING PAPER CONTROLS: Prev/Next Step + Raise Hand (Ask) */}
      {boardSurfaceMode === 'ai' && (
        <div className="fixed bottom-5 right-5 z-30 flex items-center gap-2">
          <div className="inline-flex items-center gap-1 h-11 px-1.5 rounded-full bg-white/95 border border-[#E7E1CF] shadow-sm text-[#1A1F36]">
            <button
              type="button"
              onClick={() => {
                setWaitingForSocratic(false);
                setActiveQuizPopup(null);
                setLectureCompleted(false);
                setActiveStepIndex((i) => Math.max(0, i - 1));
              }}
              disabled={activeStepIndex === 0}
              aria-label="Previous step"
              className="w-8 h-8 rounded-full hover:bg-[#F5F0DF] disabled:opacity-30 flex items-center justify-center transition-colors"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid="toggle-live-play"
              onClick={() => {
                setIsLivePlaying((prev) => {
                  const next = !prev;
                  if (!next) stopAllAudio();
                  return next;
                });
              }}
              aria-label={isLivePlaying ? 'Pause live lecture' : 'Resume live lecture'}
              title={isLivePlaying ? 'Pause live lecture' : 'Resume live lecture'}
              className="w-8 h-8 rounded-full bg-[#1B1D36] text-white hover:bg-[#2A2E52] flex items-center justify-center transition-colors"
            >
              {isLivePlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setWaitingForSocratic(false);
                setActiveQuizPopup(null);
                setLectureCompleted(false);
                setActiveStepIndex((i) => Math.min(lesson.steps.length - 1, i + 1));
              }}
              disabled={activeStepIndex >= lesson.steps.length - 1}
              aria-label="Next step"
              className="w-8 h-8 rounded-full hover:bg-[#F5F0DF] disabled:opacity-30 flex items-center justify-center transition-colors"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              stopAllAudio();
              inputRef.current?.focus();
            }}
            aria-label="Raise hand to ask a question"
            title="Raise hand & ask"
            className="w-11 h-11 rounded-full bg-white/95 border border-[#E7E1CF] shadow-sm hover:bg-[#FEF9C3] flex items-center justify-center text-[#1A1F36] transition-colors"
          >
            <Hand className="w-4 h-4" />
          </button>
        </div>
      )}
    </section>
  );
}
