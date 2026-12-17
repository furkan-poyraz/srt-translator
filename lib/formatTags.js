const PATTERNS = [
  /<[^>]+>/g,
  /\{[^}]*\}/g,
  /♪/g,
];

export function extract(text) {
  const tokens = [];
  let counter = 0;
  let clean = text;

  for (const re of PATTERNS) {
    clean = clean.replace(re, (match) => {
      const placeholder = `⟪${counter}⟫`;
      tokens.push({ index: counter, placeholder, original: match });
      counter++;
      return placeholder;
    });
  }

  return { clean, tokens };
}

export function restore(translatedText, tokens) {
  if (!tokens || tokens.length === 0) return translatedText;

  let restored = translatedText;
  for (const { placeholder, original } of tokens) {
    if (restored.includes(placeholder)) {
      restored = restored.replace(placeholder, original);
    } else {
      restored = restored + original;
    }
  }
  return restored;
}

export function hasFormatTags(text) {
  return PATTERNS.some(re => { re.lastIndex = 0; return re.test(text); });
}
