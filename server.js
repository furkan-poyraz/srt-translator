import express from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { ZipArchive } from 'archiver';
import { fileURLToPath } from 'url';
import { parse, serialize, detectFormat } from './lib/parser.js';
import {
  mergeIntoSentences,
  groupsToTagged,
  serializeTagged,
  splitByProportion,
} from './lib/merger.js';
import { translateBatch } from './lib/translator.js';
import { extract as extractTags } from './lib/formatTags.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const JOBS_DIR = path.join(__dirname, 'jobs');
const UPLOAD_DIR = path.join(JOBS_DIR, '_uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const DEFAULT_MAX_TOKENS = parseInt(process.env.MAX_TOKENS || '2000', 10);
const DEFAULT_MAX_SENTENCES = parseInt(process.env.MAX_SENTENCES || '20', 10);
const PLACEHOLDER = '⏳ çeviri bekleniyor';
const META_FILE = path.join(JOBS_DIR, '_meta.json');
const DEFAULT_FOLDER = 'Sıralanmamış';

function loadMeta() {
  if (!fs.existsSync(META_FILE)) {
    return { folders: [DEFAULT_FOLDER], jobFolders: {} };
  }
  try {
    const data = JSON.parse(fs.readFileSync(META_FILE, 'utf8'));
    if (!Array.isArray(data.folders)) data.folders = [DEFAULT_FOLDER];
    if (!data.folders.includes(DEFAULT_FOLDER)) data.folders.unshift(DEFAULT_FOLDER);
    if (!data.jobFolders || typeof data.jobFolders !== 'object') data.jobFolders = {};
    return data;
  } catch {
    return { folders: [DEFAULT_FOLDER], jobFolders: {} };
  }
}

function saveMeta(meta) {
  fs.writeFileSync(META_FILE, JSON.stringify(meta, null, 2));
}

const app = express();
const upload = multer({ dest: UPLOAD_DIR });

const jobs = new Map();
const processingQueue = [];
let processingNow = null;

function tryStartNext() {
  if (processingNow !== null) return;
  while (processingQueue.length > 0) {
    const next = processingQueue.shift();
    const job = jobs.get(next);
    if (!job) continue;
    processingNow = next;
    job.status = 'processing';
    emit(next, { type: 'started' });
    runJob(next).catch(err => {
      console.error(`Job ${next} failed:`, err);
      job.status = 'error';
      emit(next, { type: 'error', message: err.message });
      for (const sub of job.subscribers) sub.end();
      job.subscribers = [];
    }).finally(() => {
      processingNow = null;
      processingQueue.forEach((qId, idx) => {
        emit(qId, { type: 'queueUpdate', position: idx + 1 });
      });
      tryStartNext();
    });
    return;
  }
}

app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});
app.use(express.static(path.join(__dirname, 'public'), { etag: false, lastModified: false }));
app.use(express.json());

function emit(jobId, event) {
  const job = jobs.get(jobId);
  if (!job) return;
  job.events.push(event);
  for (const sub of job.subscribers) {
    sub.write(`data: ${JSON.stringify(event)}\n\n`);
  }
}

function sanitizeBaseName(name) {
  return name.replace(/\.(srt|vtt)$/i, '').replace(/[\\/:*?"<>|]/g, '_');
}

function loadJobOptions(jobDir) {
  const p = path.join(jobDir, '_options.json');
  if (!fs.existsSync(p)) return {};
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) || {}; }
  catch { return {}; }
}

function saveJobOptions(jobDir, opts) {
  fs.writeFileSync(path.join(jobDir, '_options.json'), JSON.stringify(opts, null, 2));
}

app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Dosya yüklenmedi' });

    const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    const format = detectFormat(originalName);
    const baseName = sanitizeBaseName(originalName);
    const maxTokens = parseInt(req.body.maxTokens || DEFAULT_MAX_TOKENS, 10);
    const maxSentences = parseInt(req.body.maxSentences || DEFAULT_MAX_SENTENCES, 10);
    const correctFirst = req.body.correctFirst === '1' || req.body.correctFirst === 'true';

    const jobId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const jobDir = path.join(JOBS_DIR, jobId);
    fs.mkdirSync(jobDir, { recursive: true });
    saveJobOptions(jobDir, { maxTokens, maxSentences, correctFirst });

    const v1Path = path.join(jobDir, `${baseName}.v1.${format}`);
    fs.copyFileSync(req.file.path, v1Path);
    fs.unlinkSync(req.file.path);

    const content = fs.readFileSync(v1Path, 'utf8');
    const parsed = parse(content, format);

    const groups = mergeIntoSentences(parsed.blocks);
    const tagged = groupsToTagged(groups);

    const v2Path = path.join(jobDir, `${baseName}.v2.txt`);
    fs.writeFileSync(v2Path, serializeTagged(tagged));

    jobs.set(jobId, {
      status: 'pending',
      progress: 0,
      total: tagged.length,
      parsed,
      tagged,
      baseName,
      format,
      jobDir,
      maxTokens,
      maxSentences,
      correctFirst,
      events: [],
      subscribers: [],
      paused: false,
    });

    res.json({
      jobId,
      baseName,
      format,
      blocks: parsed.blocks.length,
      sentences: tagged.length,
      maxTokens,
      maxSentences,
      status: 'pending',
    });
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Load v2c.txt (corrected EN) into a tag → {restored, cleaned, tokens} map.
// Used by translateBatch's correctFirst mode to skip already-corrected items.
function loadV2cCorrections(jobDir, baseName) {
  const map = new Map();
  const v2cPath = path.join(jobDir, `${baseName}.v2c.txt`);
  if (!fs.existsSync(v2cPath)) return map;
  for (const line of fs.readFileSync(v2cPath, 'utf8').split('\n')) {
    const m = line.match(/^\[([0-9][0-9\-]*)\]\s*(.+)$/);
    if (!m) continue;
    const restored = m[2];
    const { clean, tokens } = extractTags(restored);
    map.set(m[1], { tag: m[1], restored, cleaned: clean, tokens });
  }
  return map;
}

