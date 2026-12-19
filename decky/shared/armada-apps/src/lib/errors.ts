// String(error) would lead with Decky's name for it, Python RuntimeError.
export const errorText = (error: unknown): string => {
  if (error instanceof Error) return error.message || String(error);
  if (typeof error === "string") return error;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" && message ? message : String(error);
};
