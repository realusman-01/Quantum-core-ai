// Preserve the exact character boundary. Do not trim: continuation can start
// inside code, a sentence, or a word. Match long exact overlaps only (short
// ordinary repeated words must remain intact).
export function dedupeChatContinuation(previous, next) {
  if (!previous || !next) return next;
  if (previous.length >= 12 && next.startsWith(previous)) return next.slice(previous.length);
  if (previous.startsWith(next) && next.length >= 12) return '';
  const max = Math.min(previous.length, next.length, 12000);
  for (let size = max; size >= 12; size--) {
    if (previous.endsWith(next.slice(0, size))) return next.slice(size);
  }
  return next;
}
