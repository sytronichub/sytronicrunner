import { Gamepad2, Info, Package, Play } from 'lucide-react';

export function ActivityIcon({ kind, size = 14 }: { kind: string; size?: number }) {
  if (kind === 'profile') return <Gamepad2 size={size} strokeWidth={1.8} />;
  if (kind === 'mod') return <Package size={size} strokeWidth={1.8} />;
  if (kind === 'launch') return <Play size={size} strokeWidth={1.8} />;
  return <Info size={size} strokeWidth={1.8} />;
}
