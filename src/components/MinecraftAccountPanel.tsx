import { useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, ExternalLink, FolderOpen, LogIn, LogOut, Save, X } from 'lucide-react';
import { useApp } from '../app-context';
import type { GameProfile, MinecraftLoginPrompt } from '../types';
import { Spinner } from './ui';

export function MinecraftAccountPanel({ profile }: { profile: GameProfile }) {
  const app = useApp();
  const { t } = app;
  const account = app.data.runtime.minecraftAccount;
  const mode = app.data.runtime.minecraftMode;
  const local = app.data.runtime.minecraftLocalAccount;
  const [prompt, setPrompt] = useState<MinecraftLoginPrompt | null>(null);
  const [busy, setBusy] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [savingOffline, setSavingOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offlineUsername, setOfflineUsername] = useState(local?.username || '');
  const [offlineSkinPath, setOfflineSkinPath] = useState(local?.skinPath || '');

  useEffect(() => {
    setOfflineUsername(local?.username || '');
    setOfflineSkinPath(local?.skinPath || '');
  }, [local?.username, local?.skinPath]);

  useEffect(() => {
    if (!prompt) return undefined;
    let cancelled = false;
    let timer = 0;
    const tick = async () => {
      try {
        const result = await window.sytronic.pollMinecraftLogin();
        if (cancelled) return;
        if (result.status === 'success') {
          setPrompt(null);
          await app.refresh();
          app.toast(t('minecraft.signedIn'), result.account.name, 'success');
          return;
        }
        if (result.status === 'pending' || result.status === 'slow_down') {
          timer = window.setTimeout(() => void tick(), Math.max(1, prompt.interval) * 1000);
          return;
        }
        setPrompt(null);
        setError(t(result.status === 'expired' ? 'minecraft.codeExpired' : 'minecraft.declined'));
      } catch (caught) {
        if (cancelled) return;
        setPrompt(null);
        setError(app.cleanError(caught));
      }
    };
    timer = window.setTimeout(() => void tick(), Math.max(1, prompt.interval) * 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [prompt]);

  const start = async () => {
    if (busy || prompt) return;
    setBusy(true);
    setError(null);
    try {
      const next = await window.sytronic.startMinecraftLogin();
      setPrompt(next);
    } catch (caught) {
      setError(app.cleanError(caught));
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await window.sytronic.logoutMinecraft();
      await app.refresh();
    } catch (caught) {
      setError(app.cleanError(caught));
    } finally {
      setBusy(false);
    }
  };

  const switchMode = async (next: 'online' | 'offline') => {
    if (next === mode || switchingMode) return;
    setSwitchingMode(true);
    setError(null);
    setPrompt(null);
    try {
      await window.sytronic.setMinecraftAccountMode(next);
      await app.refresh();
    } catch (caught) {
      setError(app.cleanError(caught));
    } finally {
      setSwitchingMode(false);
    }
  };

  const pickSkin = async () => {
    try {
      const chosen = await window.sytronic.pickMinecraftSkin();
      if (chosen) setOfflineSkinPath(chosen);
    } catch (caught) {
      setError(app.cleanError(caught));
    }
  };

  const saveOffline = async () => {
    if (savingOffline || !offlineUsername.trim()) return;
    setSavingOffline(true);
    setError(null);
    try {
      await window.sytronic.saveMinecraftOfflineAccount({ username: offlineUsername, skinPath: offlineSkinPath });
      await app.refresh();
      app.toast(t('minecraft.offlineSaved'), offlineUsername.trim(), 'success');
    } catch (caught) {
      setError(app.cleanError(caught));
    } finally {
      setSavingOffline(false);
    }
  };

  return (
    <section className="panel minecraft-account-panel">
      <div className="minecraft-account-head">
        <div className="minecraft-account-copy">
          <h2>
            {t('minecraft.accountPanelTitle')}
            {profile.minecraftVersion ? <span className="minecraft-version-tag">{profile.minecraftVersion}</span> : null}
          </h2>
          <p>{t(mode === 'offline' ? 'minecraft.offlineBody' : 'minecraft.accountBody')}</p>
        </div>
        <div className="minecraft-account-actions">
          <div className="segmented minecraft-mode-switch" role="group" aria-label={t('minecraft.modeLabel')}>
            <button
              type="button"
              className={mode === 'online' ? 'is-selected' : ''}
              aria-pressed={mode === 'online'}
              disabled={switchingMode || busy || Boolean(prompt)}
              onClick={() => void switchMode('online')}
            >
              {t('minecraft.modeOnline')}
            </button>
            <button
              type="button"
              className={mode === 'offline' ? 'is-selected' : ''}
              aria-pressed={mode === 'offline'}
              disabled={switchingMode || busy || Boolean(prompt)}
              onClick={() => void switchMode('offline')}
            >
              {t('minecraft.modeOffline')}
            </button>
          </div>

          {mode === 'online' ? (
            account && account.mode === 'online' ? (
              <>
                <span className="minecraft-account-name">
                  <CheckCircle2 size={15} aria-hidden="true" />
                  <strong>{account.name}</strong>
                </span>
                <button type="button" className="btn btn-secondary btn-compact" disabled={busy} onClick={() => void signOut()}>
                  <LogOut size={14} />
                  <span>{t('minecraft.signOut')}</span>
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-primary btn-compact" disabled={busy || Boolean(prompt)} onClick={() => void start()}>
                {busy ? <Spinner size={13} /> : <LogIn size={14} />}
                <span>{t(busy ? 'minecraft.signingIn' : 'minecraft.signIn')}</span>
              </button>
            )
          ) : account && account.mode === 'offline' ? (
            <span className="minecraft-account-name">
              <CheckCircle2 size={15} aria-hidden="true" />
              <strong>{account.name}</strong>
            </span>
          ) : null}
        </div>
      </div>

      {mode === 'offline' ? (
        <div className="minecraft-offline-form">
          <div className="minecraft-offline-fields">
            <div className="form-field">
              <label className="field-label" htmlFor="mc-offline-username">
                {t('minecraft.offlineUsername')}
              </label>
              <input
                id="mc-offline-username"
                className="text-input"
                value={offlineUsername}
                onChange={(event) => {
                  setOfflineUsername(event.target.value);
                  if (error) setError(null);
                }}
                placeholder="Player"
                maxLength={16}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            <div className="form-field">
              <label className="field-label" htmlFor="mc-offline-skin">
                {t('minecraft.offlineSkin')} <span className="field-optional">{t('game.optional')}</span>
              </label>
              <div className="path-input-row">
                <input
                  id="mc-offline-skin"
                  className="text-input path-input"
                  value={offlineSkinPath}
                  onChange={(event) => setOfflineSkinPath(event.target.value)}
                  placeholder={t('minecraft.offlineSkinPlaceholder')}
                  autoComplete="off"
                  spellCheck={false}
                />
                <button type="button" className="btn btn-secondary btn-compact" onClick={() => void pickSkin()}>
                  <FolderOpen size={14} />
                  <span>{t('common.browse')}</span>
                </button>
              </div>
            </div>
          </div>
          <p className="field-help minecraft-offline-help">{t('minecraft.offlineSkinHelp')}</p>
          <div className="minecraft-offline-actions">
            <button
              id="mc-offline-save"
              type="button"
              className="btn btn-primary btn-compact"
              disabled={savingOffline || !offlineUsername.trim()}
              onClick={() => void saveOffline()}
            >
              {savingOffline ? <Spinner size={13} /> : <Save size={14} />}
              <span>{t('minecraft.saveOffline')}</span>
            </button>
            {account && account.mode === 'offline' ? (
              <span className="minecraft-offline-ready">{t('minecraft.offlineReady', { name: account.name })}</span>
            ) : null}
          </div>
        </div>
      ) : null}

      {prompt ? (
        <div className="minecraft-login-box" role="status">
          <div className="minecraft-login-copy">
            <strong>{t('minecraft.loginTitle')}</strong>
            <p>{t('minecraft.loginBody')}</p>
            <code className="minecraft-user-code">{prompt.userCode}</code>
          </div>
          <div className="minecraft-login-actions">
            <button type="button" className="btn btn-secondary btn-compact" onClick={() => void window.sytronic.openMinecraftLogin()}>
              <ExternalLink size={14} />
              <span>{t('minecraft.openLoginPage')}</span>
            </button>
            <button type="button" className="btn btn-secondary btn-compact" onClick={() => setPrompt(null)}>
              <X size={14} />
              <span>{t('minecraft.cancelLogin')}</span>
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="minecraft-account-error" role="alert">
          <CircleAlert size={15} aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}
    </section>
  );
}
