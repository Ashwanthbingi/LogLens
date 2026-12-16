import type { StackFrame } from '@loglens/contracts';

const javaFramePattern = /^at\s+([\w.$<>-]+)\(([^():]+\.java):(\d+)\)$/;

export function parseStackFrame(value: string): StackFrame {
  const raw = value.trim();
  const match = raw.match(javaFramePattern);
  if (!match) {
    return {
      raw,
      className: null,
      methodName: null,
      fileName: null,
      lineNumber: null,
    };
  }

  const [, qualifiedMethod, fileName, lineNumberText] = match;
  if (qualifiedMethod === undefined || fileName === undefined || lineNumberText === undefined) {
    return { raw, className: null, methodName: null, fileName: null, lineNumber: null };
  }

  const separator = qualifiedMethod.lastIndexOf('.');
  if (separator <= 0 || separator === qualifiedMethod.length - 1) {
    return { raw, className: null, methodName: null, fileName: null, lineNumber: null };
  }
  const lineNumber = Number(lineNumberText);
  if (!Number.isSafeInteger(lineNumber) || lineNumber <= 0) {
    return { raw, className: null, methodName: null, fileName: null, lineNumber: null };
  }

  return {
    raw,
    className: qualifiedMethod.slice(0, separator),
    methodName: qualifiedMethod.slice(separator + 1),
    fileName,
    lineNumber,
  };
}
