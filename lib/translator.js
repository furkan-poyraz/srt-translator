import { lookupDictionary } from './dictionary.js';
import { extract as extractTags, restore as restoreTags } from './formatTags.js';

const DEFAULT_MAX_TOKENS = 2000;
const DEFAULT_MAX_SENTENCES = 20;
const SYSTEM_PROMPT_OVERHEAD_TOKENS = 150;

let configuredLLMProvider = null;

/**
 * Configure a custom LLM provider function:
 *   async (prompt, systemPrompt) => ({ text, usage })
 */
export function setLLMProvider(fn) {
  configuredLLMProvider = typeof fn === 'function' ? fn : null;
}

function estimateTokens(text) {
  return Math.ceil((text?.length || 0) / 4);
}

function buildBatches(items, { maxTokens, maxSentences }) {
  const budget = Math.max(200, maxTokens - SYSTEM_PROMPT_OVERHEAD_TOKENS);
  const batches = [];
  let current = [];
  let currentTokens = 0;

  for (const item of items) {
    const itemTokens = estimateTokens(item.text) + 6;
    const wouldExceedTokens = currentTokens + itemTokens > budget;
    const wouldExceedSentences = current.length >= maxSentences;

    if ((wouldExceedTokens || wouldExceedSentences) && current.length > 0) {
      batches.push(current);
      current = [];
      currentTokens = 0;
    }
    current.push(item);
    currentTokens += itemTokens;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

function emptyUsage() {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0 };
}

function addUsage(acc, u) {
  if (!u) return acc;
  acc.inputTokens += u.inputTokens || 0;
  acc.outputTokens += u.outputTokens || 0;
  acc.cacheReadTokens += u.cacheReadTokens || 0;
  acc.cacheCreationTokens += u.cacheCreationTokens || 0;
  acc.costUsd += u.costUsd || 0;
  return acc;
}

// Pluggable LLM call hook. Returns { text, usage }.
// Connect your own LLM API/provider via setLLMProvider() or opts.llm.
async function runLLM(prompt, systemPrompt, llmFn) {
  const provider = llmFn || configuredLLMProvider;
  if (!provider) {
    throw new Error(
      'LLM sağlayıcı yapılandırılmadı. lib/translator.js içindeki setLLMProvider() veya runLLM() fonksiyonuna kendi model sağlayıcınızı bağlayın.'
    );
  }
  const result = await provider(prompt, systemPrompt);
  return {
    text: result?.text ?? '',
    usage: result?.usage || emptyUsage(),
  };
}

// ── Prompts are split: stable RULES go in the system prompt (cached, no
// coding-agent overhead); only the dynamic content goes in the user message.

const SINGLE_SYSTEM = (src, tgt) =>
  `You translate ${src} subtitle text to ${tgt}.
Output ONLY the ${tgt} translation as a single line of plain text.
- No quotes, no explanations, no prefix.
- Preserve meaning and natural conversational flow.
- Keep proper nouns and brand names unchanged.
- Preserve any placeholders like ⟪0⟫, ⟪1⟫ EXACTLY where they appear (they are formatting markers).`;

const SINGLE_USER = (text, src) =>
  `${src} text:
${text}`;

const CORRECT_SYSTEM = (src) =>
  `You will review ${src} subtitle text from speech-to-text (Whisper) and fix likely transcription errors.

RULES:
- Each line starts with a tag like [5] or [12-13-14]. Keep these tags EXACTLY.
- Output ONE line per input, in the SAME order, with the SAME tag.
- If no error, output the line UNCHANGED (do not paraphrase, restructure, or "improve").
- Only fix words clearly wrong in context — typically homophones or
  similar-sounding errors: their/there/they're, peace/piece, to/too/two,
  hear/here, right/write, principal/principle, complement/compliment,
  affect/effect, your/you're, its/it's, lose/loose, accept/except,
  character name mistranscriptions.
- Use the RECENT CONTEXT for topic/tone continuity.
- Stay in ${src}. DO NOT translate.
- Preserve placeholders like ⟪0⟫, ⟪1⟫ EXACTLY.

⚠️ CRITICAL FORMAT REQUIREMENT — DO NOT VIOLATE:
After all corrected output lines, you MUST write a line containing EXACTLY this
8-character marker — nothing more, nothing less, no surrounding spaces or
punctuation, no variants:

===CHANGES===

This marker is parsed by a regex. Any deviation (different number of equals
signs, lowercase, extra words, missing equals, translations of "CHANGES",
markdown formatting, etc.) will BREAK the entire pipeline for this batch.

After that marker, on subsequent lines, list each correction you made:
- [tag] "original" → "corrected" (brief reason)

If you made no corrections, write the marker line and nothing after it.

Example output (3 input lines, 1 correction made):

[5] He went to the store.
[12-13] I want a piece of cake.
[27] She's right about that.
===CHANGES===
- [12-13] "peace" → "piece" (referring to cake portion)`;

const BATCH_SYSTEM = (src, tgt) =>
  `You will translate subtitle sentences from ${src} to ${tgt}.

RULES:
- Each line starts with a tag like [5] or [12-13-14]. Keep these tags EXACTLY (same digits and dashes).
- Output ONE line per input line, in the SAME order, with the SAME tag.
- Translate naturally for spoken subtitles.
- Preserve proper nouns and brand names.
- Preserve any placeholders like ⟪0⟫, ⟪1⟫ EXACTLY where they appear (formatting markers, not content).
- Do NOT add any other text, explanation, comments, or empty lines.
- Do NOT merge or split lines. Same number of output lines as input.`;

// Shared user-message body for the tagged batch/correction calls.
const TAGGED_USER = (taggedLines, referenceSection = '', extraNote = '') =>
  `${referenceSection}INPUT:
${taggedLines}

OUTPUT:
${extraNote}`;

function buildReferenceSection(lastTail) {
  if (!lastTail || lastTail.length === 0) return '';
  const lines = lastTail.map(p => `"${p.en}" → "${p.tr}"`).join('\n');
  return `RECENT CONTEXT (previous batch — for terminology and tone consistency only, do NOT include in output):
${lines}

`;
}

async function translateSingle(text, opts) {
  const { sourceLang = 'English', targetLang = 'Turkish', llm } = opts || {};
  const { text: raw, usage } = await runLLM(
    SINGLE_USER(text, sourceLang),
    SINGLE_SYSTEM(sourceLang, targetLang),
    llm
  );
  const out = raw.trim().replace(/^["']|["']$/g, '').trim();
  return { text: out, usage };
}

function parseTaggedResponse(text) {
  const result = [];
  const re = /^\s*\[([0-9][0-9\-]*)\]\s*(.+?)\s*$/gm;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[2].length > 0) result.push({ tag: m[1], text: m[2] });
  }
  return result;
}

// Whisper transcription correction step.
// items: [{tag, text}] — text contains raw format tags (<i>, {...}, ♪)
// returns: { corrected: [{tag, restored, cleaned, tokens}], changes: [{tag, original, corrected, reason}] }
async function correctOneBatch(items, opts) {
  const { sourceLang = 'English', lastTail = [], llm } = opts || {};

  const prepared = items.map(it => {
    const { clean, tokens } = extractTags(it.text);
    return { tag: it.tag, original: it.text, clean, tokens };
  });

  const taggedLines = prepared.map(p => `[${p.tag}] ${p.clean}`).join('\n');
  const refSection = buildReferenceSection(lastTail);

  const { text: raw, usage } = await runLLM(
    TAGGED_USER(taggedLines, refSection),
    CORRECT_SYSTEM(sourceLang),
    llm
  );

  // Split on ===CHANGES=== marker
  const markerRe = /^\s*=+\s*CHANGES\s*=+\s*$/im;
  const markerMatch = raw.match(markerRe);
  let beforeMarker = raw;
  let afterMarker = '';
  if (markerMatch) {
    const idx = raw.indexOf(markerMatch[0]);
    beforeMarker = raw.slice(0, idx);
    afterMarker = raw.slice(idx + markerMatch[0].length);
  }

  const parsedLines = parseTaggedResponse(beforeMarker);
  if (parsedLines.length !== items.length) {
    throw new Error(`correction parse mismatch: expected ${items.length}, got ${parsedLines.length}`);
  }

  const byTag = new Map(parsedLines.map(p => [p.tag, p.text]));
  const corrected = prepared.map(p => {
    const newClean = byTag.get(p.tag);
    if (newClean == null) {
      return { tag: p.tag, restored: p.original, cleaned: p.clean, tokens: p.tokens };
    }
    return {
      tag: p.tag,
      restored: restoreTags(newClean, p.tokens),
      cleaned: newClean,
      tokens: p.tokens,
    };
  });

  const changes = [];
  for (const line of afterMarker.split('\n')) {
    const m = line.match(/^\s*-\s*\[([0-9][0-9\-]*)\]\s*"([^"]*)"\s*(?:→|->|=>)\s*"([^"]*)"(?:\s*\((.*)\))?\s*\.?\s*$/);
    if (m) {
      changes.push({
        tag: m[1],
        original: m[2],
        corrected: m[3],
        reason: (m[4] || '').trim(),
      });
    }
  }

  return { corrected, changes, usage };
}

async function translateOneBatch(items, opts) {
  const {
    sourceLang = 'English',
    targetLang = 'Turkish',
    lastTail = [],
    retry = false,
    llm,
  } = opts || {};
  const taggedLines = items.map(it => `[${it.tag}] ${it.text}`).join('\n');
  const refSection = buildReferenceSection(lastTail);
  const retryNote = retry
    ? `\nCRITICAL: A previous attempt had a parse error. Output EXACTLY ${items.length} lines, one per input, with the same [tag] format preserved.\n`
    : '';
  const { text: raw, usage } = await runLLM(
    TAGGED_USER(taggedLines, refSection, retryNote),
    BATCH_SYSTEM(sourceLang, targetLang),
    llm
  );
  const parsed = parseTaggedResponse(raw);

  if (parsed.length !== items.length) {
    throw new Error(`batch parse mismatch: expected ${items.length}, got ${parsed.length}`);
  }
  const byTag = new Map(parsed.map(p => [p.tag, p.text]));
  const pairs = items.map(it => {
    const t = byTag.get(it.tag);
    if (!t) throw new Error(`batch missing tag [${it.tag}]`);
    return { tag: it.tag, text: t };
  });
  return { pairs, usage };
}

const MIN_CACHE_WORDS = 5;

function shouldCacheText(text) {
  if (!text) return false;
  const wordCount = text.trim().split(/\s+/).length;
  return wordCount >= MIN_CACHE_WORDS;
}

function cacheKey(text) {
  return text.toLowerCase().trim().replace(/\s+/g, ' ');
}

export async function translateBatch(items, opts = {}) {
  const {
    maxTokens = DEFAULT_MAX_TOKENS,
    maxSentences = DEFAULT_MAX_SENTENCES,
    onBatchStart,
    onBatchDone,
    onBatchFallback,
    onBatchRetry,
    onBatchComplete,
    onSentenceDone,
    sourceLang = 'English',
    targetLang = 'Turkish',
    shouldWait,
    correctFirst = false,
    // existingCorrections: Map<tag, {restored, cleaned, tokens}> — populated from v2c on resume
    existingCorrections = new Map(),
    // Called after each batch's correction step (or short-circuit from existing)
    onBatchCorrected,
    // Called if correction LLM call fails (graceful: original text used)
    onCorrectionError,
    // Optional custom LLM provider function
    llm,
  } = opts;

  const stripped = items.map(item => {
    const { clean, tokens } = extractTags(item.text);
    return { ...item, _clean: clean, _fmtTokens: tokens };
  });

  const batches = buildBatches(
    stripped.map(s => ({ tag: s.tag, text: s._clean, _ref: s })),
    { maxTokens, maxSentences }
  );

  const results = [];
  let sentenceIndexBase = 0;
  let lastTail = [];
  const runtimeCache = new Map();

  for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
    if (shouldWait) await shouldWait();
    let batch = batches[batchIndex];
    const batchUsage = emptyUsage();

    // === WHISPER CORRECTION STEP (v2 → v2c) ===
    if (correctFirst) {
      // Build correction input from ORIGINAL items (with format tags), not cleaned ones
      const correctionItems = batch.map(b => ({ tag: b.tag, text: b._ref.text }));
      const needsCorrection = correctionItems.filter(it => !existingCorrections.has(it.tag));
      let changes = [];
      let correctionFailed = false;
      if (needsCorrection.length > 0) {
        try {
          const result = await correctOneBatch(needsCorrection, {
            sourceLang, lastTail, llm,
          });
          changes = result.changes;
          addUsage(batchUsage, result.usage);
          for (const c of result.corrected) existingCorrections.set(c.tag, c);
        } catch (err) {
          correctionFailed = true;
          onCorrectionError?.({ batchIndex, error: err.message });
          // Fall through: keep original text (graceful degradation)
          for (const it of needsCorrection) {
            const { clean, tokens } = extractTags(it.text);
            existingCorrections.set(it.tag, { tag: it.tag, restored: it.text, cleaned: clean, tokens });
          }
        }
      }

      // Emit correction event (server writes v2c)
      onBatchCorrected?.({
        batchIndex,
        corrected: correctionItems.map(it => ({
          tag: it.tag,
          text: existingCorrections.get(it.tag)?.restored ?? it.text,
        })),
        changes,
        fullyFromExisting: needsCorrection.length === 0,
        correctionFailed,
      });

      // Replace batch text with corrected cleaned versions for translation
      batch = batch.map(b => {
        const entry = existingCorrections.get(b.tag);
        if (!entry) return b;
        return {
          ...b,
          text: entry.cleaned,
          _ref: { ...b._ref, _clean: entry.cleaned, _fmtTokens: entry.tokens, text: entry.restored },
        };
      });
    }

    const dictMatches = new Map();
    const cacheMatches = new Map();
    const needsLlm = [];
    for (const item of batch) {
      const dictHit = lookupDictionary(item.text);
      if (dictHit !== null) {
        dictMatches.set(item.tag, dictHit);
        continue;
      }
      if (shouldCacheText(item.text)) {
        const cached = runtimeCache.get(cacheKey(item.text));
        if (cached) {
          cacheMatches.set(item.tag, cached);
          continue;
        }
      }
      needsLlm.push(item);
    }

    onBatchStart?.({
      batchIndex,
      totalBatches: batches.length,
      items: batch.map(b => ({ tag: b.tag, text: b._ref.text })),
      startSentenceIndex: sentenceIndexBase,
      dictionaryHits: dictMatches.size,
      cacheHits: cacheMatches.size,
      llmNeeded: needsLlm.length,
      batchTokens: batch.reduce((s, b) => s + estimateTokens(b.text), 0),
      contextSentences: lastTail.length,
    });

    const llmMap = new Map();
    let batchStatus = 'ok';
    let batchStatusReason = null;

    if (needsLlm.length > 0) {
      try {
        const { pairs: llmResults, usage } = await translateOneBatch(needsLlm, { sourceLang, targetLang, lastTail, llm });
        addUsage(batchUsage, usage);
        for (const r of llmResults) llmMap.set(r.tag, r.text);
        onBatchDone?.({ batchIndex, results: llmResults });
      } catch (firstErr) {
        onBatchRetry?.({ batchIndex, reason: firstErr.message });
        try {
          const { pairs: retryResults, usage } = await translateOneBatch(needsLlm, {
            sourceLang, targetLang, lastTail, retry: true, llm,
          });
          addUsage(batchUsage, usage);
          for (const r of retryResults) llmMap.set(r.tag, r.text);
          onBatchDone?.({ batchIndex, results: retryResults, retried: true });
          batchStatus = 'retried';
          batchStatusReason = firstErr.message;
        } catch (secondErr) {
          onBatchFallback?.({ batchIndex, reason: secondErr.message });
          batchStatus = 'fallback';
          batchStatusReason = secondErr.message;
          let hadHardError = false;
          for (const it of needsLlm) {
            try {
              const single = await translateSingle(it.text, { sourceLang, targetLang, llm });
              addUsage(batchUsage, single.usage);
              llmMap.set(it.tag, single.text);
            } catch (e) {
              llmMap.set(it.tag, `[ÇEVRİLEMEDİ] ${it.text}`);
              hadHardError = true;
            }
          }
          if (hadHardError) batchStatus = 'error';
        }
      }
    } else {
      onBatchDone?.({ batchIndex, results: [], skipped: true });
    }

    const batchPairs = [];
    for (let j = 0; j < batch.length; j++) {
      const item = batch[j];
      const fromDict = dictMatches.has(item.tag);
      const fromCache = cacheMatches.has(item.tag);
      let rawTr;
      let method;
      if (fromDict) {
        rawTr = dictMatches.get(item.tag);
        method = 'dictionary';
      } else if (fromCache) {
        rawTr = cacheMatches.get(item.tag);
        method = 'cache';
      } else {
        rawTr = llmMap.get(item.tag) || '';
        method = 'llm';
        if (rawTr && shouldCacheText(item.text)) {
          runtimeCache.set(cacheKey(item.text), rawTr);
        }
      }
      const restored = restoreTags(rawTr, item._ref._fmtTokens);
      const sentenceIndex = sentenceIndexBase + j;
      results.push({ tag: item.tag, text: restored, method });
      batchPairs.push({ en: item.text, tr: rawTr });
      onSentenceDone?.({
        sentenceIndex,
        tag: item.tag,
        source: item._ref.text,
        translation: restored,
        method,
        total: items.length,
      });
    }

    lastTail = batchPairs.slice(-3);
    const sentenceIndices = batch.map((_, j) => sentenceIndexBase + j);
    sentenceIndexBase += batch.length;
    onBatchComplete?.({
      batchIndex,
      totalBatches: batches.length,
      status: batchStatus,
      reason: batchStatusReason,
      sentenceIndices,
      usage: batchUsage,
    });
  }

  return results;
}

export { translateSingle };