async function runJob(jobId) {
  const job = jobs.get(jobId);
  const { parsed, tagged, baseName, format, jobDir, maxTokens, maxSentences } = job;
  const correctFirst = !!job.correctFirst;

  const v2cPath = path.join(jobDir, `${baseName}.v2c.txt`);
  const v3Path = path.join(jobDir, `${baseName}.v3.txt`);
  const v4Path = path.join(jobDir, `${baseName}.v4.txt`);
  const v5Path = path.join(jobDir, `${baseName}.v5.${format}`);
  const statusPath = path.join(jobDir, '_status.json');

  // Resume support: if v3.txt already has partial translations from a previous
  // (interrupted) run, load them and only re-translate the missing ones.
  const existingV3 = new Map();
  if (fs.existsSync(v3Path)) {
    for (const line of fs.readFileSync(v3Path, 'utf8').split('\n')) {
      const m = line.match(/^\[([0-9][0-9\-]*)\]\s*(.+)$/);
      if (m && !m[2].includes('çeviri bekleniyor')) existingV3.set(m[1], m[2]);
    }
  }

  // Preserve batch statuses across resumes
  let batchStatuses = [];
  if (fs.existsSync(statusPath)) {
    try {
      const s = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
      if (Array.isArray(s.batches)) batchStatuses = s.batches;
    } catch {}
  }

  function writeStatusFile() {
    fs.writeFileSync(statusPath, JSON.stringify({
      totalSentences: tagged.length,
      batches: batchStatuses,
    }, null, 2));
  }

  const v3State = tagged.map(t => ({
    tag: t.tag,
    text: existingV3.get(t.tag) || PLACEHOLDER,
    fragments: t.fragments,
  }));

  const blockParts = parsed.blocks.map(() => []);

  // Pre-fill blockParts from already-done sentences (for v4/v5 generation)
  for (const t of tagged) {
    const done = existingV3.get(t.tag);
    if (!done) continue;
    const fragTexts = t.fragments.map(f => f.text);
    const parts = splitByProportion(done, fragTexts);
    for (let j = 0; j < t.fragments.length; j++) {
      const f = t.fragments[j];
      blockParts[f.blockIndex].push({ partIndex: f.partIndex, text: parts[j] || '' });
    }
  }

  // Build the to-translate subset (skip already-translated tags)
  const tagToFullIdx = new Map(tagged.map((t, i) => [t.tag, i]));
  const toTranslate = tagged.filter(t => !existingV3.has(t.tag));
  let doneCount = existingV3.size;
  job.progress = doneCount;

  function buildTranslatedBlocks() {
    return parsed.blocks.map((b, i) => {
      const parts = blockParts[i];
      if (parts.length === 0) return { ...b, text: PLACEHOLDER };
      const sorted = [...parts].sort((a, b) => a.partIndex - b.partIndex);
      const text = sorted.map(p => p.text).filter(t => t).join(' ').trim();
      return { ...b, text: text || PLACEHOLDER };
    });
  }

  function writeAllVersions() {
    fs.writeFileSync(v3Path, serializeTagged(v3State));
    const translatedBlocks = buildTranslatedBlocks();

    const perBlockTagged = translatedBlocks.map((b, i) => ({
      tag: String(i + 1),
      text: b.text,
    }));
    fs.writeFileSync(v4Path, serializeTagged(perBlockTagged));

    fs.writeFileSync(
      v5Path,
      serialize({ ...parsed, blocks: translatedBlocks }, { includeTimestamps: true })
    );
  }

  writeAllVersions();

  const filesPayload = [
    { v: 'v1', ext: format, label: 'v1 (orijinal)' },
    { v: 'v2', ext: 'txt', label: 'v2 (gruplanmış EN)' },
    ...(correctFirst ? [{ v: 'v2c', ext: 'txt', label: 'v2c (düzeltilmiş EN)' }] : []),
    { v: 'v3', ext: 'txt', label: 'v3 (gruplanmış TR)' },
    { v: 'v4', ext: 'txt', label: 'v4 (blok-blok TR)' },
    { v: 'v5', ext: format, label: `v5 (final TR ${format.toUpperCase()})` },
  ];

  emit(jobId, { type: 'filesReady', files: filesPayload });

  if (existingV3.size > 0) {
    emit(jobId, {
      type: 'resumedFrom',
      done: existingV3.size,
      remaining: toTranslate.length,
      total: tagged.length,
    });
  }

  if (toTranslate.length === 0) {
    job.status = 'done';
    emit(jobId, { type: 'done', files: filesPayload });
    for (const sub of job.subscribers) sub.end();
    job.subscribers = [];
    return;
  }

  // v2c lifecycle: load existing corrections, write file each time it's updated
  // Only active when correctFirst is enabled
  const existingCorrections = correctFirst ? loadV2cCorrections(jobDir, baseName) : new Map();
  function writeV2c() {
    // Order entries by appearance in `tagged` array so v2c matches v2 layout
    const lines = tagged
      .filter(t => existingCorrections.has(t.tag))
      .map(t => `[${t.tag}] ${existingCorrections.get(t.tag).restored}`);
    fs.writeFileSync(v2cPath, lines.join('\n') + '\n');
  }
  if (correctFirst && existingCorrections.size > 0) {
    emit(jobId, {
      type: 'v2cResumed',
      corrected: existingCorrections.size,
      total: tagged.length,
    });
  }

  await translateBatch(toTranslate, {
    maxTokens,
    maxSentences,
    correctFirst,
    existingCorrections,
    onBatchCorrected: ev => {
      writeV2c();
      emit(jobId, {
        type: 'batchCorrected',
        batchIndex: ev.batchIndex,
        changes: ev.changes,
        fullyFromExisting: ev.fullyFromExisting,
        correctionFailed: ev.correctionFailed,
      });
    },
    onCorrectionError: ev => {
      emit(jobId, { type: 'correctionError', ...ev });
    },
    shouldWait: async () => {
      if (!job.paused) return;
      emit(jobId, { type: 'paused' });
      while (job.paused) await new Promise(r => setTimeout(r, 400));
      emit(jobId, { type: 'resumed' });
    },
    onBatchStart: ev => emit(jobId, { type: 'batchStart', ...ev }),
    onBatchRetry: ev => emit(jobId, { type: 'batchRetry', ...ev }),
    onBatchFallback: ev => emit(jobId, { type: 'batchFallback', ...ev }),
    onSentenceDone: ev => {
      doneCount++;
      job.progress = doneCount;
      const fullIdx = tagToFullIdx.get(ev.tag);
      const t = v3State[fullIdx];
      t.text = ev.translation;
      const fragTexts = t.fragments.map(f => f.text);
      const parts = splitByProportion(ev.translation, fragTexts);
      for (let j = 0; j < t.fragments.length; j++) {
        const f = t.fragments[j];
        blockParts[f.blockIndex] = blockParts[f.blockIndex].filter(p => p.partIndex !== f.partIndex);
        blockParts[f.blockIndex].push({ partIndex: f.partIndex, text: parts[j] || '' });
      }
      emit(jobId, {
        ...ev,
        type: 'sentenceDone',
        sentenceIndex: fullIdx,
        total: tagged.length,
      });
    },
    onBatchComplete: ev => {
      // Map subset sentence indices → full-tagged indices for retry endpoint
      const fullIndices = ev.sentenceIndices.map(i => tagToFullIdx.get(toTranslate[i].tag));
      const persistedIndex = batchStatuses.length;
      batchStatuses.push({
        index: persistedIndex,
        status: ev.status,
        reason: ev.reason || null,
        sentenceIndices: fullIndices,
      });
      writeStatusFile();
      writeAllVersions();
      emit(jobId, { ...ev, type: 'batchComplete', batchIndex: persistedIndex });
    },
  });

  writeAllVersions();
  job.status = 'done';
  emit(jobId, { type: 'done', files: filesPayload });

  for (const sub of job.subscribers) sub.end();
  job.subscribers = [];
}

