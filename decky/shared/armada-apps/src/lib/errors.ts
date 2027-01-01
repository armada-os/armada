// The last line of a Python traceback without its exception class: "Close ES-DE, then try again."
const pythonMessage = (traceback: string): string => {
  const last = traceback.trim().split("\n").pop() ?? "";
  return last.replace(/^[A-Za-z_][\w.]*(Error|Exception): /, "").trim();
};

// String(error) would lead with Decky's name for it, Python RuntimeError.
// Newer Decky rejects with a PyError whose message is empty and whose
// pythonTraceback ends with the exception.
export const errorText = (error: unknown): string => {
  const traceback = (error as { pythonTraceback?: unknown } | null)?.pythonTraceback;
  if (typeof traceback === "string" && pythonMessage(traceback)) return pythonMessage(traceback);
  if (error instanceof Error) return error.message || String(error);
  if (typeof error === "string") return error;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" && message ? message : String(error);
};
