type PythonError = Error & { pythonTraceback?: string | null };

// Decky leaves the message empty. The reason is the first unindented line after
// the last traceback's header; chained exceptions have several.
export function withReason(error: unknown) {
  const failure = error as PythonError | undefined;
  const traceback = failure?.pythonTraceback?.split("Traceback (most recent call last):").pop();
  const reason = failure?.message || traceback?.match(/^[\w.]+: ([\s\S]+)/m)?.[1].trim();
  if (failure?.pythonTraceback && reason) {
    failure.name = "";
    failure.message = reason;
  }
  return error;
}
