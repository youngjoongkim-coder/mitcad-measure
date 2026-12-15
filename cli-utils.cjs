function parseJsonOutput(text, label) {
  try {
    return JSON.parse(text);
  } catch {}
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index--) {
    try {
      return JSON.parse(lines[index]);
    } catch {}
  }
  throw new Error(`${label} did not return valid JSON.`);
}

module.exports = { parseJsonOutput };
