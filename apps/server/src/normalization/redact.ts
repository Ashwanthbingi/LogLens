const redactionPatterns = [
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\bAKIA[0-9A-Z]{16}\b/gi,
  /\bsk-[A-Za-z0-9_-]+\b/gi,
  /["']?\b(password|token|secret|api[_-]?key)\b["']?(\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi,
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
];

export interface RedactedText {
  value: string;
  redacted: boolean;
}

export function redactText(input: string): RedactedText {
  let value = input;
  for (const pattern of redactionPatterns) {
    value = value.replace(pattern, '[REDACTED]');
  }
  return { value, redacted: value !== input };
}