app.get('/api/progress/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).end();

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  for (const ev of job.events) {
    res.write(`data: ${JSON.stringify(ev)}\n\n`);
  }

  if (job.status === 'done' || job.status === 'error') {
    return res.end();
  }

  job.subscribers.push(res);
  req.on('close', () => {
    job.subscribers = job.subscribers.filter(s => s !== res);
  });
});

function resolveJobMeta(jobId) {
  const job = jobs.get(jobId);
  if (job) return { baseName: job.baseName, format: job.format, jobDir: job.jobDir };
  const jobDir = path.join(JOBS_DIR, jobId);
  if (!fs.existsSync(jobDir)) return null;
  const files = fs.readdirSync(jobDir);
  const v1File = files.find(f => /\.v1\.(srt|vtt)$/i.test(f));
  if (!v1File) return null;
  const m = v1File.match(/^(.+)\.v1\.(srt|vtt)$/i);
  return { baseName: m[1], format: m[2].toLowerCase(), jobDir };
}

app.get('/api/folders', (req, res) => {
  const meta = loadMeta();
  res.json(meta.folders);
});

app.post('/api/folders', (req, res) => {
  const { name } = req.body || {};
  if (typeof name !== 'string' || name.trim().length === 0) {
    return res.status(400).json({ error: 'Geçersiz isim' });
  }
  const trimmed = name.trim();
  if (trimmed.length > 60) return res.status(400).json({ error: 'İsim çok uzun (maks 60)' });
  const meta = loadMeta();
  if (meta.folders.includes(trimmed)) {
    return res.status(409).json({ error: 'Bu isimde klasör zaten var' });
  }
  meta.folders.push(trimmed);
  saveMeta(meta);
  res.json({ folders: meta.folders });
});

