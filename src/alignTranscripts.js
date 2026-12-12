// ====================================
// alignTranscripts.js - Put the official transcript on Whisper's timestamps
// ====================================
//
// Whisper mishears words (e.g. "Dansk i ørerne" -> "Dansk I ørne"), and those
// mistakes carry into the Persian translation. The podcast's own website has
// the correct text for every episode (scraped into podcasts_detailed.json).
// This script keeps Whisper's segment timings but replaces each segment's text
// with the matching words from the official transcript.
//
// No API calls, no cost. Output: data/transcripts_official/podcast_<id>.json
//
// Usage:
//   node src/alignTranscripts.js          -> all episodes that have a Whisper transcript
//   node src/alignTranscripts.js 80 81    -> only these episodes

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const WHISPER_DIR = path.join(DATA_DIR, 'transcripts');
const OUTPUT_DIR = path.join(DATA_DIR, 'transcripts_official');

// Below this share of matched words we assume the official text is a different
// version of the episode and keep Whisper's text instead.
const MIN_MATCH_RATIO = 0.6;

const SENTENCE_END = /[.!?…]["”“»]?$/;

function normalize(word) {
  return word
    .toLowerCase()
    .replace(/[^a-z0-9æøåéü]/g, '');
}

function tokenize(text) {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map(raw => ({ raw, key: normalize(raw) }))
    .filter(t => t.key.length > 0 || t.raw.length > 0);
}

/**
 * Longest-common-subsequence alignment on normalized words.
 * Returns an array mapping each official index to a whisper index (or -1).
 */
function alignWords(officialKeys, whisperKeys) {
  const n = officialKeys.length;
  const m = whisperKeys.length;
  const cols = m + 1;
  const dp = new Uint32Array((n + 1) * cols);

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const idx = i * cols + j;
      if (officialKeys[i] && officialKeys[i] === whisperKeys[j]) {
        dp[idx] = dp[(i + 1) * cols + j + 1] + 1;
      } else {
        const down = dp[(i + 1) * cols + j];
        const right = dp[i * cols + j + 1];
        dp[idx] = down >= right ? down : right;
      }
    }
  }

  const map = new Array(n).fill(-1);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (officialKeys[i] && officialKeys[i] === whisperKeys[j]) {
      map[i] = j;
      i++;
      j++;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return map;
}

/**
 * Build aligned segments for one episode.
 */
function alignEpisode(whisper, officialText) {
  const segments = whisper.segments || [];

  // Flatten whisper words, remembering which segment each came from
  const whisperWords = [];
  segments.forEach((seg, segIndex) => {
    tokenize(seg.text).forEach(t => whisperWords.push({ ...t, segIndex }));
  });

  // The scraper sometimes glues paragraphs together ("her.Hej"), so put the space back
  const cleanedOfficial = officialText.replace(/([.!?])([A-ZÆØÅ][a-zæøå])/g, '$1 $2');
  const officialWords = tokenize(cleanedOfficial);
  const map = alignWords(
    officialWords.map(w => w.key),
    whisperWords.map(w => w.key)
  );

  const matched = map.filter(x => x >= 0).length;
  const matchRatio = whisperWords.length ? matched / whisperWords.length : 0;

  // Segment for each matched official word
  const segOf = map.map(j => (j >= 0 ? whisperWords[j].segIndex : -1));

  // Fill unmatched official words from their neighbours. A word goes with the
  // previous match unless the word before it ended a sentence, in which case
  // it starts the next match's segment.
  const firstMatch = segOf.findIndex(s => s >= 0);
  if (firstMatch < 0) {
    return { matchRatio: 0, segments: null };
  }
  // Whole sentences before the first spoken match or after the last one are
  // website-only text (e.g. "Download episoden her."), so leave them out.
  const DROP = -2;
  for (let i = firstMatch - 1; i >= 0; i--) {
    if (SENTENCE_END.test(officialWords[i].raw)) {
      for (let k = 0; k <= i; k++) segOf[k] = DROP;
      break;
    }
  }
  let lastMatch = -1;
  segOf.forEach((s, i) => { if (s >= 0) lastMatch = i; });
  for (let i = lastMatch + 1; i < segOf.length; i++) {
    if (SENTENCE_END.test(officialWords[i - 1].raw)) {
      for (let k = i; k < segOf.length; k++) segOf[k] = DROP;
      break;
    }
  }

  const nextMatch = new Array(segOf.length).fill(-1);
  let upcoming = -1;
  for (let i = segOf.length - 1; i >= 0; i--) {
    if (segOf[i] >= 0) upcoming = segOf[i];
    nextMatch[i] = upcoming;
  }
  let previous = -1;
  for (let i = 0; i < segOf.length; i++) {
    if (segOf[i] >= 0) {
      previous = segOf[i];
      continue;
    }
    if (segOf[i] === DROP) continue;
    const prevWordEndsSentence = i > 0 && SENTENCE_END.test(officialWords[i - 1].raw);
    if (previous < 0) {
      segOf[i] = nextMatch[i];
    } else if (nextMatch[i] >= 0 && prevWordEndsSentence) {
      segOf[i] = nextMatch[i];
    } else {
      segOf[i] = previous;
    }
  }

  // Keep segments in order: never let a word move backwards in time
  let latest = -1;
  for (let i = 0; i < segOf.length; i++) {
    if (segOf[i] === DROP) continue;
    if (segOf[i] < latest) segOf[i] = latest;
    latest = segOf[i];
  }

  const textBySegment = segments.map(() => []);
  officialWords.forEach((w, i) => {
    if (segOf[i] !== DROP) textBySegment[segOf[i]].push(w.raw);
  });

  const aligned = segments.map((seg, k) => {
    const officialSegText = textBySegment[k].join(' ').trim();
    return {
      id: seg.id,
      start: seg.start,
      end: seg.end,
      text: officialSegText || seg.text,
      whisperText: seg.text,
      textSource: officialSegText ? 'official' : 'whisper'
    };
  });

  return { matchRatio, segments: aligned };
}

