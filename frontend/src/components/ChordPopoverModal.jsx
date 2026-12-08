import React, { useState } from 'react';
import { X, Volume2, Music, Guitar, HelpCircle } from 'lucide-react';
import {
  parseChordSymbol,
  getQualityTitle,
  getPianoKeys,
  getGuitarVoicings,
} from '../utils/chordDiagrams';

export default function ChordPopoverModal({ chord, onClose }) {
  const [instrument, setInstrument] = useState('guitar'); // 'guitar' | 'piano'
  const [voicingIndex, setVoicingIndex] = useState(0);

  if (!chord) return null;

  const parsed = parseChordSymbol(chord);
  const pianoData = getPianoKeys(chord);
  const voicings = getGuitarVoicings(chord);
  const currentVoicing = voicings[voicingIndex] || voicings[0] || {
    frets: [-1, 0, 0, 0, 0, 0],
    fingers: [0, 0, 0, 0, 0, 0],
    baseFret: 1,
    barres: [],
    name: 'Standard',
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150">
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/60 dark:bg-slate-800/40">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-600 dark:text-amber-400 font-extrabold text-xl">
              {parsed.root}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-bold text-slate-900 dark:text-white leading-tight">
                  {chord}
                </h3>
                <span className="text-[11px] px-2 py-0.5 rounded-full font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                  {getQualityTitle(parsed.quality)}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {parsed.bass ? `Bass: ${parsed.bass} • ` : ''}Root: {parsed.root}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Instrument Selector Tabs */}
        <div className="px-5 pt-3 pb-1 flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80">
          <div className="flex p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold">
            <button
              onClick={() => setInstrument('guitar')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-all ${
                instrument === 'guitar'
                  ? 'bg-white dark:bg-slate-700 text-amber-600 dark:text-amber-400 shadow-sm'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-300'
              }`}
            >
              <Guitar className="w-3.5 h-3.5" />
              Guitar Fretboard
            </button>
            <button
              onClick={() => setInstrument('piano')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-all ${
                instrument === 'piano'
                  ? 'bg-white dark:bg-slate-700 text-amber-600 dark:text-amber-400 shadow-sm'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-300'
              }`}
            >
              <Music className="w-3.5 h-3.5" />
              Piano Keyboard
            </button>
          </div>

          {instrument === 'guitar' && voicings.length > 1 && (
            <div className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
              <span>Voicing:</span>
              <div className="flex gap-1">
                {voicings.map((v, idx) => (
                  <button
                    key={idx}
                    onClick={() => setVoicingIndex(idx)}
                    className={`w-6 h-6 rounded flex items-center justify-center font-bold text-xs ${
                      voicingIndex === idx
                        ? 'bg-amber-500 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200'
                    }`}
                  >
                    {idx + 1}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Body Diagram Content */}
        <div className="p-5 flex flex-col items-center justify-center min-h-[260px]">
          {instrument === 'guitar' ? (
            <GuitarDiagram voicing={currentVoicing} />
          ) : (
            <PianoDiagram pianoData={pianoData} />
          )}
        </div>

        {/* Footer Notes */}
        <div className="px-5 py-3 bg-slate-50/80 dark:bg-slate-800/40 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 flex items-center justify-between">
          <span>
            {instrument === 'guitar'
              ? `${currentVoicing.name || 'Standard Position'} • E A D G B e`
              : `Highlighted Keys (Root: ${parsed.root}${parsed.bass ? `, Bass: ${parsed.bass}` : ''})`}
          </span>
          <span className="font-mono text-[11px] text-amber-600 dark:text-amber-400">
            {parsed.symbol}
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * SVG Guitar Fretboard Diagram
 */
function GuitarDiagram({ voicing }) {
  const { frets = [-1, 0, 0, 0, 0, 0], fingers = [0, 0, 0, 0, 0, 0], baseFret = 1, barres = [] } = voicing;

  const width = 230;
  const height = 210;
  const startX = 35;
  const startY = 35;
  const stringSpacing = 32;
  const fretSpacing = 32;
  const numFrets = 4;
  const numStrings = 6;

  return (
    <div className="flex flex-col items-center">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="select-none">
        {/* Base Fret Label */}
        {baseFret > 1 && (
          <text
            x={startX - 15}
            y={startY + fretSpacing / 2 + 4}
            fill="#f59e0b"
            fontSize="12"
            fontWeight="bold"
            textAnchor="middle"
          >
            {baseFret}fr
          </text>
        )}

        {/* Nut (fret 0 thick bar) if baseFret is 1 */}
        {baseFret === 1 ? (
          <line
            x1={startX}
            y1={startY}
            x2={startX + (numStrings - 1) * stringSpacing}
            y2={startY}
            stroke="#94a3b8"
            strokeWidth="5"
            strokeLinecap="round"
          />
        ) : (
          <line
            x1={startX}
            y1={startY}
            x2={startX + (numStrings - 1) * stringSpacing}
            y2={startY}
            stroke="#64748b"
            strokeWidth="2"
          />
        )}

        {/* Fret horizontal lines */}
        {Array.from({ length: numFrets }).map((_, i) => (
          <line
            key={`fret-${i}`}
            x1={startX}
            y1={startY + (i + 1) * fretSpacing}
            x2={startX + (numStrings - 1) * stringSpacing}
            y2={startY + (i + 1) * fretSpacing}
            stroke="#475569"
            strokeWidth="1.5"
            opacity="0.5"
          />
        ))}

        {/* Vertical Strings (6 to 1, Left to Right: E, A, D, G, B, e) */}
        {Array.from({ length: numStrings }).map((_, i) => (
          <line
            key={`str-${i}`}
            x1={startX + i * stringSpacing}
            y1={startY}
            x2={startX + i * stringSpacing}
            y2={startY + numFrets * fretSpacing}
            stroke="#64748b"
            strokeWidth={1 + (5 - i) * 0.4} // Thicker low strings
          />
        ))}

        {/* String Indicators on top: 'X' for muted, 'O' for open */}
        {frets.map((fret, i) => {
          const x = startX + i * stringSpacing;
          const y = startY - 14;

          if (fret === -1) {
            return (
              <text
                key={`mute-${i}`}
                x={x}
                y={y}
                fill="#ef4444"
                fontSize="13"
                fontWeight="bold"
                textAnchor="middle"
              >
                ✕
              </text>
            );
          }
          if (fret === 0) {
            return (
              <circle
                key={`open-${i}`}
                cx={x}
                cy={y - 4}
                r="4.5"
                fill="none"
                stroke="#10b981"
                strokeWidth="2"
              />
            );
          }
          return null;
        })}

        {/* Barre Line indicator if present */}
        {barres.map((bf, idx) => {
          const relFret = bf - baseFret + 1;
          if (relFret >= 1 && relFret <= numFrets) {
            const y = startY + (relFret - 0.5) * fretSpacing;
            return (
              <line
                key={`barre-${idx}`}
                x1={startX}
                y1={y}
                x2={startX + (numStrings - 1) * stringSpacing}
                y2={y}
                stroke="#f59e0b"
                strokeWidth="10"
                strokeLinecap="round"
                opacity="0.85"
              />
            );
          }
          return null;
        })}

        {/* Finger Dots */}
        {frets.map((fret, i) => {
          if (fret <= 0) return null;
          const relFret = fret - baseFret + 1;
          if (relFret < 1 || relFret > numFrets) return null;

          const cx = startX + i * stringSpacing;
          const cy = startY + (relFret - 0.5) * fretSpacing;
          const fingerNum = fingers[i] > 0 ? fingers[i] : '';

          return (
            <g key={`dot-${i}`}>
              <circle cx={cx} cy={cy} r="10" fill="#f59e0b" className="shadow-md" />
              {fingerNum && (
                <text
                  x={cx}
                  y={cy + 3.5}
                  fill="#ffffff"
                  fontSize="11"
                  fontWeight="bold"
                  textAnchor="middle"
                >
                  {fingerNum}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * SVG Piano Keyboard Diagram (2 Octaves)
 */
function PianoDiagram({ pianoData }) {
  const { keys, rootNote, bassNote } = pianoData;

  // Split into white and black keys for proper SVG layering
  const whiteKeys = keys.filter(k => !k.isBlack);
  const blackKeys = keys.filter(k => k.isBlack);

  const whiteKeyWidth = 24;
  const whiteKeyHeight = 110;
  const blackKeyWidth = 14;
  const blackKeyHeight = 70;

  // Map each white key index to its X coordinate
  const whiteKeyPositions = new Map();
  whiteKeys.forEach((wk, index) => {
    whiteKeyPositions.set(wk.id, index * whiteKeyWidth);
  });

  return (
    <div className="flex flex-col items-center">
      <svg
        width={whiteKeys.length * whiteKeyWidth + 8}
        height={whiteKeyHeight + 25}
        viewBox={`-4 -4 ${whiteKeys.length * whiteKeyWidth + 8} ${whiteKeyHeight + 25}`}
        className="select-none filter drop-shadow-md"
      >
        {/* Render White Keys First */}
        {whiteKeys.map((k) => {
          const x = whiteKeyPositions.get(k.id);
          const isRoot = k.name === rootNote;
          const isBass = bassNote && k.name === bassNote;

          let fill = '#ffffff';
          let textColor = '#64748b';

          if (isRoot) {
            fill = '#f59e0b'; // Amber Gold for root
            textColor = '#ffffff';
          } else if (isBass) {
            fill = '#6366f1'; // Indigo for slash bass
            textColor = '#ffffff';
          } else if (k.isHighlighted) {
            fill = '#fed7aa'; // Light Amber for chord tone
            textColor = '#9a3412';
          }

          return (
            <g key={k.id}>
              <rect
                x={x}
                y={0}
                width={whiteKeyWidth}
                height={whiteKeyHeight}
                fill={fill}
                stroke="#334155"
                strokeWidth="1.2"
                rx="3"
                className="transition-colors duration-150"
              />
              <text
                x={x + whiteKeyWidth / 2}
                y={whiteKeyHeight + 14}
                fill={textColor}
                fontSize="10"
                fontWeight={k.isHighlighted ? 'bold' : 'normal'}
                textAnchor="middle"
              >
                {k.name}
              </text>
            </g>
          );
        })}

        {/* Render Black Keys Over White Keys */}
        {blackKeys.map((k) => {
          // Black key is positioned between its lower natural and higher natural
          const prevWhite = whiteKeys.find(
            w => w.octave === k.octave && NOTE_NAMES.indexOf(w.name) === NOTE_NAMES.indexOf(k.name) - 1
          );
          if (!prevWhite) return null;

          const baseX = whiteKeyPositions.get(prevWhite.id);
          const x = baseX + whiteKeyWidth - blackKeyWidth / 2;

          const isRoot = k.name === rootNote;
          const isBass = bassNote && k.name === bassNote;

          let fill = '#0f172a'; // Deep slate black
          if (isRoot) {
            fill = '#d97706'; // Rich amber
          } else if (isBass) {
            fill = '#4f46e5'; // Deep Indigo
          } else if (k.isHighlighted) {
            fill = '#fb923c'; // Bright Orange
          }

          return (
            <rect
              key={k.id}
              x={x}
              y={0}
              width={blackKeyWidth}
              height={blackKeyHeight}
              fill={fill}
              stroke="#020617"
              strokeWidth="1"
              rx="2"
              className="transition-colors duration-150"
            />
          );
        })}
      </svg>
    </div>
  );
}