app.put('/api/folders/:name', (req, res) => {
  const oldName = req.params.name;
  const { newName } = req.body || {};
  if (oldName === DEFAULT_FOLDER) {
    return res.status(400).json({ error: 'Varsayılan klasör yeniden adlandırılamaz' });
  }
  if (typeof newName !== 'string' || newName.trim().length === 0) {
    return res.status(400).json({ error: 'Geçersiz isim' });
  }
  const trimmed = newName.trim();
  const meta = loadMeta();
  const idx = meta.folders.indexOf(oldName);
  if (idx === -1) return res.status(404).json({ error: 'Klasör bulunamadı' });
  if (meta.folders.includes(trimmed) && trimmed !== oldName) {
    return res.status(409).json({ error: 'Bu isimde klasör var' });
  }
  meta.folders[idx] = trimmed;
  for (const [jobId, folder] of Object.entries(meta.jobFolders)) {
    if (folder === oldName) meta.jobFolders[jobId] = trimmed;
  }
  saveMeta(meta);
  res.json({ folders: meta.folders });
});

app.post('/api/folders/reorder', (req, res) => {
  const { order } = req.body || {};
  if (!Array.isArray(order)) return res.status(400).json({ error: 'order array gerekli' });
  const meta = loadMeta();
  const known = new Set(meta.folders);
  const filtered = order.filter(n => typeof n === 'string' && known.has(n) && n !== DEFAULT_FOLDER);
  const missing = meta.folders.filter(n => n !== DEFAULT_FOLDER && !filtered.includes(n));
  meta.folders = [DEFAULT_FOLDER, ...filtered, ...missing];
  saveMeta(meta);
  res.json({ ok: true, folders: meta.folders });
});

app.post('/api/folders/bulk-delete', (req, res) => {
  const { folders } = req.body || {};
  if (!Array.isArray(folders) || folders.length === 0) {
    return res.status(400).json({ error: 'folders dizisi gerekli' });
  }
  const meta = loadMeta();
  let deletedFolders = 0;
  let deletedJobs = 0;
  let skippedRunning = 0;

  for (const name of folders) {
    if (typeof name !== 'string') continue;
    if (name === DEFAULT_FOLDER) continue;
    const idx = meta.folders.indexOf(name);
    if (idx === -1) continue;

    const jobIdsInFolder = Object.entries(meta.jobFolders)
      .filter(([, f]) => f === name)
      .map(([jid]) => jid);

    let removeFolder = true;
    for (const jobId of jobIdsInFolder) {
      const job = jobs.get(jobId);
      if (job && job.status === 'processing') {
        skippedRunning++;
        removeFolder = false;
        continue;
      }
      const jobDir = path.join(JOBS_DIR, jobId);
      try {
        if (fs.existsSync(jobDir)) fs.rmSync(jobDir, { recursive: true, force: true });
        jobs.delete(jobId);
        delete meta.jobFolders[jobId];
        deletedJobs++;
      } catch (err) {
        console.error(`Delete failed for ${jobId}:`, err);
      }
    }

    if (removeFolder) {
      meta.folders.splice(idx, 1);
      deletedFolders++;
    }
  }
  saveMeta(meta);
  res.json({ ok: true, deletedFolders, deletedJobs, skippedRunning });
});

app.delete('/api/folders/:name', (req, res) => {
  const name = req.params.name;
  if (name === DEFAULT_FOLDER) {
    return res.status(400).json({ error: 'Varsayılan klasör silinemez' });
  }
  const meta = loadMeta();
  const idx = meta.folders.indexOf(name);
  if (idx === -1) return res.status(404).json({ error: 'Klasör bulunamadı' });
  meta.folders.splice(idx, 1);
  for (const [jobId, folder] of Object.entries(meta.jobFolders)) {
    if (folder === name) delete meta.jobFolders[jobId];
  }
  saveMeta(meta);
  res.json({ folders: meta.folders });
});

