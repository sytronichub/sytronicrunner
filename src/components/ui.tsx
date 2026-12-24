import { useContext, useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { LoaderCircle, X } from 'lucide-react';
import { AppContext } from '../app-context';
import type { GameProfile } from '../types';

const ART_BACKGROUNDS: Record<string, string> = {
  sample: '#25303A',
  jade: '#5C8B79',
  indigo: '#5D668E',
  ember: '#AE5D43',
  tide: '#477785',
  graphite: '#62696E',
  dusk: '#5A6583',
  petal: '#9D655B',
  mint: '#4B817B',
  sand: '#AE8853',
  slate: '#59636F',
};

const CREAM = 'rgba(242, 236, 220, 0.86)';
const CREAM_SOFT = 'rgba(242, 236, 220, 0.42)';
const INK = 'rgba(18, 22, 25, 0.38)';
const INK_SOFT = 'rgba(18, 22, 25, 0.22)';

const ARTWORK: Record<string, ReactNode> = {
  sample: (
    <>
      <circle cx="89" cy="25" r="22" fill={CREAM} />
      <rect x="0" y="0" width="120" height="80" fill="rgba(14,18,22,0.22)" />
      <path d="M0 80V63L42 41L74 59L101 47L120 56V80Z" fill="#141C22" />
      <path d="M42 41L74 59L64 64L42 51L18 64L0 57V63Z" fill={CREAM_SOFT} />
      <rect x="16" y="16" width="2" height="29" fill={CREAM} />
      <rect x="16" y="16" width="22" height="2" fill={CREAM} />
      <rect x="70" y="67" width="34" height="2" fill={CREAM} />
      <rect x="70" y="67" width="8" height="2" fill="#EF5B25" />
    </>
  ),
  jade: (
    <>
      <circle cx="82" cy="25" r="17" fill={CREAM} />
      <path d="M0 80V60L28 47L55 61L82 45L120 63V80Z" fill={INK} />
      <path d="M0 69L30 56L56 69L84 54L120 72" fill="none" stroke={CREAM_SOFT} strokeWidth="1" />
      <rect x="15" y="14" width="26" height="2" fill={CREAM_SOFT} />
      <rect x="15" y="20" width="15" height="2" fill={CREAM_SOFT} />
    </>
  ),
  indigo: (
    <>
      <circle cx="75" cy="26" r="16" fill={CREAM} />
      <circle cx="22" cy="20" r="1.6" fill={CREAM} />
      <circle cx="35" cy="37" r="1" fill={CREAM_SOFT} />
      <circle cx="101" cy="17" r="1.2" fill={CREAM_SOFT} />
      <circle cx="55" cy="12" r="1" fill={CREAM_SOFT} />
      <path d="M0 80L42 40L76 80Z" fill={INK} />
      <path d="M52 80L86 46L120 80Z" fill={INK_SOFT} />
      <path d="M42 40L42 80M86 46L86 80" stroke={CREAM_SOFT} strokeWidth="1" />
    </>
  ),
  ember: (
    <>
      <path d="M0 80V32L38 0H120V48L82 80Z" fill={INK_SOFT} />
      <rect x="82" y="15" width="23" height="23" fill={CREAM} transform="rotate(12 93 26)" />
      <rect x="13" y="50" width="36" height="2" fill={CREAM} />
      <rect x="13" y="56" width="20" height="2" fill={CREAM_SOFT} />
      <circle cx="22" cy="22" r="6" fill={CREAM_SOFT} />
    </>
  ),
  tide: (
    <>
      <path d="M59 80A28 28 0 0 1 115 52" fill="none" stroke={CREAM} strokeWidth="3" />
      <path d="M70 80A17 17 0 0 1 104 63" fill="none" stroke={CREAM_SOFT} strokeWidth="2" />
      <circle cx="22" cy="23" r="9" fill={CREAM} />
      <path d="M14 52H48M14 59H36" stroke={CREAM_SOFT} strokeWidth="2" />
    </>
  ),
  graphite: (
    <>
      <rect x="22" y="43" width="10" height="26" fill={CREAM} />
      <rect x="37" y="29" width="10" height="40" fill={CREAM_SOFT} />
      <rect x="52" y="18" width="10" height="51" fill={CREAM} />
      <path d="M72 69H104M72 61H90M72 53H82" stroke={CREAM_SOFT} strokeWidth="2" />
      <circle cx="93" cy="27" r="12" fill="none" stroke={CREAM} strokeWidth="2" />
    </>
  ),
  dusk: (
    <>
      <circle cx="85" cy="26" r="17" fill={CREAM} />
      <rect x="18" y="30" width="14" height="37" fill={INK} />
      <path d="M24 12V73" stroke={CREAM_SOFT} strokeWidth="1" />
      <path d="M46 74H102" stroke={CREAM} strokeWidth="2" />
      <path d="M60 68L79 47" stroke={CREAM_SOFT} strokeWidth="2" />
    </>
  ),
  petal: (
    <>
      <ellipse cx="67" cy="40" rx="35" ry="13" fill={CREAM_SOFT} transform="rotate(-28 67 40)" />
      <ellipse cx="67" cy="40" rx="35" ry="13" fill="none" stroke={CREAM} strokeWidth="1.4" transform="rotate(28 67 40)" />
      <circle cx="67" cy="40" r="7" fill={INK} />
      <path d="M16 75H91" stroke={CREAM_SOFT} strokeWidth="2" />
      <circle cx="22" cy="21" r="2" fill={CREAM} />
    </>
  ),
  mint: (
    <>
      <circle cx="35" cy="80" r="42" fill="none" stroke={CREAM} strokeWidth="2" />
      <circle cx="35" cy="80" r="29" fill="none" stroke={CREAM_SOFT} strokeWidth="2" />
      <circle cx="35" cy="80" r="15" fill={INK_SOFT} />
      <path d="M80 18H103M80 26H94M80 34H88" stroke={CREAM} strokeWidth="2" />
      <circle cx="92" cy="57" r="4" fill={CREAM} />
    </>
  ),
  sand: (
    <>
      <rect x="76" y="20" width="28" height="28" fill={CREAM_SOFT} transform="rotate(28 90 34)" />
      <path d="M76 20L104 48M104 20L76 48" stroke={CREAM} strokeWidth="1" transform="rotate(28 90 34)" />
      <path d="M15 55H47M15 63H66M15 71H33" stroke={CREAM} strokeWidth="2" />
      <circle cx="23" cy="21" r="5" fill={CREAM} />
    </>
  ),
  slate: (
    <>
      <rect x="14" y="16" width="24" height="46" fill={CREAM_SOFT} />
      <rect x="42" y="29" width="24" height="33" fill={INK} />
      <rect x="70" y="11" width="24" height="51" fill={CREAM_SOFT} />
      <path d="M14 64H94" stroke={CREAM} strokeWidth="2" />
      <path d="M14 22H27M70 18H83" stroke={INK} strokeWidth="2" />
    </>
  ),
};

interface ArtTileProps {
  art: string;
  accent?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'fill';
  className?: string;
  title?: string;
}

export function ArtTile({ art, accent, size = 'md', className = '', title }: ArtTileProps) {
  const key = ARTWORK[art] ? art : 'graphite';
  const background = key === 'sample' ? ART_BACKGROUNDS.sample : accent || ART_BACKGROUNDS[key] || '#62696E';
  return (
    <div
      className={`art-tile art-tile--${size} ${className}`}
      style={{ backgroundColor: background } as CSSProperties}
      title={title}
      aria-hidden={title ? undefined : true}
    >
      <svg viewBox="0 0 120 80" preserveAspectRatio="xMidYMid slice">
        {ARTWORK[key]}
      </svg>
    </div>
  );
}

/**
 * A profile's own game icon when one was extracted from its executable;
 * otherwise the original generated geometric tile remains as a fallback.
 */
export function ProfileIcon({
  profile,
  size = 'xs',
  className = '',
}: {
  profile: Pick<GameProfile, 'art' | 'accent' | 'imageDataUrl'>;
  size?: 'xs' | 'sm';
  className?: string;
}) {
  if (profile.imageDataUrl) {
    return (
      <img
        src={profile.imageDataUrl}
        alt=""
        draggable={false}
        className={`profile-icon profile-icon--${size} ${className}`}
      />
    );
  }
  return <ArtTile art={profile.art} accent={profile.accent} size={size} className={className} />;
}

export function Logo({ size = 23 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="logo-mark">
      <rect width="24" height="24" rx="5" fill="#EF5B25" />
      <path d="M6.8 6.7L11.8 12L6.8 17.3M12.3 6.7L17.3 12L12.3 17.3" fill="none" stroke="#15181B" strokeWidth="2.1" strokeLinecap="square" strokeLinejoin="miter" />
    </svg>
  );
}

interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}

