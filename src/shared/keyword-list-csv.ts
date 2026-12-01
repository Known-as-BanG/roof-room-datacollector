export const parseKeywordListCsv = (
  bytes: Uint8Array,
): string[] => {
  let text: string;

  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('Keyword list CSV must be valid UTF-8.');
  }

  if (text.startsWith('\uFEFF')) text = text.slice(1);
  if (text.length === 0) throw new Error('Keyword list CSV is empty.');

  const keywords: string[] = [];
  let cell = '';
  let inQuotes = false;
  let closedQuote = false;
  let recordStarted = false;
  let headerRead = false;
  let index = 0;

  const finishRecord = () => {
    const value = cell.trim();
    if (!headerRead) {
      if (value !== 'Keyword') {
        throw new Error('Keyword list CSV must have a single "Keyword" header.');
      }
      headerRead = true;
    } else {
      if (value.length === 0) throw new Error('Keyword list CSV contains an empty keyword.');
      keywords.push(value);
    }
    cell = '';
    closedQuote = false;
    recordStarted = false;
  };

  while (index < text.length) {
    const character = text[index];

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        closedQuote = true;
      } else if (character === '\r' || character === '\n') {
        throw new Error('Keyword list CSV keywords cannot contain line breaks.');
      } else {
        cell += character;
      }
      index += 1;
      continue;
    }

    if (closedQuote) {
      if (character === '\r' || character === '\n') {
        finishRecord();
        if (character === '\r' && text[index + 1] === '\n') index += 1;
      } else {
        throw new Error('Keyword list CSV contains malformed quoted data.');
      }
      index += 1;
      continue;
    }

    if (character === ',') {
      throw new Error('Keyword list CSV must contain exactly one column.');
    }
    if (character === '"') {
      if (cell.length > 0) throw new Error('Keyword list CSV contains malformed quoted data.');
      inQuotes = true;
      recordStarted = true;
      index += 1;
      continue;
    }
    if (character === '\r' || character === '\n') {
      finishRecord();
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      index += 1;
      continue;
    }

    cell += character;
    recordStarted = true;
    index += 1;
  }

  if (inQuotes) throw new Error('Keyword list CSV contains an unclosed quoted value.');
  if (cell.length > 0 || recordStarted || closedQuote) finishRecord();
  if (!headerRead) throw new Error('Keyword list CSV must have a single "Keyword" header.');
  if (keywords.length === 0) throw new Error('Keyword list CSV has no keywords.');

  const seen = new Set<string>();
  for (const keyword of keywords) {
    const normalized = keyword.toLocaleLowerCase('en-US');
    if (seen.has(normalized)) throw new Error(`Keyword list CSV contains a duplicate keyword: "${keyword}".`);
    seen.add(normalized);
  }

  return keywords;
};
