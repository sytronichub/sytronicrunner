import { useState } from 'react';
import { CheckCircle2, CircleAlert, FolderOpen, RefreshCw, ShieldAlert } from 'lucide-react';
import { useApp } from '../app-context';
import { PageHead } from '../components/PageHead';
import { Logo, Spinner, Switch } from '../components/ui';
import { formatDate } from '../lib/format';
import { LANGUAGE_NATIVE_NAMES, SUPPORTED_LANGUAGES } from '../../shared/i18n.js';
import type { UpdateCheckResult } from '../types';

type UpdateState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'current'; result: UpdateCheckResult }
  | { status: 'available'; result: UpdateCheckResult }
  | { status: 'error'; message: string };

export function SettingsPage() {
  const app = useApp();
  const { data, t } = app;
  const [savingAuto, setSavingAuto] = useState(false);
  const [savingClose, setSavingClose] = useState(false);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [updateState, setUpdateState] = useState<UpdateState>({ status: 'idle' });
  const autoConfigure = data.workspace.settings.autoConfigureD3dx;
  const closeBehavior = data.workspace.settings.closeBehavior;
  const languageSetting = data.workspace.settings.language;
  const systemLanguage = data.runtime.systemLanguage;
  const profileCount = data.workspace.profiles.length;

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

  const checkUpdates = async () => {
    if (updateState.status === 'checking') return;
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

  const closeOptions = [
    { value: 'ask', label: t('settings.closeAsk'), help: t('settings.closeAskHelp') },
    { value: 'tray', label: t('settings.closeTray'), help: t('settings.closeTrayHelp') },
    { value: 'exit', label: t('settings.closeExit'), help: t('settings.closeExitHelp') },
  ] as const;
  const currentCloseHelp = closeOptions.find((option) => option.value === closeBehavior)?.help || '';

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
                disabled={updateState.status === 'checking'}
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
              </div>
              <button
                type="button"
                className="btn btn-primary btn-compact"
                onClick={() => void openRelease(updateState.result)}
              >
                {t('settings.openRelease')}
              </button>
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
