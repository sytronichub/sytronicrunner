import { useEffect, useState } from 'react';
import { ArrowRight, FolderOpen, Pencil, Play, Plus, Power } from 'lucide-react';
import { useApp } from '../app-context';
import { ActivityIcon } from '../components/ActivityIcon';
import { PageHead } from '../components/PageHead';
import { Spinner, Switch } from '../components/ui';
import { categoryLabel, editionLabel } from '../lib/display';
import { formatDate, relativeTime, tailPath } from '../lib/format';
import { MinecraftAccountPanel } from '../components/MinecraftAccountPanel';

export function OverviewPage() {
  const app = useApp();
  const { activeProfile, activeMods, t, locale } = app;
  const [launching, setLaunching] = useState(false);
  const [crash, setCrash] = useState<{ fileName: string; description: string; modifiedAt: number; excerpt: string } | null>(null);
  const latestActivityId = app.data.workspace.activity[0]?.id;

  useEffect(() => {
    let active = true;
    const current = activeProfile;
    if (!current || current.presetId !== 'minecraft' || !current.minecraftDir) {
      setCrash(null);
      return () => {
        active = false;
      };
    }
    void (async () => {
      try {
        const report = await window.sytronic.getLatestMinecraftCrash(current.id);
        if (active) setCrash(report);
      } catch {
        if (active) setCrash(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [activeProfile?.id, activeProfile?.minecraftDir, activeProfile?.minecraftVersion, activeProfile?.lastPlayedAt, latestActivityId]);

  if (!activeProfile) {
    return (
      <div className="page page--overview">
        <PageHead title={t('overview.title')} subtitle={t('onboarding.noProfilesTitle')} />
        <section className="panel onboarding-panel">
          <div className="onboarding-mark">
            <Power size={23} strokeWidth={1.7} />
          </div>
          <h2>{t('onboarding.noProfilesTitle')}</h2>
          <p>{t('onboarding.noProfilesBody')}</p>
          <button type="button" className="btn btn-primary" onClick={() => app.setModal({ type: 'game' })}>
            <Plus size={15} />
            <span>{t('onboarding.addFirstGame')}</span>
          </button>
          <div className="onboarding-foot">
            <span>{t('onboarding.foot')}</span>
          </div>
        </section>
      </div>
    );
  }

  const profile = activeProfile;
  const armed = activeMods.filter((mod) => mod.enabled);
  const running = app.isRunning(profile.id);
  const recent = app.data.workspace.activity.filter((entry) => entry.profileId === profile.id).slice(0, 5);
  const showCrash = Boolean(crash && profile.lastPlayedAt && crash.modifiedAt >= Date.parse(profile.lastPlayedAt) - 1500);

  const launch = async (clean = false) => {
    if (launching || running) return;
    setLaunching(true);
    try {
      const result = await window.sytronic.launchProfile(profile.id, { clean });
      if (clean) {
        app.toast(t('toast.launchPrepared'), t('toast.launchPreparedClean', { name: profile.name }), 'success');
        return;
      }
      const staged = result.staged;
      let detail = t('toast.launchPreparedNone', { name: profile.name });
      if (staged > 0) {
        const copied = result.mode === 'copy';
        const key = copied
          ? staged === 1
            ? 'toast.launchPreparedCopiedOne'
            : 'toast.launchPreparedCopiedOther'
          : staged === 1
            ? 'toast.launchPreparedLinkedOne'
            : 'toast.launchPreparedLinkedOther';
        detail = t(key, { count: staged, name: profile.name });
      }
      app.toast(t('toast.launchPrepared'), detail, 'success');
    } catch (caught) {
      app.toast(t('toast.launchFailed'), app.cleanError(caught), 'error');
    } finally {
      setLaunching(false);
    }
  };

  const openLogs = async () => {
    try {
      await window.sytronic.openMinecraftLogs(profile.id);
    } catch (caught) {
      app.toast(t('toast.openLogsFailed'), app.cleanError(caught), 'error');
    }
  };

  const openCrashReport = async () => {
    try {
      await window.sytronic.openMinecraftCrashReport(profile.id);
    } catch (caught) {
      app.toast(t('toast.openCrashFailed'), app.cleanError(caught), 'error');
    }
  };

  return (
    <div className="page page--overview">
      <PageHead title={t('overview.title')} subtitle={profile.isSample ? t('overview.subtitleSample') : t('overview.subtitle')}>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => app.setModal({ type: 'game', profileId: profile.id })}
        >
          <Pencil size={14} />
          <span>{t('common.editProfile')}</span>
        </button>
      </PageHead>

      <section className={`launch-panel ${running ? 'is-running' : ''}`} aria-label={profile.name}>
        <div className={`launch-art ${profile.imageDataUrl ? 'launch-art--icon' : ''}`}>
          {profile.imageDataUrl ? (
            <img className="launch-game-icon" src={profile.imageDataUrl} alt="" draggable={false} />
          ) : (
            <div className="launch-art-fallback" style={{ backgroundColor: profile.accent }}>
              <span>{profile.name.slice(0, 1).toUpperCase()}</span>
            </div>
          )}
          <span className="launch-art-label">
            {profile.isSample
              ? t('overview.profileBadgeSample')
              : t('overview.profileBadgeFamily', { family: profile.loaderFamily })}
          </span>
        </div>
        <div className="launch-main">
          <div className="eyebrow">{t('overview.currentProfile')}</div>
          <h2>{profile.name}</h2>
          <p className="launch-subline">
            <span>
              {profile.presetId === 'minecraft'
                ? t('overview.loaderMinecraft')
                : profile.loaderType === '3dmigoto'
                  ? t('overview.loader3dmigoto')
                  : profile.loaderType === 'none'
                    ? t('overview.loaderNone')
                    : t('overview.loaderCustom')}
            </span>
            <span className="dot-separator">·</span>
            <span>{[profile.loaderFamily, editionLabel(t, profile.edition)].filter(Boolean).join(' · ')}</span>
            {running ? (
              <>
                <span className="dot-separator">·</span>
                <span className="launch-running-text">{t('overview.runningNow')}</span>
              </>
            ) : null}
          </p>
          <div
            className="launch-path"
            title={profile.presetId === 'minecraft' ? profile.minecraftDir || '' : profile.exePath}
          >
            <FolderOpen size={13} aria-hidden="true" />
            <span>{tailPath(profile.presetId === 'minecraft' ? profile.minecraftDir || '' : profile.exePath, 66)}</span>
          </div>
          <div className="launch-actions">
            <button
              type="button"
              className="btn btn-primary btn-launch"
              disabled={running || launching}
              onClick={() => void launch(false)}
            >
              {running || launching ? <Spinner size={15} /> : <Play size={15} fill="currentColor" />}
              <span>{running ? t('overview.running') : launching ? t('overview.preparing') : t('overview.launch')}</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-launch-clean"
              disabled={running || launching}
              onClick={() => void launch(true)}
            >
              <span>{t('overview.launchClean')}</span>
            </button>
            {profile.presetId === 'minecraft' ? (
              <button id="open-minecraft-logs" type="button" className="btn btn-secondary btn-compact" onClick={() => void openLogs()}>
                {t('minecraft.openLogs')}
              </button>
            ) : null}
            <span className="launch-note">
              {armed.length > 0
                ? t(armed.length === 1 ? 'overview.armedNoteOne' : 'overview.armedNoteOther', { count: armed.length })
                : t('overview.noModsArmed')}
            </span>
          </div>
        </div>
        <dl className="launch-setup">
          <div>
            <dt>{t('overview.lastPlayed')}</dt>
            <dd title={profile.lastPlayedAt ? formatDate(profile.lastPlayedAt, 'medium', locale) : undefined}>
              {profile.lastPlayedAt ? relativeTime(profile.lastPlayedAt, locale) : t('overview.notYet')}
            </dd>
          </div>
          <div>
            <dt>{t('overview.modsFolder')}</dt>
            <dd title={profile.modsDir}>{tailPath(profile.modsDir, 34)}</dd>
          </div>
          <div>
            <dt>{t('overview.launchArgs')}</dt>
            <dd title={profile.loaderType === 'custom' ? profile.loaderArgs : undefined}>
              {profile.loaderType === 'custom'
                ? profile.loaderArgs || t('overview.launchArgsNone')
                : profile.loaderType === 'none'
                  ? t('overview.launchArgsDirect')
                  : t('overview.launchArgsManaged')}
            </dd>
          </div>
        </dl>
      </section>

      {profile.presetId === 'minecraft' && showCrash && crash ? (
        <section className="crash-banner" role="alert">
          <div className="crash-banner-copy">
            <strong>{t('minecraft.crashDetected')}</strong>
            <span>{crash.description || t('minecraft.crashUnknown')}</span>
            <span className="crash-banner-file">{crash.fileName}</span>
          </div>
          <button id="open-crash-report" type="button" className="btn btn-secondary btn-compact" onClick={() => void openCrashReport()}>
            {t('minecraft.openCrashReport')}
          </button>
        </section>
      ) : null}

      {profile.presetId === 'minecraft' ? <MinecraftAccountPanel profile={profile} /> : null}

      <div className="dashboard-grid">
        <section className="panel armed-panel">
          <header className="panel-head">
            <div className="panel-head-copy">
              <h3>{t('overview.armedMods')}</h3>
              <span className="panel-subtitle">
                {t('overview.armedSummary', { armed: armed.length, total: activeMods.length })}
              </span>
            </div>
            <button
              type="button"
              className="text-link"
              onClick={() => (activeMods.length === 0 ? app.setModal({ type: 'addMods' }) : app.setPage('library'))}
            >
              {activeMods.length === 0 ? t('common.addMods') : t('common.openLibrary')}
              <ArrowRight size={13} />
            </button>
          </header>

          {armed.length === 0 ? (
            <div className="panel-empty">
              <p>{activeMods.length === 0 ? t('overview.emptyNoMods') : t('overview.emptyNoArmed')}</p>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={() => (activeMods.length === 0 ? app.setModal({ type: 'addMods' }) : app.setPage('library'))}
              >
                {activeMods.length === 0 ? <Plus size={14} /> : null}
                <span>{activeMods.length === 0 ? t('common.addMods') : t('common.openLibrary')}</span>
              </button>
            </div>
          ) : (
            <>
              <div className="armed-list">
                {armed.slice(0, 4).map((mod) => (
                  <div key={mod.id} className="armed-row">
                    <button
                      type="button"
                      className="armed-row-main"
                      onClick={() => app.setModal({ type: 'modDetail', modId: mod.id })}
                    >
                      <span className="armed-row-copy">
                        <strong>{mod.name}</strong>
                        <span>
                          {[mod.author, categoryLabel(t, mod.category), mod.version ? `v${mod.version}` : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                    </button>
                    <Switch
                      checked={mod.enabled}
                      disabled={running}
                      label={t('library.disarmLabel', { name: mod.name })}
                      onChange={(next) => void app.toggleMod(mod, next)}
                    />
                  </div>
                ))}
              </div>
              {armed.length > 4 ? (
                <button type="button" className="armed-more text-link" onClick={() => app.setPage('library')}>
                  {t(armed.length - 4 === 1 ? 'overview.moreArmedOne' : 'overview.moreArmedOther', {
                    count: armed.length - 4,
                  })}
                  <ArrowRight size={13} />
                </button>
              ) : null}
            </>
          )}
        </section>

        <div className="side-stack">
          <section className="panel activity-panel">
            <header className="panel-head">
              <div className="panel-head-copy">
                <h3>{t('overview.recentActivity')}</h3>
              </div>
              <button type="button" className="text-link" onClick={() => app.setPage('activity')}>
                {t('overview.viewAll')}
                <ArrowRight size={13} />
              </button>
            </header>
            {recent.length === 0 ? (
              <div className="panel-empty panel-empty--compact">
                <p>{t('overview.noActivity')}</p>
              </div>
            ) : (
              <div className="activity-mini-list">
                {recent.map((entry) => (
                  <div key={entry.id} className="activity-mini-row">
                    <span className="activity-icon">
                      <ActivityIcon kind={entry.kind} size={13} />
                    </span>
                    <span className="activity-mini-copy">
                      <strong>{entry.title}</strong>
                      <span>{entry.detail}</span>
                    </span>
                    <time dateTime={entry.at} title={formatDate(entry.at, 'medium', locale)}>
                      {relativeTime(entry.at, locale)}
                    </time>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