export function Switch({ checked, onChange, disabled = false, label }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      className={`switch ${checked ? 'is-on' : ''}`}
      onClick={(event) => {
        event.stopPropagation();
        onChange(!checked);
      }}
    >
      <span className="switch-thumb" />
    </button>
  );
}

export function Spinner({ size = 15 }: { size?: number }) {
  return <LoaderCircle size={size} className="spin" aria-hidden="true" />;
}

interface ModalProps {
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  closeDisabled?: boolean;
  className?: string;
}

export function Modal({
  title,
  description,
  onClose,
  children,
  footer,
  width = 560,
  closeDisabled = false,
  className = '',
}: ModalProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const app = useContext(AppContext);
  const closeLabel = app ? app.t('common.close') : 'Close';

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !closeDisabled) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose, closeDisabled]);

  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const target =
      card.querySelector<HTMLElement>('[data-autofocus]') ||
      card.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea:not([disabled])') ||
      card.querySelector<HTMLElement>('button:not([disabled])');
    target?.focus({ preventScroll: true });
  }, []);

  return createPortal(
    <div
      className="modal-layer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !closeDisabled) onClose();
      }}
    >
      <div
        ref={cardRef}
        className={`modal-card ${className}`}
        style={{ maxWidth: width }}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="modal-header">
          <div className="modal-heading">
            <h2>{title}</h2>
            {description ? <p>{description}</p> : null}
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label={closeLabel}
            title={closeLabel}
            onClick={onClose}
            disabled={closeDisabled}
          >
            <X size={16} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer ? <footer className="modal-footer">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}
