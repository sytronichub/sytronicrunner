import { useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, ExternalLink, LogIn, LogOut, X } from 'lucide-react';
import { useApp } from '../app-context';
import type { GameProfile, MinecraftLoginPrompt } from '../types';
import { Spinner } from './ui';

export function MinecraftAccountPanel({ profile }: { profile: GameProfile }) {
  const app = useApp();
  const { t } = app;
  const account = app.data.runtime.minecraftAccount;
  const [prompt, setPrompt] = useState<MinecraftLoginPrompt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <section className="panel minecraft-account-panel">
      <div className="minecraft-account-head">
        <div className="minecraft-account-copy">
          <h2>
            {t('minecraft.accountTitle')}
            {profile.minecraftVersion ? <span className="minecraft-version-tag">{profile.minecraftVersion}</span> : null}
          </h2>
          <p>{t('minecraft.accountBody')}</p>
        </div>
        <div className="minecraft-account-actions">
          {account ? (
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
          )}
        </div>
      </div>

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
