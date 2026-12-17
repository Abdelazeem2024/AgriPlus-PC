/** Refuse to close for an update unless there is no draft and the write queue drained. */
export async function prepareUpdateFlush(isDraftOpen: () => boolean, lock: (value: boolean) => void,
  flush: () => Promise<{ success: boolean; drained?: boolean }>): Promise<boolean> {
  if (isDraftOpen()) return false;
  lock(true);
  try {
    const result = await flush();
    if (result.success === true && result.drained === true && !isDraftOpen()) return true;
  } catch { /* fail closed */ }
  lock(false);
  return false;
}
