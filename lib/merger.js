const FORMAT_TAG_RE = /<[^>]+>|\{[^}]*\}|♪/g;

const ABBREVIATIONS = new Set([
  'dr', 'mr', 'mrs', 'ms', 'st', 'mt', 'fr',
  'vs', 'etc', 'inc', 'ltd', 'co', 'corp',
  'e.g', 'i.e',
  'a.m', 'p.m',
  'fig', 'no', 'vol', 'ed', 'eds',
  'jr', 'sr', 'phd',
]);

function stripFormat(text) {
  return text.replace(FORMAT_TAG_RE, '').trim();
}

function isSentenceEnd(text, pos) {
  const ch = text[pos];
  if (!'.!?'.includes(ch)) return false;

  let next = pos + 1;
  while (next < text.length && '"\')]’”'.includes(text[next])) next++;

  const after = text[next];
  if (after !== undefined && !/\s/.test(after) && !'.!?'.includes(after)) return false;

  if (ch === '.' && text[pos + 1] === '.') return false;

  if (ch === '.') {
    if (/\d/.test(text[pos - 1] || '') && /\d/.test(text[pos + 1] || '')) return false;

    const before = text.slice(0, pos);
    const wm = before.match(/([\w.]+)$/);
    if (wm) {
      const wRaw = wm[1];
      const w = wRaw.toLowerCase().replace(/^\.+|\.+$/g, '');
      if (ABBREVIATIONS.has(w)) return false;

      if (wRaw.length === 1 && /[A-Z]/.test(wRaw)) {
        const restOfText = text.slice(next).trimStart();
        if (/^[A-Z]\./.test(restOfText)) return false;
      }
    }
  }

  return true;
}

function splitBlockBySentence(text) {
  const chunks = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (!'.!?'.includes(text[i])) continue;
    if (!isSentenceEnd(text, i)) continue;

    let end = i + 1;
    while (end < text.length && '"\')]’”'.includes(text[end])) end++;
    while (end < text.length && /\s/.test(text[end])) end++;

    const chunk = text.slice(start, end).trim();
    if (chunk.length > 0) chunks.push({ text: chunk, endsWithSentence: true });
    start = end;
    i = end - 1;
  }
  if (start < text.length) {
    const tail = text.slice(start).trim();
    if (tail.length > 0) chunks.push({ text: tail, endsWithSentence: false });
  }
  return chunks;
}

export function mergeIntoSentences(blocks) {
  const groups = [];
  let current = newGroup();

  for (let bi = 0; bi < blocks.length; bi++) {
    const rawText = blocks[bi].text.replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
    if (rawText.length === 0) continue;

    const chunks = splitBlockBySentence(rawText);
    if (chunks.length === 0) continue;

    for (let pi = 0; pi < chunks.length; pi++) {
      const chunk = chunks[pi];
      current.text += (current.text ? ' ' : '') + chunk.text;
      current.fragments.push({
        blockIndex: bi,
        partIndex: pi,
        text: chunk.text,
      });

      // Close group only when ending a sentence AND this is the last chunk of
      // the block. Otherwise a new group would inherit this same blockIndex,
      // producing duplicate tags (e.g. two [1684] lines for one block).
      const isLastChunkInBlock = pi === chunks.length - 1;
      if (chunk.endsWithSentence && isLastChunkInBlock) {
        groups.push(current);
        current = newGroup();
      }
    }
  }

  if (current.fragments.length > 0) groups.push(current);
  return groups;
}

function newGroup() {
  return { text: '', fragments: [] };
}

export function tagForGroup(group) {
  const seen = new Set();
  const ordered = [];
  for (const f of group.fragments) {
    if (!seen.has(f.blockIndex)) {
      seen.add(f.blockIndex);
      ordered.push(f.blockIndex);
    }
  }
  return ordered.map(i => i + 1).join('-');
}

export function groupsToTagged(groups) {
  return groups.map(g => {
    const seen = new Set();
    const orderedBlocks = [];
    for (const f of g.fragments) {
      if (!seen.has(f.blockIndex)) {
        seen.add(f.blockIndex);
        orderedBlocks.push(f.blockIndex);
      }
    }
    return {
      tag: orderedBlocks.map(i => i + 1).join('-'),
      text: g.text,
      fragments: g.fragments,
      blockIndices: orderedBlocks,
      originalTexts: g.fragments.map(f => f.text),
    };
  });
}

export function serializeTagged(items) {
  return items.map(it => `[${it.tag}] ${it.text}`).join('\n') + '\n';
}

export function splitByProportion(translation, originalTexts) {
  const n = originalTexts.length;
  const trimmed = translation.trim();
  if (n === 1) return [trimmed];

  const lens = originalTexts.map(t => Math.max(1, t.length));
  const total = lens.reduce((a, b) => a + b, 0);
  const tLen = trimmed.length;

  const targets = [];
  let acc = 0;
  for (let i = 0; i < n - 1; i++) {
    acc += lens[i];
    targets.push(Math.round((acc / total) * tLen));
  }

  const splitPoints = [];
  let lastSplit = 0;
  for (const t of targets) {
    const target = Math.max(lastSplit + 1, Math.min(tLen - 1, t));
    let left = target;
    let right = target;
    while (left > lastSplit && trimmed[left] !== ' ') left--;
    while (right < tLen && trimmed[right] !== ' ') right++;

    let chosen;
    if (left <= lastSplit) chosen = right;
    else if (right >= tLen) chosen = left;
    else chosen = (target - left) <= (right - target) ? left : right;

    if (chosen <= lastSplit) chosen = lastSplit + 1;
    splitPoints.push(chosen);
    lastSplit = chosen;
  }

  const parts = [];
  let start = 0;
  for (const sp of splitPoints) {
    parts.push(trimmed.slice(start, sp).trim());
    start = sp + 1;
  }
  parts.push(trimmed.slice(start).trim());

  while (parts.length < n) parts.push('');
  return parts;
}
