export function cleanError(error: unknown): string {
  let message = error instanceof Error ? error.message : String(error ?? '');
  message = message.replace(/^Error invoking remote method '[^']+':\s*/i, '');
  message = message.replace(/^(Uncaught )?Error:\s*/i, '');
  message = message.trim();
  return message || 'Something went wrong.';
}
