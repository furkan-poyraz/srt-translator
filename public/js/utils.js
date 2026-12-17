export function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function escAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

export async function readErr(res) {
  const text = await res.text().catch(() => '');
  try {
    const j = JSON.parse(text);
    if (j && j.error) return j.error;
  } catch {}
  if (res.status === 404) return `endpoint yok (${res.status}) — server'ı yeniden başlatın`;
  return `HTTP ${res.status}` + (text ? ` — ${text.slice(0, 120)}` : '');
}

// "34-35-36-...-45" → "34-45". Single tags and 2-part ranges unchanged.
export function shortenTagRange(tag) {
  const parts = String(tag).split('-');
  if (parts.length <= 2) return tag;
  return `${parts[0]}-${parts[parts.length - 1]}`;
}

// LCS-based word diff. Handles insertions/deletions correctly (e.g. one token
// becoming two). Returns one HTML string with changed tokens wrapped in
// .diff-del (removed) + .diff-ins (added). Unchanged tokens are plain text.
export function inlineDiff(left, right) {
  const lw = String(left).split(/(\s+)/);
  const rw = String(right).split(/(\s+)/);
  const m = lw.length, n = rw.length;
  // LCS table
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) {
      dp[i + 1][j + 1] = lw[i] === rw[j]
        ? dp[i][j] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  // Backtrack to build ops (eq / del / ins) in order
  const ops = [];
  let i = m, j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && lw[i - 1] === rw[j - 1]) {
      ops.push({ op: 'eq', val: lw[i - 1] }); i--; j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      ops.push({ op: 'ins', val: rw[j - 1] }); j--;
    } else {
      ops.push({ op: 'del', val: lw[i - 1] }); i--;
    }
  }
  ops.reverse();
  return ops.map(o => {
    if (o.op === 'eq') return esc(o.val);
    if (o.op === 'del') return `<span class="diff-del">${esc(o.val)}</span>`;
    return `<span class="diff-ins">${esc(o.val)}</span>`;
  }).join('');
}