function loadOfficialTranscripts() {
  const file = path.join(DATA_DIR, 'podcasts_detailed.json');
  const podcasts = JSON.parse(fs.readFileSync(file, 'utf-8'));
  const byId = new Map();
  podcasts.forEach(p => {
    const id = p.episodeNumber || p.id;
    if (id && p.transcript) byId.set(Number(id), p.transcript);
  });
  return byId;
}

function listWhisperIds() {
  if (!fs.existsSync(WHISPER_DIR)) return [];
  return fs.readdirSync(WHISPER_DIR)
    .map(f => f.match(/^podcast_(\d+)\.json$/))
    .filter(Boolean)
    .map(m => Number(m[1]))
    .sort((a, b) => a - b);
}

function alignPodcast(podcastId, officialById) {
  const whisperPath = path.join(WHISPER_DIR, `podcast_${podcastId}.json`);
  if (!fs.existsSync(whisperPath)) {
    return { podcastId, status: 'no-whisper' };
  }
  const officialText = officialById.get(Number(podcastId));
  if (!officialText) {
    return { podcastId, status: 'no-official' };
  }

  const whisper = JSON.parse(fs.readFileSync(whisperPath, 'utf-8'));
  const { matchRatio, segments } = alignEpisode(whisper, officialText);

  if (!segments || matchRatio < MIN_MATCH_RATIO) {
    return { podcastId, status: 'low-match', matchRatio };
  }

  const output = {
    text: officialText,
    language: whisper.language,
    duration: whisper.duration,
    textSource: 'official',
    matchRatio: Number(matchRatio.toFixed(3)),
    alignedAt: new Date().toISOString(),
    segments
  };

  if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(OUTPUT_DIR, `podcast_${podcastId}.json`),
    JSON.stringify(output, null, 2)
  );

  const fallback = segments.filter(s => s.textSource === 'whisper').length;
  return { podcastId, status: 'aligned', matchRatio, segments: segments.length, fallback };
}

function main() {
  const officialById = loadOfficialTranscripts();
  const args = process.argv.slice(2).map(Number).filter(n => !Number.isNaN(n));
  const ids = args.length ? args : listWhisperIds();

  console.log(`📝 Aligning ${ids.length} episode(s) with the official transcripts\n`);
  ids.forEach(id => {
    const r = alignPodcast(id, officialById);
    const pct = r.matchRatio !== undefined ? ` (${(r.matchRatio * 100).toFixed(0)}% of Whisper words matched)` : '';
    if (r.status === 'aligned') {
      console.log(`✅ #${id}: ${r.segments} segments${pct}${r.fallback ? `, ${r.fallback} kept Whisper text` : ''}`);
    } else {
      console.log(`⚠️  #${id}: ${r.status}${pct}`);
    }
  });
  console.log(`\n📂 Saved to data/transcripts_official/`);
}

if (require.main === module) {
  main();
}

module.exports = { alignEpisode, alignPodcast, loadOfficialTranscripts };
