class PennySseParseError extends Error {
  constructor(message, { frame = '', cause = null } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'PennySseParseError';
    this.code = 'malformed_stream_event';
    this.retryable = true;
    this.frame = String(frame || '').slice(0, 1000);
  }
}

function parseSseFrame(frameText = '') {
  const normalized = String(frameText || '').replace(/\r\n/g, '\n');
  let event = 'message';
  let id = '';
  const dataLines = [];
  for (const line of normalized.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    const separator = line.indexOf(':');
    const field = separator === -1 ? line : line.slice(0, separator);
    let value = separator === -1 ? '' : line.slice(separator + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value || 'message';
    else if (field === 'data') dataLines.push(value);
    else if (field === 'id') id = value;
  }
  if (!dataLines.length) return null;
  const rawData = dataLines.join('\n');
  let data;
  try {
    data = JSON.parse(rawData);
  } catch (error) {
    throw new PennySseParseError('Penny stream event contained malformed JSON.', { frame: normalized, cause: error });
  }
  return { event, id, data };
}

function createPennySseParser({ onEvent = null } = {}) {
  let buffer = '';
  let terminalEvent = '';
  let lastEventIndex = 0;
  let failed = false;

  function accept(parsed) {
    if (!parsed) return null;
    const terminal = ['done', 'error', 'cancelled'].includes(parsed.event);
    if (terminalEvent) return null;
    const eventIndex = Number(parsed.data?.eventIndex || 0);
    if (eventIndex && eventIndex <= lastEventIndex) return null;
    if (eventIndex) lastEventIndex = eventIndex;
    if (terminal) terminalEvent = parsed.event;
    onEvent?.(parsed);
    return parsed;
  }

  function pump(final = false) {
    if (failed) return [];
    const emitted = [];
    const normalized = buffer.replace(/\r\n/g, '\n');
    let start = 0;
    let separator;
    try {
      while ((separator = normalized.indexOf('\n\n', start)) !== -1) {
        const parsed = accept(parseSseFrame(normalized.slice(start, separator)));
        if (parsed) emitted.push(parsed);
        start = separator + 2;
      }
      buffer = normalized.slice(start);
      if (final && buffer.trim()) {
        const parsed = accept(parseSseFrame(buffer));
        if (parsed) emitted.push(parsed);
        buffer = '';
      }
      return emitted;
    } catch (error) {
      failed = true;
      buffer = '';
      throw error;
    }
  }

  return {
    push(chunk = '') {
      if (failed) throw new PennySseParseError('Penny stream parser is already in a failed state.');
      buffer += String(chunk || '');
      return pump(false);
    },
    finish() {
      return pump(true);
    },
    snapshot() {
      return { bufferedChars: buffer.length, terminalEvent, lastEventIndex, failed };
    },
  };
}

module.exports = {
  PennySseParseError,
  createPennySseParser,
  parseSseFrame,
};
