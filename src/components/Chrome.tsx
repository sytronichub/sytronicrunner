import type { ComponentType } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Gamepad2,
  Info,
  Library,
  MessageSquare,
  Plus,
  Settings,
  User,
  X,
} from 'lucide-react';
import { useApp, type ToastItem } from '../app-context';
import { editionLabel } from '../lib/display';
import type { Page } from '../types';
import { Logo, ProfileIcon } from './ui';

export function TitleBar() {
  return (
    <div className="titlebar drag-region">
      <div className="titlebar-brand">
        <Logo size={20} />
        <span className="brand-strong">SYTRONIC</span>
        <span className="brand-rule" />
        <span className="brand-light">RUNNER</span>
      </div>
      <div className="titlebar-control-space" />
    </div>
  );
}

interface NavItem {
  id: Page;
  labelKey: string;
  icon: ComponentType<{ size?: number; strokeWidth?: number }>;
}

const PRIMARY_NAV: NavItem[] = [
  { id: 'overview', labelKey: 'nav.overview', icon: Gamepad2 },
  { id: 'library', labelKey: 'nav.library', icon: Library },
  { id: 'activity', labelKey: 'nav.activity', icon: Activity },
];

export function Sidebar() {
  const app = useApp();
  const { data, page, setPage, t } = app;
  const { profiles, activeProfileId } = data.workspace;
  const running = data.runtime.runningProfileIds;
  const navItems: NavItem[] = app.activeProfile?.presetId === 'minecraft'
    ? [...PRIMARY_NAV, { id: 'minecraftProfile', labelKey: 'nav.minecraftProfile', icon: User }]
    : PRIMARY_NAV;
  const openFeedback = async () => {
    try {
      await window.sytronic.openFeedback();
    } catch (caught) {
      app.toast(t('toast.openFeedbackFailed'), app.cleanError(caught), 'error');
    }
  };

  return (
    <aside className="sidebar" aria-label={t('topbar.workspace')}>
      <div className="sidebar-inner">
        <div className="side-section-title side-section-title--workspace" id="workspace-nav-label">
          <span>{t('nav.workspace')}</span>
        </div>
        <nav className="primary-nav" aria-labelledby="workspace-nav-label">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${active ? 'is-active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => setPage(item.id)}
              >
                <Icon size={16} strokeWidth={1.8} />
                <span>{t(item.labelKey)}</span>
              </button>
            );
          })}
        </nav>

        <section className="side-section" aria-label={t('nav.gameProfiles')}>
          <div className="side-section-title">
            <span>{t('nav.gameProfiles')}</span>
            <span className="side-section-count">{profiles.length}</span>
          </div>
          <div className="profile-list">
            {profiles.map((profile) => {
              const isActive = profile.id === activeProfileId;
              const isRunning = running.includes(profile.id);
              const profileMeta = profile.isSample
                ? t('nav.sample')
                : [profile.loaderFamily, editionLabel(t, profile.edition)].filter(Boolean).join(' · ');
              return (
                <button
                  key={profile.id}
                  type="button"
                  className={`profile-row ${isActive ? 'is-active' : ''}`}
                  title={`${profile.name} · ${profileMeta}`}
                  aria-current={isActive ? 'true' : undefined}
                  onClick={() => {
                    if (!isActive) void app.setActiveProfile(profile.id);
                    setPage('overview');
                  }}
                >
                  <ProfileIcon profile={profile} size="xs" />
                  <span className="profile-row-copy">
                    <span className="profile-row-name">{profile.name}</span>
                    <span className="profile-row-meta">
                      {profileMeta}
                      {isRunning ? ` · ${t('nav.running')}` : ''}
                    </span>
                  </span>
                  {isRunning ? <span className="status-dot status-dot--orange" aria-label={t('overview.running')} /> : null}
                </button>
              );
            })}
          </div>
          <button type="button" className="add-game-button" onClick={() => app.setModal({ type: 'game' })}>
            <Plus size={14} />
            <span>{t('nav.addGame')}</span>
          </button>
        </section>
      </div>

      <div className="sidebar-footer">
        <button
          type="button"
          className="nav-item nav-item--footer feedback-link"
          onClick={() => void openFeedback()}
        >
          <MessageSquare size={16} strokeWidth={1.8} />
          <span>{t('nav.feedback')}</span>
        </button>
        <div className="sidebar-footer-row">
          <button
            type="button"
            className={`nav-item nav-item--footer ${page === 'settings' ? 'is-active' : ''}`}
            aria-current={page === 'settings' ? 'page' : undefined}
            onClick={() => setPage('settings')}
          >
            <Settings size={16} strokeWidth={1.8} />
            <span>{t('nav.settings')}</span>
          </button>
          <span className="version-tag">v{data.runtime.version}</span>
        </div>
      </div>
    </aside>
  );
}

export function PageTopBar() {
  const app = useApp();
  const { data, page, t, activeProfile } = app;
  const runningCount = data.runtime.runningProfileIds.length;
  const pageLabelKeys: Record<Page, string> = {
    overview: 'topbar.pageOverview',
    library: 'topbar.pageLibrary',
    activity: 'topbar.pageActivity',
    settings: 'topbar.pageSettings',
    minecraftProfile: 'topbar.pageMinecraftProfile',
  };

  return (
    <header className="page-topbar">
      <div className="crumbs" aria-label="Breadcrumb">
        <span className="crumb-root">{activeProfile?.name || t('topbar.workspace')}</span>
        <ChevronRight size={12} aria-hidden="true" />
        <span className="crumb-current">{t(pageLabelKeys[page])}</span>
      </div>

      <div className="page-topbar-right">
        {runningCount > 0 ? (
          <div className="running-label">
            <span className="status-dot status-dot--orange status-dot--pulse" />
            <span>{t('topbar.running', { count: runningCount })}</span>
          </div>
        ) : null}
      </div>
    </header>
  );
}

export function Toasts({ items, onDismiss }: { items: ToastItem[]; onDismiss: (id: number) => void }) {
  const { t } = useApp();
  return (
    <div className="toast-region" aria-live="polite" aria-atomic="false">
      {items.map((item) => {
        const Icon = item.tone === 'error' ? CircleAlert : item.tone === 'success' ? CheckCircle2 : Info;
        return (
          <div key={item.id} className={`toast toast--${item.tone}`} role={item.tone === 'error' ? 'alert' : 'status'}>
            <Icon size={17} className="toast-icon" aria-hidden="true" />
            <div className="toast-copy">
              <strong>{item.title}</strong>
              {item.detail ? <span>{item.detail}</span> : null}
            </div>
            <button
              type="button"
              className="toast-close"
              aria-label={t('common.close')}
              title={t('common.close')}
              onClick={() => onDismiss(item.id)}
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
