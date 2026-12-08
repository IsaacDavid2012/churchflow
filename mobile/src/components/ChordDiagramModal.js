import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Dimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  parseChordSymbol,
  getQualityTitle,
  getPianoKeys,
  getGuitarVoicings,
  NOTE_NAMES,
} from '../utils/chordDiagrams';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

export default function ChordDiagramModal({ visible, chord, onClose, isDark = false }) {
  const [instrument, setInstrument] = useState('guitar'); // 'guitar' | 'piano'
  const [voicingIndex, setVoicingIndex] = useState(0);

  if (!visible || !chord) return null;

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

  const bg = isDark ? '#0f172a' : '#ffffff';
  const cardBg = isDark ? '#1e293b' : '#f8fafc';
  const text = isDark ? '#f8fafc' : '#0f172a';
  const subText = isDark ? '#94a3b8' : '#64748b';
  const border = isDark ? '#334155' : '#e2e8f0';

  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 9999, elevation: 50 }]}>
      <View style={styles.overlay}>
        <View style={[styles.card, { backgroundColor: bg, borderColor: border }]}>
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: border, backgroundColor: cardBg }]}>
            <View style={styles.headerLeft}>
              <View style={styles.rootBox}>
                <Text style={styles.rootText}>{parsed.root}</Text>
              </View>
              <View>
                <View style={styles.titleRow}>
                  <Text style={[styles.chordTitle, { color: text }]}>{chord}</Text>
                  <View style={styles.qualityPill}>
                    <Text style={styles.qualityText}>{getQualityTitle(parsed.quality)}</Text>
                  </View>
                </View>
                <Text style={[styles.subtitle, { color: subText }]}>
                  {parsed.bass ? `Bass: ${parsed.bass} • ` : ''}Root: {parsed.root}
                </Text>
              </View>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={22} color={subText} />
            </TouchableOpacity>
          </View>

          {/* Instrument Selector Tabs */}
          <View style={[styles.tabBar, { borderBottomColor: border }]}>
            <View style={[styles.tabPillGroup, { backgroundColor: isDark ? '#334155' : '#e2e8f0' }]}>
              <TouchableOpacity
                onPress={() => setInstrument('guitar')}
                style={[
                  styles.tabBtn,
                  instrument === 'guitar' && { backgroundColor: bg },
                ]}
              >
                <Ionicons
                  name="musical-notes"
                  size={14}
                  color={instrument === 'guitar' ? '#d97706' : subText}
                />
                <Text
                  style={[
                    styles.tabBtnText,
                    { color: instrument === 'guitar' ? '#d97706' : subText },
                  ]}
                >
                  Guitar
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setInstrument('piano')}
                style={[
                  styles.tabBtn,
                  instrument === 'piano' && { backgroundColor: bg },
                ]}
              >
                <Ionicons
                  name="musical-note"
                  size={14}
                  color={instrument === 'piano' ? '#d97706' : subText}
                />
                <Text
                  style={[
                    styles.tabBtnText,
                    { color: instrument === 'piano' ? '#d97706' : subText },
                  ]}
                >
                  Piano
                </Text>
              </TouchableOpacity>
            </View>

            {instrument === 'guitar' && voicings.length > 1 && (
              <View style={styles.voicingRow}>
                <Text style={[styles.voicingLabel, { color: subText }]}>Pos:</Text>
                {voicings.map((_, idx) => (
                  <TouchableOpacity
                    key={idx}
                    onPress={() => setVoicingIndex(idx)}
                    style={[
                      styles.voicingBtn,
                      voicingIndex === idx
                        ? { backgroundColor: '#f59e0b' }
                        : { backgroundColor: isDark ? '#334155' : '#e2e8f0' },
                    ]}
                  >
                    <Text
                      style={[
                        styles.voicingBtnText,
                        { color: voicingIndex === idx ? '#ffffff' : text },
                      ]}
                    >
                      {idx + 1}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>

          {/* Diagram Display */}
          <ScrollView contentContainerStyle={styles.bodyContent}>
            {instrument === 'guitar' ? (
              <NativeGuitarDiagram voicing={currentVoicing} isDark={isDark} />
            ) : (
              <NativePianoDiagram pianoData={pianoData} isDark={isDark} />
            )}
          </ScrollView>

          {/* Footer note */}
          <View style={[styles.footer, { borderTopColor: border, backgroundColor: cardBg }]}>
            <Text style={[styles.footerText, { color: subText }]}>
              {instrument === 'guitar'
                ? `${currentVoicing.name || 'Standard'} • E A D G B e`
                : `Root: ${parsed.root}${parsed.bass ? ` • Bass: ${parsed.bass}` : ''}`}
            </Text>
            <Text style={styles.footerChord}>{parsed.symbol}</Text>
          </View>
        </View>
      </View>
    </View>
  );
}

/**
 * Pure Native React Native Guitar Fretboard
 */
function NativeGuitarDiagram({ voicing, isDark }) {
  const { frets = [-1, 0, 0, 0, 0, 0], fingers = [0, 0, 0, 0, 0, 0], baseFret = 1, barres = [] } = voicing;
  const numFrets = 4;
  const numStrings = 6;
  const stringSpacing = 36;
  const fretHeight = 40;
  const gridWidth = (numStrings - 1) * stringSpacing;

  return (
    <View style={styles.fretboardContainer}>
      {/* String status row (X or O) */}
      <View style={[styles.indicatorRow, { width: gridWidth + 24 }]}>
        {frets.map((fret, i) => (
          <View key={`ind-${i}`} style={styles.indicatorBox}>
            {fret === -1 ? (
              <Text style={styles.muteIndicator}>✕</Text>
            ) : fret === 0 ? (
              <View style={styles.openCircle} />
            ) : (
              <View style={{ width: 14, height: 14 }} />
            )}
          </View>
        ))}
      </View>

      {/* Main Fretboard Grid */}
      <View style={styles.gridWrapper}>
        {/* Base fret indicator */}
        {baseFret > 1 && (
          <Text style={styles.baseFretLabel}>{baseFret}fr</Text>
        )}

        {/* Nut (Thick bar if baseFret is 1) */}
        <View
          style={[
            styles.nutBar,
            {
              width: gridWidth + 4,
              backgroundColor: baseFret === 1 ? '#94a3b8' : '#475569',
              height: baseFret === 1 ? 5 : 2,
            },
          ]}
        />

        {/* Fretboard Box */}
        <View
          style={[
            styles.fretboardBox,
            {
              width: gridWidth,
              height: numFrets * fretHeight,
              borderColor: '#475569',
            },
          ]}
        >
          {/* Horizontal Frets */}
          {Array.from({ length: numFrets - 1 }).map((_, fIdx) => (
            <View
              key={`h-fret-${fIdx}`}
              style={[
                styles.horizontalFret,
                { top: (fIdx + 1) * fretHeight },
              ]}
            />
          ))}

          {/* Vertical Strings (E, A, D, G, B, e) */}
          {Array.from({ length: numStrings }).map((_, sIdx) => (
            <View
              key={`v-str-${sIdx}`}
              style={[
                styles.verticalString,
                {
                  left: sIdx * stringSpacing,
                  width: 1 + (5 - sIdx) * 0.4,
                  backgroundColor: isDark ? '#94a3b8' : '#64748b',
                },
              ]}
            />
          ))}

          {/* Barre line if present */}
          {barres.map((bf, idx) => {
            const relFret = bf - baseFret + 1;
            if (relFret >= 1 && relFret <= numFrets) {
              return (
                <View
                  key={`barre-${idx}`}
                  style={[
                    styles.barreBar,
                    {
                      top: (relFret - 0.5) * fretHeight - 6,
                      width: gridWidth,
                    },
                  ]}
                />
              );
            }
            return null;
          })}

          {/* Finger Dots */}
          {frets.map((fret, sIdx) => {
            if (fret <= 0) return null;
            const relFret = fret - baseFret + 1;
            if (relFret < 1 || relFret > numFrets) return null;

            const finger = fingers[sIdx];
            return (
              <View
                key={`dot-${sIdx}`}
                style={[
                  styles.fingerDot,
                  {
                    left: sIdx * stringSpacing - 11,
                    top: (relFret - 0.5) * fretHeight - 11,
                  },
                ]}
              >
                {finger > 0 && <Text style={styles.fingerText}>{finger}</Text>}
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}

/**
 * Pure Native React Native Piano Keyboard
 */
function NativePianoDiagram({ pianoData, isDark }) {
  const { keys, rootNote, bassNote } = pianoData;
  const whiteKeys = keys.filter(k => !k.isBlack);
  const whiteKeyWidth = 22;
  const whiteKeyHeight = 110;
  const blackKeyWidth = 14;
  const blackKeyHeight = 68;

  // Track white key positions
  const posMap = {};
  whiteKeys.forEach((k, idx) => {
    posMap[k.id] = idx * whiteKeyWidth;
  });

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pianoScroll}>
      <View style={[styles.pianoContainer, { width: whiteKeys.length * whiteKeyWidth, height: whiteKeyHeight + 25 }]}>
        {/* White Keys */}
        {whiteKeys.map((k) => {
          const isRoot = k.name === rootNote;
          const isBass = bassNote && k.name === bassNote;
          let bg = '#ffffff';
          let textColor = '#64748b';

          if (isRoot) {
            bg = '#f59e0b';
            textColor = '#ffffff';
          } else if (isBass) {
            bg = '#6366f1';
            textColor = '#ffffff';
          } else if (k.isHighlighted) {
            bg = '#fed7aa';
            textColor = '#9a3412';
          }

          return (
            <View
              key={k.id}
              style={[
                styles.whiteKey,
                {
                  left: posMap[k.id],
                  width: whiteKeyWidth,
                  height: whiteKeyHeight,
                  backgroundColor: bg,
                },
              ]}
            >
              <Text
                style={[
                  styles.keyLabel,
                  { color: textColor, fontWeight: k.isHighlighted ? 'bold' : 'normal' },
                ]}
              >
                {k.name}
              </Text>
            </View>
          );
        })}

        {/* Black Keys */}
        {keys.filter(k => k.isBlack).map((k) => {
          const prevWhite = whiteKeys.find(
            w => w.octave === k.octave && NOTE_NAMES.indexOf(w.name) === NOTE_NAMES.indexOf(k.name) - 1
          );
          if (!prevWhite) return null;

          const baseX = posMap[prevWhite.id];
          const left = baseX + whiteKeyWidth - blackKeyWidth / 2;

          const isRoot = k.name === rootNote;
          const isBass = bassNote && k.name === bassNote;
          let bg = '#0f172a';

          if (isRoot) {
            bg = '#d97706';
          } else if (isBass) {
            bg = '#4f46e5';
          } else if (k.isHighlighted) {
            bg = '#fb923c';
          }

          return (
            <View
              key={k.id}
              style={[
                styles.blackKey,
                {
                  left,
                  width: blackKeyWidth,
                  height: blackKeyHeight,
                  backgroundColor: bg,
                },
              ]}
            />
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 15,
    elevation: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rootBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.3)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  rootText: {
    color: '#d97706',
    fontWeight: '900',
    fontSize: 18,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chordTitle: {
    fontSize: 17,
    fontWeight: 'bold',
  },
  qualityPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
  },
  qualityText: {
    fontSize: 10,
    fontWeight: 'bold',
    color: '#d97706',
  },
  subtitle: {
    fontSize: 11,
    marginTop: 1,
  },
  closeBtn: {
    padding: 6,
    borderRadius: 8,
  },
  tabBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  tabPillGroup: {
    flexDirection: 'row',
    borderRadius: 10,
    padding: 2,
  },
  tabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  tabBtnText: {
    fontSize: 11,
    fontWeight: 'bold',
  },
  voicingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  voicingLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  voicingBtn: {
    width: 22,
    height: 22,
    borderRadius: 6,
    justifyContent: 'center',
    alignItems: 'center',
  },
  voicingBtnText: {
    fontSize: 11,
    fontWeight: 'bold',
  },
  bodyContent: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 24,
    paddingHorizontal: 16,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
  },
  footerText: {
    fontSize: 11,
  },
  footerChord: {
    fontFamily: 'monospace',
    fontWeight: 'bold',
    fontSize: 11,
    color: '#d97706',
  },

  // Guitar Styles
  fretboardContainer: {
    alignItems: 'center',
  },
  indicatorRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
    paddingHorizontal: 2,
  },
  indicatorBox: {
    width: 16,
    alignItems: 'center',
  },
  muteIndicator: {
    color: '#ef4444',
    fontWeight: 'bold',
    fontSize: 12,
  },
  openCircle: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: '#10b981',
  },
  gridWrapper: {
    position: 'relative',
    alignItems: 'center',
  },
  baseFretLabel: {
    position: 'absolute',
    left: -28,
    top: 12,
    fontSize: 11,
    fontWeight: 'bold',
    color: '#f59e0b',
  },
  nutBar: {
    marginBottom: -1,
    borderRadius: 2,
  },
  fretboardBox: {
    position: 'relative',
    borderLeftWidth: 1,
    borderRightWidth: 1,
  },
  horizontalFret: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1.5,
    backgroundColor: '#475569',
  },
  verticalString: {
    position: 'absolute',
    top: 0,
    bottom: 0,
  },
  barreBar: {
    position: 'absolute',
    left: 0,
    height: 12,
    borderRadius: 6,
    backgroundColor: 'rgba(245, 158, 11, 0.85)',
    zIndex: 2,
  },
  fingerDot: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#f59e0b',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 5,
    elevation: 3,
  },
  fingerText: {
    color: '#ffffff',
    fontWeight: 'bold',
    fontSize: 11,
  },

  // Piano Styles
  pianoScroll: {
    paddingHorizontal: 8,
  },
  pianoContainer: {
    position: 'relative',
  },
  whiteKey: {
    position: 'absolute',
    top: 0,
    borderWidth: 1,
    borderColor: '#334155',
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingBottom: 4,
    zIndex: 1,
  },
  blackKey: {
    position: 'absolute',
    top: 0,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
    borderWidth: 1,
    borderColor: '#020617',
    zIndex: 10,
    elevation: 4,
  },
  keyLabel: {
    fontSize: 9,
  },
});
