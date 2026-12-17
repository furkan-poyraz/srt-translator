export function detectFormat(filename) {
  return filename.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt';
}

export function parse(content, format) {
  content = content.replace(/\r\n/g, '\n').replace(/^﻿/, '');
  let header = '';
  const rawBlocks = content.trim().split(/\n\n+/);

  if (format === 'vtt' && rawBlocks[0] && rawBlocks[0].startsWith('WEBVTT')) {
    header = rawBlocks.shift();
  }

  const blocks = [];
  let autoId = 1;

  for (const rb of rawBlocks) {
    const lines = rb.split('\n');
    let idx = 0;
    let id;

    if (lines[idx] && !lines[idx].includes('-->')) {
      id = lines[idx].trim();
      idx++;
    } else {
      id = String(autoId);
    }

    if (idx >= lines.length || !lines[idx] || !lines[idx].includes('-->')) {
      continue;
    }

    const timestamp = lines[idx];
    idx++;
    const text = lines.slice(idx).join('\n').trim();

    blocks.push({ id, timestamp, text });
    autoId++;
  }

  return { header, blocks, format };
}

export function serialize({ header, blocks, format }, { includeTimestamps = true } = {}) {
  const cueText = blocks.map(b => {
    if (includeTimestamps) {
      return `${b.id}\n${b.timestamp}\n${b.text}`;
    }
    return `${b.id}\n${b.text}`;
  }).join('\n\n');

  if (header) {
    return `${header}\n\n${cueText}\n`;
  }
  return cueText + '\n';
}
