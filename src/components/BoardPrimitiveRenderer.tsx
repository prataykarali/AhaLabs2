import React from 'react';
import type { BoardObjectKind, BoardPrimitive } from '../shared/types';
import { sliceLinesByProgress, wrapBoardText } from '../utils/whiteboardMath';

interface BoardPrimitiveRendererProps {
  prim: BoardPrimitive & { isCurrentStep?: boolean };
  writeProgress?: number;
  isSelected?: boolean;
  onSelect?: (prim: BoardPrimitive) => void;
}

function renderObjectGlyph(kind: BoardObjectKind, cx: number, cy: number, stroke: string) {
  switch (kind) {
    case 'cpu':
      return (
        <g stroke={stroke} strokeWidth={2.2} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <rect x={cx - 17} y={cy - 17} width={34} height={34} rx={6} fill="#FFFDF7" />
          <rect x={cx - 8} y={cy - 8} width={16} height={16} rx={3} fill={stroke} opacity={0.14} />
          <line x1={cx - 25} y1={cy - 7} x2={cx - 17} y2={cy - 7} />
          <line x1={cx - 25} y1={cy + 7} x2={cx - 17} y2={cy + 7} />
          <line x1={cx + 17} y1={cy - 7} x2={cx + 25} y2={cy - 7} />
          <line x1={cx + 17} y1={cy + 7} x2={cx + 25} y2={cy + 7} />
          <line x1={cx - 7} y1={cy - 25} x2={cx - 7} y2={cy - 17} />
          <line x1={cx + 7} y1={cy - 25} x2={cx + 7} y2={cy - 17} />
          <line x1={cx - 7} y1={cy + 17} x2={cx - 7} y2={cy + 25} />
          <line x1={cx + 7} y1={cy + 17} x2={cx + 7} y2={cy + 25} />
        </g>
      );
    case 'cloud':
      return (
        <path
          d={`M ${cx - 20} ${cy + 11} H ${cx + 20} A 10 10 0 0 0 ${cx + 18} ${cy - 8} A 15 15 0 0 0 ${cx - 9} ${cy - 12} A 11 11 0 0 0 ${cx - 20} ${cy + 11} Z`}
          fill="#EFF6FF"
          stroke={stroke}
          strokeWidth={2.3}
        />
      );
    case 'database':
      return (
        <g stroke={stroke} strokeWidth={2.2} fill="#F5F3FF">
          <path d={`M ${cx - 18} ${cy - 12} V ${cy + 12} A 18 7 0 0 0 ${cx + 18} ${cy + 12} V ${cy - 12}`} />
          <ellipse cx={cx} cy={cy - 12} rx={18} ry={7} fill="#FFFFFF" />
          <path d={`M ${cx - 18} ${cy} A 18 7 0 0 0 ${cx + 18} ${cy}`} fill="none" />
        </g>
      );
    case 'neural_net':
      return (
        <g stroke={stroke} strokeWidth={1.8}>
          <line x1={cx - 19} y1={cy - 11} x2={cx} y2={cy - 14} opacity={0.5} />
          <line x1={cx - 19} y1={cy - 11} x2={cx} y2={cy} opacity={0.5} />
          <line x1={cx - 19} y1={cy + 11} x2={cx} y2={cy} opacity={0.5} />
          <line x1={cx - 19} y1={cy + 11} x2={cx} y2={cy + 14} opacity={0.5} />
          <line x1={cx} y1={cy - 14} x2={cx + 19} y2={cy} opacity={0.5} />
          <line x1={cx} y1={cy} x2={cx + 19} y2={cy} opacity={0.5} />
          <line x1={cx} y1={cy + 14} x2={cx + 19} y2={cy} opacity={0.5} />
          <circle cx={cx - 19} cy={cy - 11} r={4.2} fill="#FFFFFF" />
          <circle cx={cx - 19} cy={cy + 11} r={4.2} fill="#FFFFFF" />
          <circle cx={cx} cy={cy - 14} r={4.2} fill={stroke} />
          <circle cx={cx} cy={cy} r={4.2} fill={stroke} />
          <circle cx={cx} cy={cy + 14} r={4.2} fill={stroke} />
          <circle cx={cx + 19} cy={cy} r={4.6} fill="#F59E0B" />
        </g>
      );
    case 'molecule':
      return (
        <g stroke={stroke} strokeWidth={2.2}>
          <line x1={cx} y1={cy} x2={cx - 17} y2={cy - 13} />
          <line x1={cx} y1={cy} x2={cx + 17} y2={cy - 11} />
          <line x1={cx} y1={cy} x2={cx} y2={cy + 19} />
          <circle cx={cx} cy={cy} r={8} fill={stroke} />
          <circle cx={cx - 17} cy={cy - 13} r={5} fill="#FFFFFF" />
          <circle cx={cx + 17} cy={cy - 11} r={5} fill="#FFFFFF" />
          <circle cx={cx} cy={cy + 19} r={5} fill="#F59E0B" />
        </g>
      );
    case 'rocket':
      return (
        <g stroke={stroke} strokeWidth={2.2} fill="#FFFFFF">
          <path d={`M ${cx} ${cy - 22} C ${cx + 12} ${cy - 9} ${cx + 12} ${cy + 7} ${cx + 8} ${cy + 14} H ${cx - 8} C ${cx - 12} ${cy + 7} ${cx - 12} ${cy - 9} ${cx} ${cy - 22} Z`} />
          <circle cx={cx} cy={cy - 5} r={4.2} fill={stroke} />
          <path d={`M ${cx - 9} ${cy + 8} L ${cx - 15} ${cy + 18} L ${cx - 7} ${cy + 14}`} fill="#F59E0B" />
          <path d={`M ${cx + 9} ${cy + 8} L ${cx + 15} ${cy + 18} L ${cx + 7} ${cy + 14}`} fill="#F59E0B" />
        </g>
      );
    case 'browser':
      return (
        <g stroke={stroke} strokeWidth={2.2} fill="#FFFFFF">
          <rect x={cx - 22} y={cy - 15} width={44} height={30} rx={5} />
          <line x1={cx - 22} y1={cy - 7} x2={cx + 22} y2={cy - 7} />
          <circle cx={cx - 14} cy={cy - 11} r={1.8} fill={stroke} />
          <circle cx={cx - 8} cy={cy - 11} r={1.8} fill={stroke} />
          <rect x={cx - 14} y={cy} width={28} height={9} rx={2} fill="#FEF9C3" />
        </g>
      );
    case 'server':
      return (
        <g stroke={stroke} strokeWidth={2.2} fill="#FFFFFF">
          <rect x={cx - 19} y={cy - 18} width={38} height={14} rx={4} />
          <rect x={cx - 19} y={cy + 2} width={38} height={14} rx={4} />
          <circle cx={cx - 10} cy={cy - 11} r={2} fill="#059669" />
          <circle cx={cx - 10} cy={cy + 9} r={2} fill="#059669" />
          <line x1={cx - 2} y1={cy - 11} x2={cx + 11} y2={cy - 11} />
          <line x1={cx - 2} y1={cy + 9} x2={cx + 11} y2={cy + 9} />
        </g>
      );
    case 'cell':
      return (
        <g stroke={stroke} strokeWidth={2.2} fill="#ECFDF5">
          <ellipse cx={cx} cy={cy} rx={22} ry={15} />
          <circle cx={cx - 3} cy={cy} r={7} fill={stroke} opacity={0.24} />
          <circle cx={cx + 11} cy={cy - 4} r={3} fill="#F59E0B" />
        </g>
      );
    case 'circuit':
      return (
        <g stroke={stroke} strokeWidth={2.2} fill="none">
          <path d={`M ${cx - 22} ${cy} H ${cx - 9} L ${cx - 3} ${cy - 11} L ${cx + 3} ${cy + 11} L ${cx + 9} ${cy} H ${cx + 22}`} />
          <circle cx={cx - 22} cy={cy} r={2.8} fill={stroke} />
          <circle cx={cx + 22} cy={cy} r={2.8} fill={stroke} />
        </g>
      );
    case 'force_block':
      return (
        <g stroke={stroke} strokeWidth={2.2} fill="#FEF3C7">
          <rect x={cx - 17} y={cy - 13} width={34} height={26} rx={5} />
          <line x1={cx - 28} y1={cy + 16} x2={cx + 28} y2={cy + 16} strokeWidth={2.6} />
        </g>
      );
    case 'user':
    default:
      return (
        <g stroke={stroke} strokeWidth={2.2} fill="#FFFFFF">
          <circle cx={cx} cy={cy - 8} r={8.5} />
          <path d={`M ${cx - 16} ${cy + 18} C ${cx - 16} ${cy + 4} ${cx + 16} ${cy + 4} ${cx + 16} ${cy + 18}`} />
        </g>
      );
  }
}

