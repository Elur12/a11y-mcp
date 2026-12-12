// Limit what crosses the IPC boundary. Arbitrary natural language may still be sensitive.
export function redact(text: string) {
  return text
    .replace(/https?:\/\/[^\s]+/gi, "[URL]")
    .replace(
      /\b(bearer\s+|(?:access[_-]?token|password|api[_-]?key|secret|token)\s*[:=]\s*)\S+/gi,
      "[скрыто]",
    )
    .replace(/\b[a-z0-9_-]{32,}\b/gi, "[скрыто]");
}
