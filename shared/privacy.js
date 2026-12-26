/**
 * Hub-compatible email mask: first character + exactly three asterisks +
 * last character + domain (a***b@example.com).
 */
export function maskEmail(email) {
  const value = String(email || '');
  const at = value.indexOf('@');
  if (at <= 0) return value;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (!local || !domain || local.includes('*')) return value;
  if (local.length === 1) return `${local}***@${domain}`;
  if (local.length === 2) return `${local[0]}***${local[1]}@${domain}`;
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}