app.put('/api/jobs/:jobId/folder', (req, res) => {
  const { jobId } = req.params;
  const { folder } = req.body || {};
  const meta = loadMeta();
  if (typeof folder !== 'string' || !meta.folders.includes(folder)) {
    return res.status(400).json({ error: 'Geçersiz klasör' });
  }
  if (folder === DEFAULT_FOLDER) {
    delete meta.jobFolders[jobId];
  } else {
    meta.jobFolders[jobId] = folder;
  }
  saveMeta(meta);
  res.json({ ok: true });
});

app.get('/api/jobs', (req, res) => {
  const entries = [];
  if (!fs.existsSync(JOBS_DIR)) return res.json(entries);

  const meta = loadMeta();
  const subdirs = fs.readdirSync(JOBS_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory() && d.name !== '_uploads');

  for (const dir of subdirs) {
    const jobMeta = resolveJobMeta(dir.name);
    if (!jobMeta) continue;
    const { baseName, format, jobDir } = jobMeta;
    const files = new Set(fs.readdirSync(jobDir));
    const versions = ['v1', 'v2', 'v2c', 'v3', 'v4', 'v5'].filter(v => {
      const ext = (v === 'v1' || v === 'v5') ? format : 'txt';
      return files.has(`${baseName}.${v}.${ext}`);
    });

    let progress = null;
    const v3Path = path.join(jobDir, `${baseName}.v3.txt`);
    if (fs.existsSync(v3Path)) {
      const v3 = fs.readFileSync(v3Path, 'utf8');
      const total = (v3.match(/^\[/gm) || []).length;
      const waiting = (v3.match(/çeviri bekleniyor/g) || []).length;
      if (total > 0) progress = { total, done: total - waiting };
    }
    const isComplete = progress ? progress.done === progress.total : versions.includes('v5');

    let issues = [];
    const statusPath = path.join(jobDir, '_status.json');
    if (fs.existsSync(statusPath)) {
      try {
        const status = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
        issues = (status.batches || []).filter(b => b.status && b.status !== 'ok').map(b => ({
          batchIndex: b.index,
          status: b.status,
          reason: b.reason || null,
        }));
      } catch {}
    }

    const stat = fs.statSync(jobDir);
    entries.push({
      jobId: dir.name,
      baseName,
      format,
      versions,
      isComplete,
      progress,
      modifiedAt: stat.mtimeMs,
      folder: meta.jobFolders[dir.name] || DEFAULT_FOLDER,
      issues,
    });
  }

  entries.sort((a, b) => b.modifiedAt - a.modifiedAt);
  res.json(entries);
});

app.post('/api/jobs/:jobId/batches/:batchIndex/retry', async (req, res) => {
  try {
    const { jobId } = req.params;
    const batchIdx = parseInt(req.params.batchIndex, 10);
    const jobMeta = resolveJobMeta(jobId);
    if (!jobMeta) return res.status(404).json({ error: 'Job bulunamadı' });
    const { baseName, format, jobDir } = jobMeta;

    const statusPath = path.join(jobDir, '_status.json');
    if (!fs.existsSync(statusPath)) return res.status(404).json({ error: 'Durum dosyası yok' });
    const statusDoc = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
    const batchEntry = (statusDoc.batches || []).find(b => b.index === batchIdx);
    if (!batchEntry) return res.status(404).json({ error: 'Batch bulunamadı' });

    const v1Path = path.join(jobDir, `${baseName}.v1.${format}`);
    const v1Content = fs.readFileSync(v1Path, 'utf8');
    const parsed = parse(v1Content, format);
    const groups = mergeIntoSentences(parsed.blocks);
    const tagged = groupsToTagged(groups);

    const sentenceIndices = batchEntry.sentenceIndices || [];
    const batchTagged = sentenceIndices.map(i => tagged[i]).filter(Boolean);
    if (batchTagged.length === 0) {
      return res.status(400).json({ error: 'Batch içeriği bulunamadı' });
    }

    const v3Path = path.join(jobDir, `${baseName}.v3.txt`);
    const v3Map = new Map();
    if (fs.existsSync(v3Path)) {
      const v3Content = fs.readFileSync(v3Path, 'utf8');
      for (const line of v3Content.split('\n')) {
        const m = line.match(/^\[([0-9][0-9\-]*)\]\s*(.+)$/);
        if (m && !m[2].includes('çeviri bekleniyor')) v3Map.set(m[1], m[2]);
      }
    }

    const jobOpts = loadJobOptions(jobDir);
    const retryCorrectFirst = !!jobOpts.correctFirst;
    const newResults = await translateBatch(batchTagged, {
      maxTokens: 10000,
      maxSentences: 999,
      correctFirst: retryCorrectFirst,
      existingCorrections: retryCorrectFirst ? loadV2cCorrections(jobDir, baseName) : new Map(),
    });

    let newStatus = 'ok';
    for (const r of newResults) {
      v3Map.set(r.tag, r.text);
      if (r.text.startsWith('[ÇEVRİLEMEDİ]')) newStatus = 'error';
    }

    const v3State = tagged.map(t => ({
      tag: t.tag,
      text: v3Map.get(t.tag) || PLACEHOLDER,
      fragments: t.fragments,
    }));
    fs.writeFileSync(v3Path, serializeTagged(v3State));

    const blockPartsAcc = parsed.blocks.map(() => []);
    for (const tg of v3State) {
      if (tg.text === PLACEHOLDER) continue;
      const fragTexts = tg.fragments.map(f => f.text);
      const parts = splitByProportion(tg.text, fragTexts);
      for (let j = 0; j < tg.fragments.length; j++) {
        const f = tg.fragments[j];
        blockPartsAcc[f.blockIndex].push({ partIndex: f.partIndex, text: parts[j] || '' });
      }
    }
    const translatedBlocks = parsed.blocks.map((b, i) => {
      const parts = blockPartsAcc[i];
      if (parts.length === 0) return { ...b, text: PLACEHOLDER };
      const sorted = [...parts].sort((a, b) => a.partIndex - b.partIndex);
      const text = sorted.map(p => p.text).filter(t => t).join(' ').trim();
      return { ...b, text: text || PLACEHOLDER };
    });

    const v4Tagged = translatedBlocks.map((b, i) => ({ tag: String(i + 1), text: b.text }));
    fs.writeFileSync(path.join(jobDir, `${baseName}.v4.txt`), serializeTagged(v4Tagged));
    fs.writeFileSync(
      path.join(jobDir, `${baseName}.v5.${format}`),
      serialize({ ...parsed, blocks: translatedBlocks }, { includeTimestamps: true })
    );

    batchEntry.status = newStatus;
    batchEntry.reason = newStatus === 'ok' ? null : 'retry sonrası hâlâ hata';
    fs.writeFileSync(statusPath, JSON.stringify(statusDoc, null, 2));

    res.json({ ok: true, newStatus });
  } catch (err) {
    console.error('Retry batch failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/download/:jobId/:version', (req, res) => {
  const { jobId, version } = req.params;
  if (!['v1', 'v2', 'v2c', 'v3', 'v4', 'v5'].includes(version)) return res.status(400).send('Bad version');

  const meta = resolveJobMeta(jobId);
  if (!meta) return res.status(404).send('Job not found');

  const ext = (version === 'v1' || version === 'v5') ? meta.format : 'txt';
  const file = path.join(meta.jobDir, `${meta.baseName}.${version}.${ext}`);
  if (!fs.existsSync(file)) return res.status(404).send('File not ready');

  res.download(file);
});

app.post('/api/jobs/bulk-delete', (req, res) => {
  const { jobIds } = req.body || {};
  if (!Array.isArray(jobIds) || jobIds.length === 0) {
    return res.status(400).json({ error: 'Job listesi boş' });
  }
  const meta = loadMeta();
  let deleted = 0;
  for (const jobId of jobIds) {
    if (typeof jobId !== 'string' || jobId.includes('..') || jobId.includes('/') || jobId.includes('\\')) continue;
    if (jobId === '_uploads') continue;
    const jobDir = path.join(JOBS_DIR, jobId);
    if (!fs.existsSync(jobDir)) continue;
    try {
      fs.rmSync(jobDir, { recursive: true, force: true });
      delete meta.jobFolders[jobId];
      jobs.delete(jobId);
      deleted++;
    } catch (err) {
      console.error(`Delete failed for ${jobId}:`, err);
    }
  }
  saveMeta(meta);
  res.json({ ok: true, deleted });
});

app.post('/api/jobs/bulk-download', (req, res) => {
  const { jobIds, version = 'v5' } = req.body || {};
  if (!Array.isArray(jobIds) || jobIds.length === 0) {
    return res.status(400).json({ error: 'Job listesi boş' });
  }
  if (!['v1', 'v2', 'v2c', 'v3', 'v4', 'v5', 'all'].includes(version)) {
    return res.status(400).json({ error: 'Geçersiz sürüm' });
  }

  const zipName = `altyazi-${version}-${Date.now()}.zip`;
  res.attachment(zipName);
  res.setHeader('Content-Type', 'application/zip');

  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.on('error', err => {
    console.error('Zip error:', err);
    try { res.status(500).end(); } catch {}
  });
  archive.pipe(res);

  const usedNames = new Set();
  function uniqueName(name) {
    if (!usedNames.has(name)) { usedNames.add(name); return name; }
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let i = 2;
    while (usedNames.has(`${stem} (${i})${ext}`)) i++;
    const final = `${stem} (${i})${ext}`;
    usedNames.add(final);
    return final;
  }

  const versionsWanted = version === 'all' ? ['v1', 'v2', 'v2c', 'v3', 'v4', 'v5'] : [version];

  for (const jobId of jobIds) {
    if (typeof jobId !== 'string') continue;
    const jm = resolveJobMeta(jobId);
    if (!jm) continue;
    for (const v of versionsWanted) {
      const ext = (v === 'v1' || v === 'v5') ? jm.format : 'txt';
      const file = path.join(jm.jobDir, `${jm.baseName}.${v}.${ext}`);
      if (!fs.existsSync(file)) continue;
      const entryName = uniqueName(`${jm.baseName}.${v}.${ext}`);
      archive.file(file, { name: entryName });
    }
  }

  archive.finalize();
});

app.post('/api/jobs/:jobId/start', (req, res) => {
  const { jobId } = req.params;
  const job = jobs.get(jobId);
  if (!job) return res.status(404).json({ error: 'Job bulunamadı' });
  if (job.status !== 'pending') {
    return res.status(400).json({ error: `Iş durumu: ${job.status}` });
  }
  job.status = 'queued';
  processingQueue.push(jobId);
  const position = processingQueue.length;
  emit(jobId, { type: 'queued', position });
  tryStartNext();
  res.json({ ok: true, position });
});

app.post('/api/jobs/:jobId/cancel-pending', (req, res) => {
  const { jobId } = req.params;
  const job = jobs.get(jobId);
  if (!job) return res.status(404).json({ error: 'Job bulunamadı' });
  if (job.status !== 'pending' && job.status !== 'queued') {
    return res.status(400).json({ error: 'Sadece beklemedeki işler iptal edilebilir' });
  }
  const qIdx = processingQueue.indexOf(jobId);
  if (qIdx !== -1) processingQueue.splice(qIdx, 1);
  const jobDir = path.join(JOBS_DIR, jobId);
  if (fs.existsSync(jobDir)) {
    try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch {}
  }
  for (const sub of job.subscribers) { try { sub.end(); } catch {} }
  jobs.delete(jobId);
  const meta = loadMeta();
  delete meta.jobFolders[jobId];
  saveMeta(meta);
  processingQueue.forEach((qId, idx) => {
    emit(qId, { type: 'queueUpdate', position: idx + 1 });
  });
  res.json({ ok: true });
});

app.get('/api/queue', (req, res) => {
  const all = [];
  for (const [jobId, job] of jobs.entries()) {
    if (!['pending', 'queued', 'processing'].includes(job.status)) continue;
    let position = null;
    if (job.status === 'queued') position = processingQueue.indexOf(jobId) + 1;
    all.push({
      jobId,
      baseName: job.baseName,
      format: job.format,
      blocks: job.parsed?.blocks?.length || 0,
      sentences: job.tagged?.length || 0,
      maxTokens: job.maxTokens,
      maxSentences: job.maxSentences,
      resumed: !!job.resumed,
      doneSoFar: job.doneSoFar || 0,
      status: job.status,
      position,
      progress: job.progress || 0,
    });
  }
  // Sort: processing → queued (by position) → pending (upload order)
  const rank = { processing: 0, queued: 1, pending: 2 };
  all.sort((a, b) => {
    if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
    if (a.status === 'queued') return a.position - b.position;
    return 0;
  });
  res.json({ jobs: all });
});

app.get('/api/jobs/running-state', (req, res) => {
  let running = 0;
  let paused = 0;
  for (const job of jobs.values()) {
    if (job.status === 'processing') {
      running++;
      if (job.paused) paused++;
    }
  }
  res.json({ running, paused, allPaused: running > 0 && running === paused });
});

app.post('/api/jobs/pause-all', (req, res) => {
  let count = 0;
  for (const job of jobs.values()) {
    if (job.status === 'processing' && !job.paused) {
      job.paused = true;
      count++;
    }
  }
  res.json({ ok: true, paused: count });
});

app.post('/api/jobs/resume-all', (req, res) => {
  let count = 0;
  for (const job of jobs.values()) {
    if (job.status === 'processing' && job.paused) {
      job.paused = false;
      count++;
    }
  }
  res.json({ ok: true, resumed: count });
});

function safeJobId(jobId) {
  return typeof jobId === 'string' && jobId.length > 0
    && !jobId.includes('..') && !jobId.includes('/') && !jobId.includes('\\')
    && jobId !== '_uploads';
}

app.post('/api/jobs/download-all', (req, res) => {
  const meta = loadMeta();
  if (!fs.existsSync(JOBS_DIR)) return res.status(404).json({ error: 'Geçmiş yok' });
  const subdirs = fs.readdirSync(JOBS_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory() && d.name !== '_uploads');

  const entries = [];
  for (const dir of subdirs) {
    const jm = resolveJobMeta(dir.name);
    if (!jm) continue;
    const v5 = path.join(jm.jobDir, `${jm.baseName}.v5.${jm.format}`);
    if (!fs.existsSync(v5)) continue;
    const folder = meta.jobFolders[dir.name] || DEFAULT_FOLDER;
    entries.push({ file: v5, folder, name: `${jm.baseName}.v5.${jm.format}` });
  }
  if (entries.length === 0) return res.status(404).json({ error: 'İndirilecek v5 dosyası yok' });

  const zipName = `tum-v5-${Date.now()}.zip`;
  res.attachment(zipName);
  res.setHeader('Content-Type', 'application/zip');

  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.on('error', err => {
    console.error('Zip error:', err);
    try { res.status(500).end(); } catch {}
  });
  archive.pipe(res);

  const usedByFolder = new Map();
  function uniqueIn(folder, name) {
    if (!usedByFolder.has(folder)) usedByFolder.set(folder, new Set());
    const used = usedByFolder.get(folder);
    if (!used.has(name)) { used.add(name); return name; }
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let i = 2;
    while (used.has(`${stem} (${i})${ext}`)) i++;
    const final = `${stem} (${i})${ext}`;
    used.add(final);
    return final;
  }

  for (const e of entries) {
    const safeName = uniqueIn(e.folder, e.name);
    archive.file(e.file, { name: `${e.folder}/${safeName}` });
  }
  archive.finalize();
});

app.post('/api/jobs/delete-all', (req, res) => {
  if (!fs.existsSync(JOBS_DIR)) return res.json({ ok: true, deleted: 0 });
  const subdirs = fs.readdirSync(JOBS_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory() && d.name !== '_uploads');

  let deleted = 0;
  let skipped = 0;
  for (const dir of subdirs) {
    if (!safeJobId(dir.name)) continue;
    const job = jobs.get(dir.name);
    if (job && job.status === 'processing') { skipped++; continue; }
    const jobDir = path.join(JOBS_DIR, dir.name);
    try {
      fs.rmSync(jobDir, { recursive: true, force: true });
      jobs.delete(dir.name);
      deleted++;
    } catch (err) {
      console.error(`Delete failed for ${dir.name}:`, err);
    }
  }
  const meta = loadMeta();
  meta.jobFolders = {};
  saveMeta(meta);
  res.json({ ok: true, deleted, skipped });
});

function scanAndResumeJobs() {
  if (!fs.existsSync(JOBS_DIR)) return;
  const subdirs = fs.readdirSync(JOBS_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory() && d.name !== '_uploads');

  let restored = 0;
  for (const dir of subdirs) {
    const jobId = dir.name;
    const jm = resolveJobMeta(jobId);
    if (!jm) continue;
    const { baseName, format, jobDir } = jm;

    const v1Path = path.join(jobDir, `${baseName}.v1.${format}`);
    if (!fs.existsSync(v1Path)) continue;

    const v3Path = path.join(jobDir, `${baseName}.v3.txt`);
    let doneSoFar = 0;
    let totalSeen = 0;
    if (fs.existsSync(v3Path)) {
      const v3 = fs.readFileSync(v3Path, 'utf8');
      for (const line of v3.split('\n')) {
        const m = line.match(/^\[([0-9][0-9\-]*)\]\s*(.+)$/);
        if (!m) continue;
        totalSeen++;
        if (!m[2].includes('çeviri bekleniyor')) doneSoFar++;
      }
      // Skip if fully complete
      if (totalSeen > 0 && doneSoFar === totalSeen) continue;
    }

    try {
      const content = fs.readFileSync(v1Path, 'utf8');
      const parsed = parse(content, format);
      const groups = mergeIntoSentences(parsed.blocks);
      const tagged = groupsToTagged(groups);

      const jobOpts = loadJobOptions(jobDir);
      jobs.set(jobId, {
        status: 'pending',
        progress: doneSoFar,
        total: tagged.length,
        parsed,
        tagged,
        baseName,
        format,
        jobDir,
        maxTokens: jobOpts.maxTokens ?? DEFAULT_MAX_TOKENS,
        maxSentences: jobOpts.maxSentences ?? DEFAULT_MAX_SENTENCES,
        correctFirst: !!jobOpts.correctFirst,
        events: [],
        subscribers: [],
        paused: false,
        resumed: true,
        doneSoFar,
      });
      restored++;
    } catch (err) {
      console.error(`Resume failed for ${jobId}:`, err.message);
    }
  }
  if (restored > 0) {
    console.log(`Restored ${restored} interrupted job(s) as pending`);
  }
}

scanAndResumeJobs();

const PORT = process.env.PORT || 3737;
app.listen(PORT, () => {
  console.log(`SRT/VTT çevirmen: http://localhost:${PORT}`);
});
