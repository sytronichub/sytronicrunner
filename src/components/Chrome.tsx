import { useEffect, useState } from 'react';
import type { ComponentType } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Copy,
  Gamepad2,
  Info,
  Library,
  ListChecks,
  LoaderCircle,
  MessageSquare,
  Plus,
  Settings,
  Trash2,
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
  const cloud = data.runtime.cloud;
  const accountAvatarUrl = !cloud.signedIn
    ? null
    : cloud.signInMethod === 'hub'
      ? cloud.hub?.hub?.avatarUrl || cloud.avatarDataUrl
      : cloud.avatarDataUrl || cloud.hub?.hub?.avatarUrl;
  const accountInitial = (cloud.user?.displayName || '?').slice(0, 1).toUpperCase();
  const running = data.runtime.runningProfileIds;
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const selectedCount = selectedIds.size;
  const allSelected = profiles.length > 0 && selectedCount === profiles.length;
  const hasRunningSelection = profiles.some((profile) => selectedIds.has(profile.id) && running.includes(profile.id));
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
  useEffect(() => {
    setSelectedIds((current) => {
      if (current.size === 0) return current;
      const valid = new Set(profiles.map((profile) => profile.id));
      const next = new Set([...current].filter((id) => valid.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [profiles]);
  useEffect(() => {
    if (!profiles.length && batchMode) setBatchMode(false);
  }, [profiles.length, batchMode]);
  const toggleBatchMode = () => {
    if (batchBusy) return;
    setBatchMode((current) => !current);
    setSelectedIds(new Set());
  };
  const toggleSelected = (profileId: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(profileId)) next.delete(profileId);
      else next.add(profileId);
      return next;
    });
  };
  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? new Set() : new Set(profiles.map((profile) => profile.id)));
  };
  const duplicateSelected = async () => {
    if (batchBusy || selectedCount === 0 || hasRunningSelection) return;
    setBatchBusy(true);
    try {
      const copies = await window.sytronic.duplicateGames([...selectedIds]);
      await app.refresh();
      setSelectedIds(new Set());
      app.toast(
        t('toast.batchDuplicated'),
        t('toast.batchDuplicatedDetail', { count: copies.length }),
        'success',
      );
    } catch (caught) {
      app.toast(t('batch.duplicateFailed'), app.cleanError(caught), 'error');
    } finally {
      setBatchBusy(false);
    }
  };
  const removeSelected = () => {
    if (batchBusy || selectedCount === 0 || hasRunningSelection) return;
    const ids = [...selectedIds];
    const count = ids.length;
    app.setModal({
      type: 'confirm',
      title: t('batch.deleteTitle'),
      body: t('batch.deleteBody', { count }),
      confirmLabel: t('batch.deleteConfirm'),
      tone: 'danger',
      onConfirm: async () => {
        setBatchBusy(true);
        try {
          await window.sytronic.deleteGames(ids);
          await app.refresh();
          setSelectedIds(new Set());
          app.toast(t('toast.batchDeleted'), t('toast.batchDeletedDetail', { count }), 'success');
        } finally {
          setBatchBusy(false);
        }
      },
    });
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
            <span className="side-section-tools">
              <span className="side-section-count">{profiles.length}</span>
              {profiles.length > 0 ? (
                <button
                  type="button"
                  className={`profile-batch-toggle ${batchMode ? 'is-active' : ''}`}
                  aria-pressed={batchMode}
                  title={batchMode ? t('batch.done') : t('batch.manage')}
                  onClick={toggleBatchMode}
                >
                  {batchMode ? <Check size={11} strokeWidth={2.4} /> : <ListChecks size={11} strokeWidth={1.8} />}
                  <span>{batchMode ? t('batch.done') : t('batch.manage')}</span>
                </button>
              ) : null}
            </span>
          </div>
          {batchMode ? (
            <div className="profile-batch-tools">
              <button type="button" className="batch-select-all" aria-pressed={allSelected} onClick={toggleSelectAll}>
                <span className={`profile-select-box ${allSelected ? 'is-selected' : ''}`} aria-hidden="true">
                  {allSelected ? <Check size={10} strokeWidth={2.5} /> : null}
                </span>
                <span>{allSelected ? t('batch.clear') : t('batch.selectAll')}</span>
              </button>
              <span className="batch-selected-count">{t('batch.selected', { count: selectedCount })}</span>
            </div>
          ) : null}
          <div className="profile-list">
            {profiles.map((profile) => {
              const isActive = profile.id === activeProfileId;
              const isRunning = running.includes(profile.id);
              const isSelected = batchMode && selectedIds.has(profile.id);
              const profileMeta = profile.isSample
                ? t('nav.sample')
                : [profile.loaderFamily, editionLabel(t, profile.edition)].filter(Boolean).join(' · ');
              return (
                <button
                  key={profile.id}
                  type="button"
                  className={`profile-row ${isActive ? 'is-active' : ''} ${isSelected ? 'is-selected' : ''} ${batchMode ? 'is-selectable' : ''}`}
                  title={batchMode ? t('batch.selectProfile', { name: profile.name }) : `${profile.name} · ${profileMeta}`}
                  aria-current={!batchMode && isActive ? 'true' : undefined}
                  role={batchMode ? 'checkbox' : undefined}
                  aria-checked={batchMode ? isSelected : undefined}
                  aria-label={batchMode ? t('batch.selectProfile', { name: profile.name }) : undefined}
                  onClick={() => {
                    if (batchMode) {
                      toggleSelected(profile.id);
                      return;
                    }
                    if (!isActive) void app.setActiveProfile(profile.id);
                    setPage('overview');
                  }}
                >
                  {batchMode ? (
                    <span className={`profile-select-box ${isSelected ? 'is-selected' : ''}`} aria-hidden="true">
                      {isSelected ? <Check size={11} strokeWidth={2.4} /> : null}
                    </span>
                  ) : null}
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
          {batchMode ? (
            <div className="profile-batch-actions">
              {hasRunningSelection ? <p className="batch-running-hint">{t('batch.runningHint')}</p> : null}
              <div className="profile-batch-buttons">
                <button
                  type="button"
                  className="batch-action"
                  disabled={batchBusy || selectedCount === 0 || hasRunningSelection}
                  onClick={() => void duplicateSelected()}
                >
                  {batchBusy ? <LoaderCircle size={13} className="spin" /> : <Copy size={13} />}
                  <span>{t('batch.duplicate')}</span>
                </button>
                <button
                  type="button"
                  className="batch-action batch-action--danger"
                  disabled={batchBusy || selectedCount === 0 || hasRunningSelection}
                  onClick={removeSelected}
                >
                  <Trash2 size={13} />
                  <span>{t('batch.remove')}</span>
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="add-game-button" onClick={() => app.setModal({ type: 'game' })}>
              <Plus size={14} />
              <span>{t('nav.addGame')}</span>
            </button>
          )}
        </section>
      </div>

      <div className="sidebar-footer">
        <button
          type="button"
          className={`nav-item nav-item--footer account-link ${page === 'cloud' ? 'is-active' : ''}`}
          aria-current={page === 'cloud' ? 'page' : undefined}
          onClick={() => setPage('cloud')}
        >
          {cloud.signedIn ? (
            <span className="account-nav-avatar" aria-hidden="true">
              <span>{accountInitial}</span>
              {accountAvatarUrl ? (
                <img
                  src={accountAvatarUrl}
                  alt=""
                  onError={(event) => {
                    event.currentTarget.style.display = 'none';
                  }}
                />
              ) : null}
            </span>
          ) : (
            <User size={16} strokeWidth={1.8} />
          )}
          <span>{t('nav.cloud')}</span>
        </button>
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
            className={`nav-item nav-item--footer settings-link ${page === 'settings' ? 'is-active' : ''}`}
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
    cloud: 'topbar.pageCloud',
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
