export function formatBytes(bytes: number | null | undefined, locale = 'en-US'): string {
  if (bytes === null || bytes === undefined || Number.isNaN(Number(bytes))) return '—';
  const value = Number(bytes);
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toLocaleString(locale, { maximumFractionDigits: 1 })} KB`;
  if (value < 1024 * 1024 * 1024) {
    return `${(value / 1024 / 1024).toLocaleString(locale, { maximumFractionDigits: 1 })} MB`;
  }
  return `${(value / 1024 / 1024 / 1024).toLocaleString(locale, { maximumFractionDigits: 1 })} GB`;
}

export function formatDate(
  iso: string | null | undefined,
  style: 'short' | 'medium' | 'long' = 'medium',
  locale = 'en-US',
): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  if (style === 'short') return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(date);
  if (style === 'long') {
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
  }
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function dayLabel(iso: string, locale = 'en-US'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const startOf = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(date)) / 86_400_000);
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (diff === 0) return relative.format(0, 'day').toLocaleUpperCase(locale);
  if (diff === 1) return relative.format(-1, 'day').toLocaleUpperCase(locale);
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  })
    .format(date)
    .toLocaleUpperCase(locale);
}

export function formatClock(iso: string, locale = 'en-US'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(date);
}

export function relativeTime(iso: string | null | undefined, locale = 'en-US'): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (seconds < 45) return relative.format(0, 'second');
  if (seconds < 3600) return relative.format(-Math.floor(seconds / 60), 'minute');
  if (seconds < 86_400) return relative.format(-Math.floor(seconds / 3600), 'hour');
  if (seconds < 7 * 86_400) return relative.format(-Math.floor(seconds / 86_400), 'day');
  return formatDate(iso, 'short', locale);
}

export function tailPath(value: string, max = 56): string {
  if (!value) return '—';
  if (value.length <= max) return value;
  const keep = Math.max(12, max - 1);
  return `…${value.slice(-keep)}`;
}

export function basename(value: string): string {
  return value.split(/[\\/]/).filter(Boolean).pop() || value;
}

export function dirname(value: string): string {
  const index = Math.max(value.lastIndexOf('\\'), value.lastIndexOf('/'));
  return index > 0 ? value.slice(0, index) : value;
}

export function joinPath(dir: string, name: string): string {
  const separator = dir.includes('\\') ? '\\' : '/';
  return `${dir.replace(/[\\/]+$/, '')}${separator}${name}`;
}
