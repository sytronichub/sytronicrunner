import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleAlert, FolderOpen, RefreshCw, ShieldAlert } from 'lucide-react';
import { useApp } from '../app-context';
import { PageHead } from '../components/PageHead';
import { Logo, Spinner, Switch } from '../components/ui';
import { formatBytes, formatDate } from '../lib/format';
import { LANGUAGE_NATIVE_NAMES, SUPPORTED_LANGUAGES } from '../../shared/i18n.js';
import type { UpdateCheckResult } from '../types';

type UpdateState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'current'; result: UpdateCheckResult }
  | { status: 'available'; result: UpdateCheckResult }
  | { status: 'downloading'; result: UpdateCheckResult; received: number; total: number | null; speed?: number }
  | { status: 'paused'; result: UpdateCheckResult; received: number; total: number | null; speed?: number }
  | { status: 'installing'; result: UpdateCheckResult }
  | { status: 'error'; message: string };

export function SettingsPage() {
  const app = useApp();
  const { data, t } = app;
  const [savingAuto, setSavingAuto] = useState(false);
  const [savingClose, setSavingClose] = useState(false);
  const [savingLaunchWindow, setSavingLaunchWindow] = useState(false);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [updateState, setUpdateState] = useState<UpdateState>({ status: 'idle' });
  const updateSpeedRef = useRef({ received: 0, time: Date.now(), speed: 0 });
  const autoConfigure = data.workspace.settings.autoConfigureD3dx;
  const closeBehavior = data.workspace.settings.closeBehavior;
  const gameLaunchBehavior = data.workspace.settings.gameLaunchBehavior;
  const languageSetting = data.workspace.settings.language;
  const systemLanguage = data.runtime.systemLanguage;
  const profileCount = data.workspace.profiles.length;
  const updateBusy =
    updateState.status === 'checking' ||
    updateState.status === 'downloading' ||
    updateState.status === 'paused' ||
    updateState.status === 'installing';

  useEffect(() => {
    return window.sytronic.onUpdateProgress((progress) => {
      if (progress.phase === 'downloading') {
        const now = Date.now();
        const received = Number(progress.received) || 0;
        const previous = updateSpeedRef.current;
        const elapsed = Math.max(0.05, (now - previous.time) / 1000);
        const instant = Math.max(0, (received - previous.received) / elapsed);
        const speed = previous.speed > 0 ? Math.round(previous.speed * 0.7 + instant * 0.3) : Math.round(instant);
        updateSpeedRef.current = { received, time: now, speed };
      }
      setUpdateState((current) => {
        if (progress.phase === 'installing') {
          if (current.status === 'downloading' || current.status === 'installing') {
            return { status: 'installing', result: current.result };
          }
          return current;
        }
        if (progress.phase === 'downloading' && (current.status === 'downloading' || current.status === 'available')) {
          return {
            status: 'downloading',
            result: current.result,
            received: Number(progress.received) || 0,
            total: progress.total ?? current.result.assetSize ?? null,
            speed: updateSpeedRef.current.speed,
          };
        }
        return current;
      });
    });
  }, []);

  const changeAutoConfigure = async (next: boolean) => {
    if (savingAuto) return;
    setSavingAuto(true);
    await app.run(() => window.sytronic.updateSettings({ autoConfigureD3dx: next }), {
      errorTitle: t('settings.autoError'),
    });
    setSavingAuto(false);
  };

  const changeCloseBehavior = async (next: 'ask' | 'tray' | 'exit') => {
    if (savingClose || next === closeBehavior) return;
    setSavingClose(true);
    await app.run(() => window.sytronic.updateSettings({ closeBehavior: next }), {
      errorTitle: t('settings.closeError'),
    });
    setSavingClose(false);
  };

  const changeLanguage = async (next: string) => {
    if (savingLanguage || next === languageSetting) return;
    setSavingLanguage(true);
    await app.run(
      () =>
        window.sytronic.updateSettings({
          language: next as typeof languageSetting,
        }),
      { errorTitle: t('settings.languageError') },
    );
    setSavingLanguage(false);
  };

  const changeGameLaunchBehavior = async (next: 'hide' | 'minimize' | 'keep') => {
    if (savingLaunchWindow || next === gameLaunchBehavior) return;
    setSavingLaunchWindow(true);
    await app.run(() => window.sytronic.updateSettings({ gameLaunchBehavior: next }), {
      errorTitle: t('settings.launchWindowError'),
    });
    setSavingLaunchWindow(false);
  };

  const checkUpdates = async () => {
    if (updateBusy) return;
    setUpdateState({ status: 'checking' });
    try {
      const result = await window.sytronic.checkForUpdates();
      setUpdateState({ status: result.available ? 'available' : 'current', result });
    } catch (caught) {
      setUpdateState({ status: 'error', message: app.cleanError(caught) });
    }
  };

  const openRelease = async (result: UpdateCheckResult) => {
    await app.run(() => window.sytronic.openUpdateRelease(result.htmlUrl), {
      errorTitle: t('settings.updateError'),
    });
  };

  const installUpdate = async (result: UpdateCheckResult) => {
    if (updateBusy) return;
    setUpdateState({ status: 'downloading', result, received: 0, total: result.assetSize ?? null });
    updateSpeedRef.current = { received: 0, time: Date.now(), speed: 0 };
    try {
      const outcome = await window.sytronic.installUpdate(result.latestVersion);
      if (outcome.cancelled) {
        setUpdateState({ status: 'available', result });
        app.toast(t('settings.updateCancelled'));
      } else if (outcome.installing) {
        setUpdateState({ status: 'installing', result });
      } else {
        setUpdateState({
          status: 'current',
          result: { ...result, latestVersion: outcome.currentVersion || data.runtime.version, available: false },
        });
      }
    } catch (caught) {
      setUpdateState({ status: 'error', message: app.cleanError(caught) });
    }
  };

  const pauseUpdate = async () => {
    if (updateState.status !== 'downloading') return;
    try {
      await window.sytronic.pauseUpdate();
      setUpdateState((current) =>
        current.status === 'downloading'
          ? { status: 'paused', result: current.result, received: current.received, total: current.total }
          : current,
      );
    } catch (caught) {
      setUpdateState({ status: 'error', message: app.cleanError(caught) });
    }
  };

  const resumeUpdate = async () => {
    if (updateState.status !== 'paused') return;
    try {
      await window.sytronic.resumeUpdate();
      setUpdateState((current) =>
        current.status === 'paused'
          ? { status: 'downloading', result: current.result, received: current.received, total: current.total }
          : current,
      );
    } catch (caught) {
      setUpdateState({ status: 'error', message: app.cleanError(caught) });
    }
  };

  const cancelUpdate = async () => {
    if (updateState.status !== 'downloading' && updateState.status !== 'paused') return;
    try {
      await window.sytronic.cancelUpdate();
    } catch (caught) {
      setUpdateState({ status: 'error', message: app.cleanError(caught) });
    }
  };

  const closeOptions = [
    { value: 'ask', label: t('settings.closeAsk'), help: t('settings.closeAskHelp') },
    { value: 'tray', label: t('settings.closeTray'), help: t('settings.closeTrayHelp') },
    { value: 'exit', label: t('settings.closeExit'), help: t('settings.closeExitHelp') },
  ] as const;
  const currentCloseHelp = closeOptions.find((option) => option.value === closeBehavior)?.help || '';
  const gameLaunchOptions = [
    { value: 'hide', label: t('settings.launchWindowHide'), help: t('settings.launchWindowHideHelp') },
    { value: 'minimize', label: t('settings.launchWindowMinimize'), help: t('settings.launchWindowMinimizeHelp') },
    { value: 'keep', label: t('settings.launchWindowKeep'), help: t('settings.launchWindowKeepHelp') },
  ] as const;
  const currentGameLaunchHelp = gameLaunchOptions.find((option) => option.value === gameLaunchBehavior)?.help || '';
  const downloadPercent =
    (updateState.status === 'downloading' || updateState.status === 'paused') && updateState.total
      ? Math.min(100, Math.max(0, Math.round((updateState.received / updateState.total) * 100)))
      : null;
  const updateSpeedLabel = updateState.status === 'downloading' && updateState.speed
    ? `${formatBytes(updateState.speed, app.locale)}/s`
    : '';

  return (
    <div className="page page--settings">
      <PageHead title={t('settings.title')} subtitle={t('settings.subtitle')} />

      <div className="settings-grid">
        <section className="panel settings-panel">
          <h2>{t('settings.storageTitle')}</h2>
          <p className="settings-intro">{t('settings.storageIntro')}</p>
          <div className="settings-path-box">
            <span>{t('settings.dataFolder')}</span>
            <code title={data.runtime.dataDir}>{data.runtime.dataDir}</code>
          </div>
          <div className="settings-actions">
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={() =>
                void app.run(() => window.sytronic.openDataFolder(), { errorTitle: t('settings.storageError') })
              }
            >
              <FolderOpen size={14} />
              <span>{t('settings.openDataFolder')}</span>
            </button>
          </div>

          <div className="settings-rule" />
          <div className="setting-block">
            <div className="setting-copy">
              <label htmlFor="language-select">
                <strong>{t('settings.languageTitle')}</strong>
              </label>
              <p>{t('settings.languageHelp')}</p>
            </div>
            <select
              id="language-select"
              className="text-input settings-language-select"
              value={languageSetting}
              disabled={savingLanguage}
              aria-label={t('settings.languageTitle')}
              onChange={(event) => void changeLanguage(event.target.value)}
            >
              <option value="system">
                {t('settings.systemDefault', { language: LANGUAGE_NATIVE_NAMES[systemLanguage] })}
              </option>
              {SUPPORTED_LANGUAGES.map((code) => (
                <option key={code} value={code}>
                  {LANGUAGE_NATIVE_NAMES[code]}
                </option>
              ))}
            </select>
          </div>
        </section>

        <section className="panel settings-panel">
          <h2>{t('settings.launchTitle')}</h2>
          <div className="setting-row">
            <div className="setting-copy">
              <strong>{t('settings.autoTitle')}</strong>
              <p>{t('settings.autoBody')}</p>
            </div>
            <Switch
              checked={autoConfigure}
              disabled={savingAuto}
              label={t('settings.autoTitle')}
              onChange={(next) => void changeAutoConfigure(next)}
            />
          </div>
          {!autoConfigure ? (
            <div className="settings-callout">{t('settings.manual')}</div>
          ) : null}
          <div className="settings-rule" />
          <div className="setting-block">
            <div className="setting-copy">
              <strong>{t('settings.launchWindowTitle')}</strong>
              <p>{t('settings.launchWindowBody')}</p>
            </div>
            <div className="segmented segmented--wide game-launch-behavior-control" role="radiogroup" aria-label={t('settings.launchWindowTitle')}>
              {gameLaunchOptions.map((option) => (
                <button
                  key={option.value}
                  id={`game-launch-behavior-${option.value}`}
                  type="button"
                  role="radio"
                  aria-checked={gameLaunchBehavior === option.value}
                  className={gameLaunchBehavior === option.value ? 'is-selected' : ''}
                  disabled={savingLaunchWindow}
                  onClick={() => void changeGameLaunchBehavior(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="field-help">{currentGameLaunchHelp}</p>
          </div>
          <div className="settings-rule" />
          <div className="setting-block">
            <div className="setting-copy">
              <strong>{t('settings.closeTitle')}</strong>
              <p>{t('settings.closeBody')}</p>
            </div>
            <div className="segmented segmented--wide close-behavior-control" role="radiogroup" aria-label={t('settings.closeTitle')}>
              {closeOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={closeBehavior === option.value}
                  className={closeBehavior === option.value ? 'is-selected' : ''}
                  disabled={savingClose}
                  onClick={() => void changeCloseBehavior(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="field-help">{currentCloseHelp}</p>
          </div>
          <div className="settings-rule" />
          <div className="setting-summary-row">
            <span>{t('settings.stagingLabel')}</span>
            <span>{t('settings.stagingBody')}</span>
          </div>
          <div className="setting-summary-row">
            <span>{t('settings.sessionLabel')}</span>
            <span>{t('settings.sessionBody')}</span>
          </div>
        </section>

        <section className="panel safety-panel">
          <span className="safety-icon">
            <ShieldAlert size={20} strokeWidth={1.8} />
          </span>
          <div className="safety-copy">
            <h2>{t('settings.safetyTitle')}</h2>
            <p>{t('settings.safetyBody')}</p>
            <ul>
              <li>{t('settings.bullet1')}</li>
              <li>{t('settings.bullet2')}</li>
              <li>{t('settings.bullet3')}</li>
            </ul>
          </div>
        </section>

        <section className="panel updates-panel">
          <div className="updates-head">
            <div className="updates-copy">
              <h2>{t('settings.updates')}</h2>
              <p>{t('settings.updatesHelp')}</p>
            </div>
            <div className="updates-action-row">
              <span className="updates-current">
                {t('settings.version')} {data.runtime.version}
              </span>
              <button
                type="button"
                id="check-updates"
                className="btn btn-secondary btn-compact"
                disabled={updateBusy}
                onClick={() => void checkUpdates()}
              >
                {updateState.status === 'checking' ? <Spinner size={13} /> : <RefreshCw size={14} />}
                <span>{t(updateState.status === 'checking' ? 'settings.checkingUpdates' : 'settings.checkUpdates')}</span>
              </button>
            </div>
          </div>

          {updateState.status === 'current' ? (
            <div className="update-result update-result--ok" role="status">
              <CheckCircle2 size={15} aria-hidden="true" />
              <span>{t('settings.upToDate')}</span>
            </div>
          ) : null}
          {updateState.status === 'available' ? (
            <div className="update-result update-result--available" role="status">
              <div className="update-result-copy">
                <strong>{t('settings.updateAvailable', { version: updateState.result.latestVersion })}</strong>
                {updateState.result.publishedAt ? (
                  <span>{formatDate(updateState.result.publishedAt, 'long', app.locale)}</span>
                ) : null}
                {!updateState.result.installable ? (
                  <span>{t('settings.installUnavailable')}</span>
                ) : null}
              </div>
              <div className="update-actions">
                {updateState.result.installable ? (
                  <button
                    type="button"
                    id="install-update"
                    className="btn btn-primary btn-compact"
                    onClick={() => void installUpdate(updateState.result)}
                  >
                    {t('settings.installUpdate', { version: updateState.result.latestVersion })}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={updateState.result.installable ? 'btn btn-secondary btn-compact' : 'btn btn-primary btn-compact'}
                  onClick={() => void openRelease(updateState.result)}
                >
                  {t('settings.openRelease')}
                </button>
              </div>
            </div>
          ) : null}
          {updateState.status === 'downloading' || updateState.status === 'paused' ? (
            <div
              className={`update-result update-result--downloading ${updateState.status === 'paused' ? 'is-paused' : ''}`}
              role="status"
            >
              <div className="update-progress-head">
                <div className="update-progress-copy">
                  <strong>
                    {t(updateState.status === 'paused' ? 'settings.updatePaused' : 'settings.downloadingUpdate', {
                      version: updateState.result.latestVersion,
                    })}
                  </strong>
                  <span>
                    {updateState.total
                      ? `${formatBytes(updateState.received, app.locale)} / ${formatBytes(updateState.total, app.locale)}`
                      : formatBytes(updateState.received, app.locale)}
                    {downloadPercent !== null ? ` · ${downloadPercent}%` : ''}
                    {updateSpeedLabel ? ` · ${updateSpeedLabel}` : ''}
                  </span>
                </div>
                <div className="update-actions">
                  {updateState.status === 'downloading' ? (
                    <button
                      type="button"
                      id="pause-update"
                      className="btn btn-secondary btn-compact"
                      onClick={() => void pauseUpdate()}
                    >
                      {t('settings.pauseUpdate')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      id="resume-update"
                      className="btn btn-primary btn-compact"
                      onClick={() => void resumeUpdate()}
                    >
                      {t('settings.resumeUpdate')}
                    </button>
                  )}
                  <button
                    type="button"
                    id="cancel-update"
                    className="btn btn-secondary btn-compact"
                    onClick={() => void cancelUpdate()}
                  >
                    {t('settings.cancelUpdate')}
                  </button>
                </div>
              </div>
              <div
                className={`update-progress-track ${downloadPercent === null ? 'is-indeterminate' : ''}`}
                role="progressbar"
                aria-label={t('settings.downloadingUpdate', { version: updateState.result.latestVersion })}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={downloadPercent ?? undefined}
              >
                <span style={{ width: `${downloadPercent ?? 100}%` }} />
              </div>
            </div>
          ) : null}
          {updateState.status === 'installing' ? (
            <div className="update-result update-result--installing" role="status">
              <Spinner size={14} />
              <span>{t('settings.installingUpdate')}</span>
            </div>
          ) : null}
          {updateState.status === 'error' ? (
            <div className="update-result update-result--error" role="alert">
              <CircleAlert size={15} aria-hidden="true" />
              <span>
                <strong>{t('settings.updateError')}</strong> {updateState.message}
              </span>
            </div>
          ) : null}
        </section>

        <section className="panel about-panel">
          <div className="about-brand">
            <Logo size={34} />
            <div>
              <h2>Sytronic Runner</h2>
            </div>
          </div>
          <dl className="about-facts">
            <div>
              <dt>{t('settings.version')}</dt>
              <dd>{data.runtime.version}</dd>
            </div>
            <div>
              <dt>{t('settings.language')}</dt>
              <dd>{LANGUAGE_NATIVE_NAMES[app.language]}</dd>
            </div>
            <div>
              <dt>{t('settings.platform')}</dt>
              <dd>{data.runtime.platform === 'win32' ? t('settings.windowsDesktop') : data.runtime.platform}</dd>
            </div>
            <div>
              <dt>{t('settings.workspace')}</dt>
              <dd>{t(profileCount === 1 ? 'settings.profileCountOne' : 'settings.profileCountOther', { count: profileCount })}</dd>
            </div>
          </dl>
          {savingAuto || savingClose || savingLanguage ? (
            <span className="sr-only" role="status">
              <Spinner size={12} /> {t('settings.saving')}
            </span>
          ) : null}
        </section>
      </div>
    </div>
  );
}
