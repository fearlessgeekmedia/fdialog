// Result formatting. env is POSIX-shell-safe, bash supports arrays and JSON
// preserves booleans/numbers.

function scalar(value) {
  if (value === true) return 'true';
  if (value === false) return 'false';
  if (value === null || value === undefined) return '';
  return String(value);
}

export function envQuote(value, sep = '\n') {
  const text = Array.isArray(value) ? value.map(scalar).join(sep) : scalar(value);
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

export function bashQuote(value) {
  return `'${scalar(value).replace(/'/g, `'\\''`)}'`;
}

export function formatValues(values, format, sep = '\n') {
  const keys = Object.keys(values);
  if (format === 'json') return JSON.stringify(values);
  if (format === 'bash') {
    return keys
      .map((key) => {
        const value = values[key];
        if (Array.isArray(value)) {
          return `${key}=(${value.map(bashQuote).join(' ')})`;
        }
        return `${key}=${bashQuote(value)}`;
      })
      .join('\n');
  }
  return keys.map((key) => `${key}=${envQuote(values[key], sep)}`).join('\n');
}