function isSafeImageSrc(url?: string): boolean {
  if (!url) return false;
  if (url.startsWith('/src/assets/') || url.startsWith('/api/media/image-proxy?')) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getPrimitiveBounds(prim: BoardPrimitive): { x: number; y: number; w: number; h: number } {
  if (prim.type === 'highlight') {
    const w = prim.w ?? 1320;
    const fs = prim.fontSize ? Math.max(22, Math.min(30, prim.fontSize)) : 26;
    const charsPerLine = Math.max(24, Math.floor((w - 24) / (fs * 0.5)));
    const lines = wrapBoardText(prim.label || '', charsPerLine, 2);
    const boxH = lines.length > 1 ? 66 : 44;
    const maxLen = Math.max(...lines.map((l) => l.length), 10);
    const pillW = Math.min(w, Math.max(210, maxLen * (fs * 0.52) + 32));
    return { x: prim.x - 8, y: prim.y - 6, w: pillW + 16, h: boxH + 16 };
  }
  if (prim.type === 'circle') {
    const r = prim.r ?? 36;
    return { x: prim.x - r - 10, y: prim.y - r - 32, w: r * 2 + 20, h: r * 2 + 44 };
  }
  if (prim.type === 'text') {
    const w = prim.w ?? 520;
    const fs = prim.fontSize ? Math.max(22, Math.min(36, Math.round(prim.fontSize * 1.15))) : 26;
    const lines = wrapBoardText(prim.label || '', Math.max(18, Math.floor(w / (fs * 0.48))), 8);
    const maxLen = Math.max(...lines.map((l) => l.length), 8);
    const tightW = Math.min(w, Math.max(180, maxLen * (fs * 0.52) + 20));
    const h = Math.max(46, lines.length * Math.round(fs * 1.34) + 12);
    return { x: prim.x - 10, y: prim.y - fs - 4, w: tightW + 20, h: h + 8 };
  }
  if (prim.type === 'callout') {
    const w = prim.w ?? 450;
    const hasSublabel = Boolean(prim.sublabel && prim.sublabel.trim().length > 0);
    const rawLabel = (prim.label || '').trim();
    let heading = rawLabel;
    let bodyText = (prim.sublabel || '').trim();
    if (!hasSublabel && rawLabel.includes(':') && rawLabel.indexOf(':') <= 32) {
      const idx = rawLabel.indexOf(':');
      heading = rawLabel.slice(0, idx + 1).trim();
      bodyText = rawLabel.slice(idx + 1).trim();
    }
    const titleLines = wrapBoardText(heading, Math.max(18, Math.floor((w - 16) / 12.2)), bodyText ? 2 : 5);
    const bodyLines = bodyText
      ? bodyText
          .split('\n')
          .flatMap((seg) => wrapBoardText(seg, Math.max(20, Math.floor((w - 16) / 10.8)), 4))
          .slice(0, 7)
      : [];
    const renderedH = 34 + titleLines.length * 30 + bodyLines.length * 29 + 10;
    return { x: prim.x - 10, y: prim.y - 6, w: w + 20, h: Math.max(76, renderedH) + 12 };
  }
  if (prim.type === 'codebox') {
    const w = prim.w ?? 430;
    const maxChars = Math.max(26, Math.floor((w - 36) / 8.8));
    const wrappedLines = (prim.label || '')
      .split('\n')
      .flatMap((line) => wrapBoardText(line, maxChars, 3))
      .slice(0, 7);
    const h = Math.max(150, prim.h ?? 185, 58 + wrappedLines.length * 24);
    return { x: prim.x - 8, y: prim.y - 8, w: w + 16, h: h + 16 };
  }
  if (prim.type === 'object') {
    return { x: prim.x - 8, y: prim.y - 8, w: (prim.w ?? 250) + 16, h: Math.max(138, prim.h ?? 148) + 16 };
  }
  if (prim.type === 'rect') {
    return { x: prim.x - 8, y: prim.y - 8, w: (prim.w ?? 260) + 16, h: Math.max(106, prim.h ?? 116) + 16 };
  }
  if (prim.type === 'image') {
    return { x: prim.x - 8, y: prim.y - 8, w: (prim.w ?? 430) + 16, h: (prim.h ?? 270) + 16 };
  }
  if (prim.type === 'grid') {
    return { x: prim.x - 8, y: prim.y - 8, w: (prim.w ?? 430) + 16, h: (prim.h ?? 215) + 16 };
  }
  if (prim.type === 'barChart') {
    return { x: prim.x - 8, y: prim.y - 8, w: (prim.w ?? 430) + 16, h: (prim.h ?? 280) + 16 };
  }
  return {
    x: prim.x - 8,
    y: prim.y - 8,
    w: (prim.w ?? 300) + 16,
    h: (prim.h ?? 110) + 16,
  };
}

export function getLivePenPosition(prim: BoardPrimitive, writeProgress: number): { x: number; y: number } {
  const p = Math.max(0.02, Math.min(1, writeProgress));
  if (prim.type === 'arrow' || prim.type === 'line') {
    const x2 = prim.x2 ?? prim.x + 160;
    const y2 = prim.y2 ?? prim.y;
    return {
      x: Math.round(prim.x + (x2 - prim.x) * p),
      y: Math.round(prim.y + (y2 - prim.y) * p),
    };
  }
  if (prim.type === 'curve') {
    const x2 = prim.x2 ?? prim.x + 340;
    const y2 = prim.y2 ?? prim.y;
    const cx = prim.cx ?? (prim.x + x2) / 2;
    const cy = prim.cy ?? Math.min(prim.y, y2) - 140;
    const inv = 1 - p;
    return {
      x: Math.round(inv * inv * prim.x + 2 * inv * p * cx + p * p * x2),
      y: Math.round(inv * inv * prim.y + 2 * inv * p * cy + p * p * y2),
    };
  }
  if (prim.type === 'circle') {
    const r = prim.r ?? 36;
    const angle = -Math.PI / 2 + p * Math.PI * 2;
    return { x: Math.round(prim.x + Math.cos(angle) * r), y: Math.round(prim.y + Math.sin(angle) * r) };
  }
  if (prim.type === 'text') {
    const wrapWidth = prim.w ?? 520;
    const fs = prim.fontSize ? Math.max(22, Math.min(36, Math.round(prim.fontSize * 1.15))) : 26;
    const lines = wrapBoardText(prim.label || '', Math.max(18, Math.floor(wrapWidth / (fs * 0.48))), 8);
    const { activeLineIdx, activeCharCol } = sliceLinesByProgress(lines, p);
    return {
      x: Math.min(1360, Math.round(prim.x + activeCharCol * (fs * 0.5) + 8)),
      y: Math.round(prim.y + activeLineIdx * Math.round(fs * 1.34) - 2),
    };
  }
  if (prim.type === 'highlight') {
    const w = prim.w ?? 1320;
    const fs = prim.fontSize ? Math.max(22, Math.min(30, prim.fontSize)) : 26;
    const lines = wrapBoardText(prim.label || '', Math.max(24, Math.floor((w - 24) / (fs * 0.5))), 2);
    const { activeLineIdx, activeCharCol } = sliceLinesByProgress(lines, p);
    return {
      x: Math.min(1360, Math.round(prim.x + 14 + activeCharCol * (fs * 0.52) + 6)),
      y: Math.round(prim.y + (lines.length === 1 ? 31 : 28 + activeLineIdx * 30)),
    };
  }
  if (prim.type === 'callout') {
    const w = prim.w ?? 450;
    const hasSublabel = Boolean(prim.sublabel && prim.sublabel.trim().length > 0);
    const rawLabel = (prim.label || '').trim();
    let heading = rawLabel;
    let bodyText = (prim.sublabel || '').trim();
    if (!hasSublabel && rawLabel.includes(':') && rawLabel.indexOf(':') <= 32) {
      const idx = rawLabel.indexOf(':');
      heading = rawLabel.slice(0, idx + 1).trim();
      bodyText = rawLabel.slice(idx + 1).trim();
    }
    const titleLines = wrapBoardText(heading, Math.max(18, Math.floor((w - 16) / 12.2)), bodyText ? 2 : 5);
    const bodyLines = bodyText
      ? bodyText
          .split('\n')
          .flatMap((seg) => wrapBoardText(seg, Math.max(20, Math.floor((w - 16) / 10.8)), 4))
          .slice(0, 9)
      : [];
    const allLines = [...titleLines, ...bodyLines];
    const { activeLineIdx, activeCharCol } = sliceLinesByProgress(allLines, p);
    const isTitle = activeLineIdx < titleLines.length;
    const y = isTitle
      ? prim.y + 28 + activeLineIdx * 30
      : prim.y + 34 + titleLines.length * 30 + (activeLineIdx - titleLines.length) * 29;
    return {
      x: Math.min(1360, Math.round(prim.x + 12 + activeCharCol * (isTitle ? 12.2 : 10.6))),
      y: Math.round(y),
    };
  }
  if (prim.type === 'codebox') {
    const w = prim.w ?? 430;
    const maxChars = Math.max(26, Math.floor((w - 36) / 8.8));
    const wrappedLines = (prim.label || '')
      .split('\n')
      .flatMap((line) => wrapBoardText(line, maxChars, 3))
      .slice(0, 8);
    const { activeLineIdx, activeCharCol } = sliceLinesByProgress(wrappedLines, p);
    return {
      x: Math.min(1360, Math.round(prim.x + 20 + activeCharCol * 8.8)),
      y: Math.round(prim.y + (prim.sublabel ? 56 : 38) + activeLineIdx * 24),
    };
  }
  const b = getPrimitiveBounds(prim);
  return {
    x: Math.min(1360, Math.round(b.x + 24 + (b.w - 48) * p)),
    y: Math.round(b.y + Math.min(44, b.h * 0.45)),
  };
}

export function BoardPrimitiveRenderer({
  prim,
  writeProgress = 1,
  isSelected = false,
  onSelect,
}: BoardPrimitiveRendererProps) {
  const stroke = prim.color || '#181C32';
  const sw = prim.strokeWidth || 2.5;
  const wp = Math.max(0.02, Math.min(1, writeProgress));
  const opacity = (prim.isCurrentStep === false ? 0.94 : 1) * (wp < 0.15 ? 0.35 + wp * 4.3 : 1);
  const clickable = Boolean(
    onSelect && prim.type !== 'arrow' && prim.type !== 'line' && prim.type !== 'axes' && prim.type !== 'curve'
  );

  const handleClick = clickable
    ? (e: React.MouseEvent<SVGGElement>) => {
        e.stopPropagation();
        onSelect?.(prim);
      }
    : undefined;

  const selRect = isSelected ? getPrimitiveBounds(prim) : null;
  const wrapInteractive = (content: React.ReactNode) => (
    <g
      onClick={handleClick}
      className={clickable ? 'cursor-pointer' : undefined}
      role={clickable ? 'button' : undefined}
      aria-label={clickable ? `Select board note: ${prim.label || prim.type}` : undefined}
    >
      {content}
      {selRect && (
        <rect
          x={selRect.x}
          y={selRect.y}
          width={selRect.w}
          height={selRect.h}
          rx={18}
          fill="rgba(59, 130, 246, 0.035)"
          stroke="#94A3B8"
          strokeWidth={2.2}
          strokeDasharray="7 6"
          pointerEvents="none"
        />
      )}
    </g>
  );

  switch (prim.type) {
    case 'highlight': {
      // Organic hand-brushed yellow marker highlight behind bold handwritten heading
      const labelText = (prim.label || '').trim();
      if (!labelText) return null;
      const w = prim.w ?? 1320;
      const fs = prim.fontSize ? Math.max(22, Math.min(30, prim.fontSize)) : 26;
      const charsPerLine = Math.max(24, Math.floor((w - 24) / (fs * 0.5)));
      const lines = wrapBoardText(labelText, charsPerLine, 2);
      const { visibleLines } = sliceLinesByProgress(lines, wp);
      const boxH = lines.length > 1 ? 66 : 44;
      const maxLen = Math.max(...lines.map((l) => l.length), 10);
      const pillW = Math.min(w, Math.max(210, maxLen * (fs * 0.52) + 32));
      const drawnPillW = Math.max(24, pillW * Math.min(1, wp * 1.25));
      return wrapInteractive(
        <g opacity={opacity}>
          <rect
            x={prim.x}
            y={prim.y + 2}
            width={drawnPillW}
            height={boxH}
            rx={11}
            fill={prim.color || '#FEF08A'}
            opacity={0.78}
            transform={`rotate(-0.35 ${prim.x + pillW / 2} ${prim.y + boxH / 2})`}
          />
          {visibleLines.map((line, idx) => (
            <text
              key={idx}
              x={prim.x + 14}
              y={prim.y + (lines.length === 1 ? 31 : 28 + idx * 30)}
              fill="#111827"
              fontSize={fs}
              fontWeight={700}
              className="font-pen"
            >
              {line}
            </text>
          ))}
        </g>
      );
    }

    case 'axes': {
      const w = prim.w ?? 520;
      const h = prim.h ?? 310;
      return (
        <g opacity={opacity} color={stroke}>
          {[0.25, 0.5, 0.75].map((ratio) => (
            <React.Fragment key={ratio}>
              <line
                x1={prim.x}
                y1={prim.y + h * ratio}
                x2={prim.x + w}
                y2={prim.y + h * ratio}
                stroke="#E5E0D0"
                strokeWidth={1.2}
                strokeDasharray="5 5"
              />
              <line
                x1={prim.x + w * ratio}
                y1={prim.y}
                x2={prim.x + w * ratio}
                y2={prim.y + h}
                stroke="#E5E0D0"
                strokeWidth={1.2}
                strokeDasharray="5 5"
              />
            </React.Fragment>
          ))}
          <line
            x1={prim.x}
            y1={prim.y + h}
            x2={prim.x + w}
            y2={prim.y + h}
            stroke={stroke}
            strokeWidth={2.6}
            markerEnd="url(#ah-arrow)"
          />
          <line
            x1={prim.x}
            y1={prim.y + h}
            x2={prim.x}
            y2={prim.y}
            stroke={stroke}
            strokeWidth={2.6}
            markerEnd="url(#ah-arrow)"
          />
          {prim.label && (
            <text
              x={prim.x + w - 4}
              y={prim.y + h + 30}
              textAnchor="end"
              fill={stroke}
              fontSize={22}
              fontWeight={700}
              className="font-pen"
            >
              {prim.label}
            </text>
          )}
          {prim.sublabel && (
            <text
              x={prim.x + 14}
              y={prim.y + 24}
              fill={stroke}
              fontSize={22}
              fontWeight={700}
              className="font-pen"
            >
              {prim.sublabel}
            </text>
          )}
        </g>
      );
    }

    case 'curve': {
      const x2 = prim.x2 ?? prim.x + 340;
      const y2 = prim.y2 ?? prim.y;
      const cx = prim.cx ?? (prim.x + x2) / 2;
      const cy = prim.cy ?? Math.min(prim.y, y2) - 140;
      const midX = Math.round(0.25 * prim.x + 0.5 * cx + 0.25 * x2);
      const midY = Math.round(0.25 * prim.y + 0.5 * cy + 0.25 * y2) - 14;
      return (
        <g opacity={opacity}>
          <path
            d={`M ${prim.x} ${prim.y} Q ${cx} ${cy} ${x2} ${y2}`}
            fill="none"
            stroke={stroke}
            strokeWidth={sw + 0.9}
            strokeLinecap="round"
            strokeDasharray={prim.dashed ? '8 6' : undefined}
          />
          <circle cx={prim.x} cy={prim.y} r={4.5} fill={stroke} />
          <circle cx={x2} cy={y2} r={4.5} fill={stroke} />
          {prim.label && (
            <text
              x={midX}
              y={midY}
              textAnchor="middle"
              fill={stroke}
              fontSize={24}
              fontWeight={700}
              className="font-pen"
            >
              {prim.label}
            </text>
          )}
        </g>
      );
    }

    case 'barChart': {
      const w = prim.w ?? 430;
      const h = prim.h ?? 280;
      const bars = (prim.bars ?? []).slice(0, 6);
      const maxVal = Math.max(1, ...bars.map((b) => Math.abs(b.value)));
      const chartTop = prim.y + 46;
      const chartBottom = prim.y + h - 42;
      const chartHeight = Math.max(70, chartBottom - chartTop);
      const slotW = bars.length > 0 ? (w - 44) / bars.length : w - 44;
      const barW = Math.min(60, Math.max(26, slotW * 0.6));

      return wrapInteractive(
        <g opacity={opacity}>
          <rect x={prim.x} y={prim.y} width={w} height={h} rx={16} fill="#FFFFFF" stroke="#E2DAC6" strokeWidth={2} />
          {prim.label && (
            <text x={prim.x + 18} y={prim.y + 32} fill="#111827" fontSize={23} fontWeight={700} className="font-pen">
              {prim.label}
            </text>
          )}
          <line x1={prim.x + 22} y1={chartBottom} x2={prim.x + w - 18} y2={chartBottom} stroke="#475569" strokeWidth={2} />
          {bars.map((bar, idx) => {
            const bh = Math.max(10, (Math.abs(bar.value) / maxVal) * (chartHeight - 24));
            const bx = prim.x + 24 + idx * slotW + (slotW - barW) / 2;
            const by = chartBottom - bh;
            const fill = bar.color || stroke;
            return (
              <g key={`${bar.label}_${idx}`}>
                <rect x={bx} y={by} width={barW} height={bh} rx={7} fill={fill} opacity={0.86} />
                <text
                  x={bx + barW / 2}
                  y={by - 8}
                  textAnchor="middle"
                  fill="#111827"
                  fontSize={16}
                  fontWeight={700}
                  className="font-mono-tabular"
                >
                  {bar.value}
                </text>
                <text
                  x={bx + barW / 2}
                  y={chartBottom + 24}
                  textAnchor="middle"
                  fill="#334155"
                  fontSize={17}
                  fontWeight={700}
                  className="font-pen"
                >
                  {bar.label.slice(0, 14)}
                </text>
              </g>
            );
          })}
        </g>
      );
    }

    case 'object': {
      const w = prim.w ?? 250;
      const h = Math.max(138, prim.h ?? 148);
      const titleLines = wrapBoardText(prim.label || '', Math.max(14, Math.floor((w - 22) / 10.5)), 2);
      const subLines = wrapBoardText(prim.sublabel || '', Math.max(16, Math.floor((w - 22) / 9)), 2);
      return wrapInteractive(
        <g opacity={opacity}>
          <rect
            x={prim.x}
            y={prim.y}
            width={w}
            height={h}
            rx={18}
            fill="#FFFFFF"
            stroke={stroke}
            strokeWidth={2.4}
          />
          {renderObjectGlyph(prim.objectKind || 'cpu', prim.x + w / 2, prim.y + 36, stroke)}
          {titleLines.map((line, i) => (
            <text
              key={i}
              x={prim.x + w / 2}
              y={prim.y + 82 + i * 24}
              textAnchor="middle"
              fill="#111827"
              fontSize={23}
              fontWeight={700}
              className="font-pen"
            >
              {line}
            </text>
          ))}
          {subLines.map((line, i) => (
            <text
              key={`sub_${i}`}
              x={prim.x + w / 2}
              y={prim.y + 84 + titleLines.length * 24 + i * 20}
              textAnchor="middle"
              fill="#475569"
              fontSize={18}
              fontWeight={400}
              className="font-pen"
            >
              {line}
            </text>
          ))}
        </g>
      );
    }

    case 'image': {
      // Seamless paper-integrated educational diagram (like ahaboard.ai illustrations!)
      const w = prim.w ?? 430;
      const h = prim.h ?? 270;
      const safe = isSafeImageSrc(prim.url);
      return wrapInteractive(
        <g opacity={opacity}>
          <rect
            x={prim.x}
            y={prim.y}
            width={w}
            height={h}
            rx={18}
            fill="#FFFFFF"
            stroke="#E7E0CE"
            strokeWidth={1.8}
          />
          {safe ? (
            <image
              href={prim.url}
              crossOrigin="anonymous"
              x={prim.x + 10}
              y={prim.y + 10}
              width={w - 20}
              height={h - 46}
              preserveAspectRatio="xMidYMid meet"
            />
          ) : (
            <text
              x={prim.x + w / 2}
              y={prim.y + h / 2}
              textAnchor="middle"
              fill="#64748B"
              fontSize={20}
              className="font-pen"
            >
              Visual Diagram Reference
            </text>
          )}
          {prim.label && (
            <text
              x={prim.x + w / 2}
              y={prim.y + h - 12}
              textAnchor="middle"
              fill="#1E293B"
              fontSize={20}
              fontWeight={700}
              className="font-pen"
            >
              {prim.label.slice(0, 44)}
            </text>
          )}
        </g>
      );
    }

    case 'callout': {
      // Editorial handwritten note block right on the ivory paper — writes character-by-character live!
      const w = prim.w ?? 450;
      const hasSublabel = Boolean(prim.sublabel && prim.sublabel.trim().length > 0);
      const rawLabel = (prim.label || '').trim();
      let heading = rawLabel;
      let bodyText = (prim.sublabel || '').trim();
      if (!hasSublabel && rawLabel.includes(':') && rawLabel.indexOf(':') <= 32) {
        const idx = rawLabel.indexOf(':');
        heading = rawLabel.slice(0, idx + 1).trim();
        bodyText = rawLabel.slice(idx + 1).trim();
      }

      const titleFs = 25;
      const bodyFs = 22;
      const titleLines = wrapBoardText(heading, Math.max(18, Math.floor((w - 16) / 12.2)), bodyText ? 2 : 5);
      const bodyLines = bodyText
        ? bodyText
            .split('\n')
            .flatMap((seg) => wrapBoardText(seg, Math.max(20, Math.floor((w - 16) / 10.8)), 4))
            .slice(0, 9)
        : [];
      const combined = [...titleLines, ...bodyLines];
      const { visibleLines } = sliceLinesByProgress(combined, wp);
      const visibleTitleLines = visibleLines.slice(0, titleLines.length);
      const visibleBodyLines = visibleLines.slice(titleLines.length);

      const showYellowBadge = titleLines.length === 1 && heading.length <= 34 && heading.length > 0;
      const titleHighlightW = Math.min(w - 12, Math.max(130, heading.length * 12.4 + 18));
      const drawnBadgeW = Math.max(24, titleHighlightW * Math.min(1, wp * 3.2));

      return wrapInteractive(
        <g opacity={opacity}>
          {showYellowBadge && (
            <rect
              x={prim.x}
              y={prim.y + 4}
              width={drawnBadgeW}
              height={32}
              rx={8}
              fill="#FEF08A"
              opacity={0.72}
            />
          )}
          {visibleTitleLines.map((line, i) => (
            <text
              key={i}
              x={prim.x + 8}
              y={prim.y + 28 + i * 30}
              fill="#111827"
              fontSize={titleFs}
              fontWeight={700}
              className="font-pen"
            >
              {line}
            </text>
          ))}
          {visibleBodyLines.map((line, i) => (
            <text
              key={`b_${i}`}
              x={prim.x + 8}
              y={prim.y + 34 + titleLines.length * 30 + i * 29}
              fill="#1E293B"
              fontSize={bodyFs}
              fontWeight={400}
              className="font-pen"
            >
              {line}
            </text>
          ))}
        </g>
      );
    }

    case 'arrow':
    case 'line': {
      const x2 = prim.x2 ?? prim.x + 160;
      const y2 = prim.y2 ?? prim.y;
      const curX2 = prim.x + (x2 - prim.x) * wp;
      const curY2 = prim.y + (y2 - prim.y) * wp;
      const midX = (prim.x + x2) / 2;
      const midY = (prim.y + y2) / 2;
      return (
        <g opacity={opacity} color={stroke}>
          <line
            x1={prim.x}
            y1={prim.y}
            x2={curX2}
            y2={curY2}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeDasharray={prim.dashed ? '8 6' : undefined}
            markerEnd={prim.type === 'arrow' && wp > 0.25 ? 'url(#ah-arrow)' : undefined}
          />
          {prim.label && wp > 0.45 && (
            <>
              <rect
                x={midX - Math.max(40, prim.label.length * 5.2 + 10)}
                y={midY - 30}
                width={Math.max(80, prim.label.length * 10.4 + 20)}
                height={26}
                rx={6}
                fill="#FFFDF7"
                opacity={0.94}
              />
              <text
                x={midX}
                y={midY - 10}
                textAnchor="middle"
                fill={stroke}
                fontSize={20}
                fontWeight={700}
                className="font-pen"
              >
                {prim.label}
              </text>
            </>
          )}
        </g>
      );
    }

    case 'rect': {
      const w = prim.w ?? 260;
      const h = Math.max(106, prim.h ?? 116);
      const titleLines = wrapBoardText(prim.label || '', Math.max(14, Math.floor((w - 22) / 11)), 2);
      const subLines = wrapBoardText(prim.sublabel || '', Math.max(16, Math.floor((w - 22) / 9.5)), 3);
      const totalH = titleLines.length * 26 + subLines.length * 22;
      const startY = prim.y + Math.max(30, (h - totalH) / 2 + 20);
      return wrapInteractive(
        <g opacity={opacity}>
          <rect
            x={prim.x}
            y={prim.y}
            width={w}
            height={h}
            rx={16}
            fill="#FFFFFF"
            stroke={stroke}
            strokeWidth={2.4}
          />
          {titleLines.map((line, i) => (
            <text
              key={i}
              x={prim.x + w / 2}
              y={startY + i * 26}
              textAnchor="middle"
              fill="#111827"
              fontSize={23}
              fontWeight={700}
              className="font-pen"
            >
              {line}
            </text>
          ))}
          {subLines.map((line, i) => (
            <text
              key={`s_${i}`}
              x={prim.x + w / 2}
              y={startY + titleLines.length * 26 + 4 + i * 22}
              textAnchor="middle"
              fill="#475569"
              fontSize={19}
              fontWeight={400}
              className="font-pen"
            >
              {line}
            </text>
          ))}
        </g>
      );
    }

    case 'circle': {
      const r = prim.r ?? 36;
      return wrapInteractive(
        <g opacity={opacity}>
          <circle cx={prim.x} cy={prim.y} r={r} fill="#FFFFFF" stroke={stroke} strokeWidth={2.6} />
          {prim.label && (
            <text
              x={prim.x}
              y={prim.y - r - 12}
              textAnchor="middle"
              fill={stroke}
              fontSize={22}
              fontWeight={700}
              className="font-pen"
            >
              {prim.label}
            </text>
          )}
        </g>
      );
    }

    case 'grid': {
      const w = prim.w ?? 430;
      const h = prim.h ?? 215;
      const rows = Math.max(1, prim.rows ?? 2);
      const cols = Math.max(1, prim.cols ?? 2);
      const headerOffset = prim.label ? 36 : 0;
      const gridH = Math.max(70, h - headerOffset);
      const cw = w / cols;
      const ch = gridH / rows;
      return wrapInteractive(
        <g opacity={opacity}>
          {prim.label && (
            <text x={prim.x + 4} y={prim.y + 26} fill="#111827" fontSize={24} fontWeight={700} className="font-pen">
              {prim.label}
            </text>
          )}
          <rect
            x={prim.x}
            y={prim.y + headerOffset}
            width={w}
            height={gridH}
            rx={12}
            fill="#FFFFFF"
            stroke="#CBD5E1"
            strokeWidth={2}
          />
          {Array.from({ length: rows - 1 }).map((_, r) => (
            <line
              key={`r_${r}`}
              x1={prim.x}
              y1={prim.y + headerOffset + (r + 1) * ch}
              x2={prim.x + w}
              y2={prim.y + headerOffset + (r + 1) * ch}
              stroke="#E2DAC6"
              strokeWidth={1.6}
            />
          ))}
          {Array.from({ length: cols - 1 }).map((_, c) => (
            <line
              key={`c_${c}`}
              x1={prim.x + (c + 1) * cw}
              y1={prim.y + headerOffset}
              x2={prim.x + (c + 1) * cw}
              y2={prim.y + headerOffset + gridH}
              stroke="#E2DAC6"
              strokeWidth={1.6}
            />
          ))}
          {(prim.cells ?? []).slice(0, rows * cols).map((cell, idx) => {
            const r = Math.floor(idx / cols);
            const c = idx % cols;
            return (
              <text
                key={idx}
                x={prim.x + c * cw + cw / 2}
                y={prim.y + headerOffset + r * ch + ch / 2 + 7}
                textAnchor="middle"
                fill="#111827"
                fontSize={20}
                fontWeight={r === 0 ? 700 : 400}
                className="font-pen"
              >
                {String(cell).slice(0, 22)}
              </text>
            );
          })}
        </g>
      );
    }

    case 'codebox': {
      const w = prim.w ?? 430;
      const maxChars = Math.max(26, Math.floor((w - 36) / 8.8));
      const wrappedLines = (prim.label || '')
        .split('\n')
        .flatMap((line) => wrapBoardText(line, maxChars, 3))
        .slice(0, 8);
      const { visibleLines } = sliceLinesByProgress(wrappedLines, wp);
      const h = Math.max(150, prim.h ?? 185, 58 + wrappedLines.length * 24);
      return wrapInteractive(
        <g opacity={opacity}>
          <rect x={prim.x} y={prim.y} width={w} height={h} rx={16} fill="#FBF8EE" stroke="#E5DEC9" strokeWidth={2} />
          {prim.sublabel && (
            <text x={prim.x + 18} y={prim.y + 30} fill="#1D4ED8" fontSize={20} fontWeight={700} className="font-pen">
              {prim.sublabel}
            </text>
          )}
          {visibleLines.map((line, i) => (
            <text
              key={i}
              x={prim.x + 18}
              y={prim.y + (prim.sublabel ? 56 : 38) + i * 24}
              fill="#0F172A"
              fontSize={15}
              className="font-mono-tabular"
            >
              {line}
            </text>
          ))}
        </g>
      );
    }

    case 'text':
    default: {
      // Big, legible, expressive handwritten notes written live character-by-character!
      const wrapWidth = prim.w ?? 520;
      const fs = prim.fontSize ? Math.max(22, Math.min(36, Math.round(prim.fontSize * 1.15))) : 26;
      const charsPerLine = Math.max(18, Math.floor(wrapWidth / (fs * 0.48)));
      const lines = wrapBoardText(prim.label || '', charsPerLine, 8);
      const { visibleLines } = sliceLinesByProgress(lines, wp);
      const isHeading = fs >= 28;
      return wrapInteractive(
        <g opacity={opacity}>
          {visibleLines.map((line, idx) => (
            <text
              key={idx}
              x={prim.x}
              y={prim.y + idx * Math.round(fs * 1.34)}
              fill={stroke}
              fontSize={fs}
              fontWeight={isHeading ? 700 : 400}
              className="font-pen"
            >
              {line}
            </text>
          ))}
        </g>
      );
    }
  }
}
