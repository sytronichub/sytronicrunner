import { useEffect, useState } from 'react';
import {
  Check,
  Clock,
  Cloud,
  Copy,
  ExternalLink,
  Link2,
  LogOut,
  RefreshCw,
  RotateCcw,
  Trash2,
  Unlink,
  User,
  X,
} from 'lucide-react';
import { useApp } from '../app-context';
import { PageHead } from '../components/PageHead';
import { Spinner, Switch } from '../components/ui';
import { formatBytes, formatDate } from '../lib/format';
import type { CloudBackupSummary, CloudLoginPrompt, CloudOverview } from '../types';
import { gameDisplayLabel } from '../../shared/game-display.js';
import { accountDisplayName } from '../../shared/account-name.js';
import sytronicLogo from '../assets/sytronic-hub-logo.png';

function MicrosoftLogo({ size = 16 }: { size?: number }) {
  return (
    <svg className="provider-logo provider-logo--microsoft" width={size} height={size} viewBox="0 0 23 23" aria-hidden="true">
      <path fill="#F25022" d="M1 1h10v10H1z" />
      <path fill="#7FBA00" d="M12 1h10v10H12z" />
      <path fill="#00A4EF" d="M1 12h10v10H1z" />
      <path fill="#FFB900" d="M12 12h10v10H12z" />
    </svg>
  );
}

function SytronicLogo({ size = 16 }: { size?: number }) {
  return (
    <img
      className="provider-logo provider-logo--sytronic"
      src={sytronicLogo}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
    />
  );
}

function durationParts(seconds: number) {
  const value = Math.max(0, Math.round(Number(seconds) || 0));
  return { hours: Math.floor(value / 3600), minutes: Math.floor((value % 3600) / 60) };
}

export function AccountPage() {
  const app = useApp();
  const { t } = app;
  const cloud = app.data.runtime.cloud;
  const playtime = app.data.runtime.playtime;
  const hub = cloud.hub || { linked: false, hub: null, sharing: { playtime: false, status: false }, linkedAt: null };
  const labelGame = (profileId: string, fallbackName: string) =>
    gameDisplayLabel(
      app.data.workspace.profiles.find((profile) => profile.id === profileId),
      app.data.presets,
      fallbackName,
    );
  const [prompt, setPrompt] = useState<CloudLoginPrompt | null>(null);
  const [promptMode, setPromptMode] = useState<'login' | 'microsoft-link'>('login');
  const [microsoftBusy, setMicrosoftBusy] = useState<'binding' | 'unbinding' | null>(null);
  const [hubFlow, setHubFlow] = useState<{ pollToken: string; expiresAt: string; mode: 'login' | 'link' } | null>(null);
  const [hubBusy, setHubBusy] = useState<'login' | 'link' | 'sharing' | 'unlink' | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [overview, setOverview] = useState<CloudOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!cloud.signedIn) {
      setOverview(null);
      setError(null);
      return undefined;
    }
    setLoadingOverview(true);
    setError(null);
    void window.sytronic
      .cloudOverview()
      .then((next) => {
        if (!cancelled) setOverview(next);
      })
      .catch((caught) => {
        if (!cancelled) setError(app.cleanError(caught));
      })
      .finally(() => {
        if (!cancelled) setLoadingOverview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cloud.signedIn, cloud.user?.id]);

  useEffect(() => {
    setCodeCopied(false);
  }, [prompt?.userCode]);

  useEffect(() => {
    if (!prompt) return undefined;
    let cancelled = false;
    let timer = 0;
    const tick = async () => {
      try {
        const result = promptMode === 'microsoft-link'
          ? await window.sytronic.cloudMicrosoftLinkPoll()
          : await window.sytronic.cloudLoginPoll();
        if (cancelled) return;
        if (result.status === 'success') {
          setPrompt(null);
          await app.refresh();
          if (promptMode === 'microsoft-link') {
            try {
              setOverview(await window.sytronic.cloudOverview());
            } catch {
              /* The refreshed bootstrap state already carries the binding. */
            }
            app.toast(t('cloud.microsoftBindSuccess'), undefined, 'success');
            return;
          }
          app.toast(t('cloud.signInSuccess'), result.account.displayName, 'success');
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
  }, [prompt, promptMode]);

  useEffect(() => {
    if (!hubFlow) return undefined;
    let cancelled = false;
    let timer = 0;
    const tick = async () => {
      try {
        const result = await window.sytronic.cloudHubAuthPoll(hubFlow.pollToken);
        if (cancelled) return;
        if (result.status !== 'success') {
          if (result.status === 'pending') {
            timer = window.setTimeout(() => void tick(), 1500);
            return;
          }
          setHubFlow(null);
          setError(result.status === 'error' ? result.error : t('cloud.hubFlowExpired'));
          return;
        }
        setHubFlow(null);
        await app.refresh();
        const title = t(hubFlow.mode === 'login' ? 'cloud.hubLoginSuccess' : 'cloud.hubLinkSuccess');
        app.toast(title, accountDisplayName(result.user, result.hub) || undefined, 'success');
      } catch (caught) {
        if (cancelled) return;
        setHubFlow(null);
        setError(app.cleanError(caught));
      }
    };
    timer = window.setTimeout(() => void tick(), 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [hubFlow]);

  const refreshOverview = async () => {
    if (refreshing || !cloud.signedIn) return;
    setRefreshing(true);
    setError(null);
    try {
      setOverview(await window.sytronic.cloudOverview());
    } catch (caught) {
      setError(app.cleanError(caught));
    } finally {
      setRefreshing(false);
    }
  };

  const startSignIn = async () => {
    if (signingIn || prompt) return;
    setSigningIn(true);
    setError(null);
    try {
      const next = await window.sytronic.cloudLoginStart();
      setPromptMode('login');
      setPrompt(next);
      await window.sytronic.cloudOpenLogin();
    } catch (caught) {
      setError(app.cleanError(caught));
    } finally {
      setSigningIn(false);
    }
  };

  const cancelSignIn = async () => {
    setPrompt(null);
    await window.sytronic.cloudLoginCancel();
  };

  const startMicrosoftBind = async () => {
    if (signingIn || prompt || microsoftBusy) return;
    if (!hub.linked) {
      setError(t('cloud.microsoftLinkNeedsHub'));
      return;
    }
    setMicrosoftBusy('binding');
    setError(null);
    try {
      const next = await window.sytronic.cloudMicrosoftLinkStart();
      setPromptMode('microsoft-link');
      setPrompt(next);
      await window.sytronic.cloudOpenLogin();
    } catch (caught) {
      setError(app.cleanError(caught));
    } finally {
      setMicrosoftBusy(null);
    }
  };

  const unbindMicrosoft = async () => {
    if (microsoftBusy || hubBusy || !microsoftLinked) return;
    if (!hub.linked) {
      app.toast(t('cloud.microsoftUnbindFailed'), t('cloud.microsoftLinkNeedsHub'), 'error');
      return;
    }
    if (!window.confirm(t('cloud.microsoftUnbindConfirm'))) return;
    setMicrosoftBusy('unbinding');
    setError(null);
    try {
      await window.sytronic.cloudMicrosoftUnlink();
      await app.refresh();
      try {
        setOverview(await window.sytronic.cloudOverview());
      } catch {
        /* The binding already changed; the next refresh can reconcile counts. */
      }
      app.toast(t('cloud.microsoftUnbindSuccess'), undefined, 'success');
    } catch (caught) {
      app.toast(t('cloud.microsoftUnbindFailed'), app.cleanError(caught), 'error');
    } finally {
      setMicrosoftBusy(null);
    }
  };

  const startHubFlow = async (mode: 'login' | 'link') => {
    if (hubBusy || hubFlow) return;
    setHubBusy(mode);
    setError(null);
    try {
      const started = mode === 'login'
        ? await window.sytronic.cloudHubLoginStart()
        : await window.sytronic.cloudHubLinkStart();
      setHubFlow({ pollToken: started.pollToken, expiresAt: started.expiresAt, mode });
    } catch (caught) {
      setError(app.cleanError(caught));
    } finally {
      setHubBusy(null);
    }
  };

  const updateHubSharing = async (sharePlaytime: boolean, shareStatus: boolean) => {
    if (hubBusy) return;
    setHubBusy('sharing');
    setError(null);
    try {
      await window.sytronic.cloudHubSharingSet({ sharePlaytime, shareStatus });
      await app.refresh();
    } catch (caught) {
      app.toast(t('cloud.hubUpdateFailed'), app.cleanError(caught), 'error');
    } finally {
      setHubBusy(null);
    }
  };

  const unlinkHub = async () => {
    if (hubBusy || !window.confirm(t('cloud.hubUnlinkConfirm'))) return;
    setHubBusy('unlink');
    setError(null);
    try {
      await window.sytronic.cloudHubUnlink();
      await app.refresh();
      app.toast(t('cloud.hubUnlinked'), undefined, 'success');
    } catch (caught) {
      app.toast(t('cloud.hubUnlinkFailed'), app.cleanError(caught), 'error');
    } finally {
      setHubBusy(null);
    }
  };

  const copyLoginCode = async (code: string) => {
    try {
      await window.sytronic.copyText(code);
      setCodeCopied(true);
      window.setTimeout(() => setCodeCopied(false), 2000);
    } catch (caught) {
      setError(app.cleanError(caught));
    }
  };

  const signOut = async () => {
    if (!window.confirm(t('cloud.signOutConfirm'))) return;
    setError(null);
    setHubFlow(null);
    try {
      await window.sytronic.cloudLogout();
      await app.refresh();
      setOverview(null);
    } catch (caught) {
      setError(app.cleanError(caught));
    }
  };

  const createBackup = async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    setError(null);
    try {
      const created = await window.sytronic.cloudBackupCreate();
      setOverview(await window.sytronic.cloudOverview());
      app.toast(t('cloud.backupCreated'), t('cloud.backupCreatedDetail', { name: created.name }), 'success');
    } catch (caught) {
      app.toast(t('cloud.backupFailed'), app.cleanError(caught), 'error');
    } finally {
      setBackupBusy(false);
    }
  };

  const restoreBackup = (backup: CloudBackupSummary) => {
    app.setModal({
      type: 'confirm',
      title: t('cloud.backupRestoreTitle'),
      body: t('cloud.backupRestoreBody'),
      confirmLabel: t('cloud.backupRestoreConfirm'),
      tone: 'danger',
      onConfirm: async () => {
        try {
          const result = await window.sytronic.cloudBackupRestore(backup.id);
          await app.refresh();
          app.toast(
            t('cloud.backupRestored'),
            t('cloud.backupRestoredDetail', { count: result.restoredProfiles }),
            'success',
          );
        } catch (caught) {
          app.toast(t('cloud.backupRestoreFailed'), app.cleanError(caught), 'error');
          throw caught;
        }
      },
    });
  };

  const deleteBackup = (backup: CloudBackupSummary) => {
    app.setModal({
      type: 'confirm',
      title: t('cloud.backupDeleteTitle'),
      body: t('cloud.backupDeleteBody'),
      confirmLabel: t('cloud.backupDeleteConfirm'),
      tone: 'danger',
      onConfirm: async () => {
        try {
          await window.sytronic.cloudBackupDelete(backup.id);
          await refreshOverview();
          app.toast(t('cloud.backupDeleted'), backup.name, 'success');
        } catch (caught) {
          app.toast(t('cloud.backupDeleteFailed'), app.cleanError(caught), 'error');
          throw caught;
        }
      },
    });
  };

  const deleteCloudAccount = () => {
    app.setModal({
      type: 'confirm',
      title: t('cloud.deleteAccountTitle'),
      body: t('cloud.deleteAccountBody'),
      confirmLabel: t('cloud.deleteAccountConfirm'),
      tone: 'danger',
      onConfirm: async () => {
        try {
          await window.sytronic.cloudDeleteAccount();
          await app.refresh();
          setOverview(null);
          app.toast(t('cloud.deleteAccountDone'), undefined, 'success');
        } catch (caught) {
          app.toast(t('cloud.deleteAccountFailed'), app.cleanError(caught), 'error');
          throw caught;
        }
      },
    });
  };

  const localGames = [...playtime.games].sort((left, right) => right.totalSeconds - left.totalSeconds);
  const localTotal = durationParts(playtime.totalSeconds);
  const cloudTotal = durationParts(overview?.playtime.totalSeconds || 0);
  const signInMethod = cloud.signInMethod || overview?.signInMethod || null;
  const microsoftLinked = cloud.microsoftLinked ?? overview?.microsoftLinked ?? false;
  const avatarUrl =
    signInMethod === 'hub'
      ? hub.hub?.avatarUrl || cloud.avatarDataUrl
      : cloud.avatarDataUrl || hub.hub?.avatarUrl;

  const playtimeCard = (
    <section className="panel cloud-card cloud-playtime-card">
      <div className="cloud-card-heading">
        <span className="cloud-card-icon"><Clock size={18} /></span>
        <div>
          <h2>{t('cloud.playtimeTitle')}</h2>
          <p>{t(cloud.signedIn ? 'cloud.playtimeCloudHint' : 'cloud.playtimeLocalHint')}</p>
        </div>
      </div>
      <div className="cloud-active-list">
        <strong>{t('cloud.currentlyPlaying')}</strong>
        {playtime.active.length === 0 ? (
          <p className="cloud-muted">{t('cloud.noActive')}</p>
        ) : (
          playtime.active.map((session) => {
            const minutes = Math.max(0, Math.floor((now - Date.parse(session.startedAt)) / 60_000));
            return (
              <div className="cloud-active-row" key={session.profileId}>
                <span className="status-dot status-dot--orange status-dot--pulse" />
                <strong>{labelGame(session.profileId, session.gameName)}</strong>
                <span>{minutes < 1 ? t('cloud.sessionJustStarted') : t('cloud.sessionDuration', { minutes })}</span>
              </div>
            );
          })
        )}
      </div>
      <div className="cloud-totals">
        <div>
          <span>{t('cloud.localTotal')}</span>
          <strong>{t('cloud.totalDuration', localTotal)}</strong>
        </div>
        {cloud.signedIn ? (
          <div>
            <span>{t('cloud.cloudTotal')}</span>
            <strong>{t('cloud.totalDuration', cloudTotal)}</strong>
          </div>
        ) : null}
      </div>
      {playtime.pendingCount > 0 ? (
        <p className="cloud-muted cloud-pending">{t('cloud.pendingUploads', { count: playtime.pendingCount })}</p>
      ) : null}
      {localGames.length ? (
        <div className="cloud-game-list">
          <strong>{t('cloud.byGame')}</strong>
          {localGames.map((game) => (
            <div className="cloud-game-row" key={game.profileId}>
              <span>{labelGame(game.profileId, game.gameName)}</span>
              <span>{t('cloud.totalDuration', durationParts(game.totalSeconds))}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="cloud-muted cloud-empty">{t('cloud.noPlaytime')}</p>
      )}
    </section>
  );

  return (
    <div className="page page--account">
      <PageHead title={t('cloud.title')} subtitle={t('cloud.subtitle')} />
      {error ? <div className="cloud-error form-error" role="alert">{error}</div> : null}
      {hubFlow ? (
        <div className="panel cloud-hub-wait" role="status">
          <Spinner size={18} />
          <div>
            <strong>{t(hubFlow.mode === 'login' ? 'cloud.hubWaitingLogin' : 'cloud.hubWaitingLink')}</strong>
            <p>{t('cloud.hubWaitingBody')}</p>
          </div>
          <button type="button" className="btn btn-secondary btn-compact" onClick={() => setHubFlow(null)}>
            <X size={14} />
            <span>{t('minecraft.cancelLogin')}</span>
          </button>
        </div>
      ) : null}
      {prompt && cloud.signedIn ? (
        <section className="panel cloud-binding-prompt" role="status">
          <strong>{t(promptMode === 'microsoft-link' ? 'cloud.microsoftBindPromptTitle' : 'minecraft.loginTitle')}</strong>
          <p>{t('minecraft.loginBody')}</p>
          <div className="cloud-login-code-row">
            <code className="cloud-user-code">{prompt.userCode}</code>
            <button type="button" className="btn btn-secondary btn-compact" onClick={() => void copyLoginCode(prompt.userCode)}>
              {codeCopied ? <Check size={14} /> : <Copy size={14} />}
              <span>{t(codeCopied ? 'minecraft.codeCopied' : 'minecraft.copyCode')}</span>
            </button>
          </div>
          <div className="cloud-login-actions">
            <button type="button" className="btn btn-secondary btn-compact" onClick={() => void window.sytronic.cloudOpenLogin()}>
              <ExternalLink size={14} />
              <span>{t('minecraft.openLoginPage')}</span>
            </button>
            <button type="button" className="btn btn-secondary btn-compact" onClick={() => void cancelSignIn()}>
              <X size={14} />
              <span>{t('minecraft.cancelLogin')}</span>
            </button>
          </div>
        </section>
      ) : null}

      {!cloud.signedIn ? (
        <div className="cloud-grid cloud-grid--signed-out">
          <section className="panel cloud-card cloud-signin-card">
            <span className="cloud-hero-icon"><User size={26} /></span>
            <h2>{t('cloud.signInTitle')}</h2>
            <p className="settings-intro">{t('cloud.signInBody')}</p>
            {!prompt ? (
              <div className="cloud-sign-in-actions">
                <button type="button" id="cloud-sign-in" className="btn btn-primary" disabled={signingIn || Boolean(hubFlow) || Boolean(hubBusy)} onClick={() => void startSignIn()}>
                  {signingIn ? <Spinner size={14} /> : <MicrosoftLogo size={15} />}
                  <span>{signingIn ? t('cloud.signingIn') : t('cloud.signIn')}</span>
                </button>
                <button type="button" id="cloud-hub-sign-in" className="btn btn-secondary" disabled={Boolean(hubFlow) || Boolean(hubBusy) || signingIn} onClick={() => void startHubFlow('login')}>
                  {hubBusy === 'login' ? <Spinner size={14} /> : <SytronicLogo size={16} />}
                  <span>{hubBusy === 'login' ? t('cloud.hubSigningIn') : t('cloud.hubSignIn')}</span>
                </button>
              </div>
            ) : (
              <div className="cloud-login-box" role="status">
                <strong>{t('minecraft.loginTitle')}</strong>
                <p>{t('minecraft.loginBody')}</p>
                <div className="cloud-login-code-row">
                  <code className="cloud-user-code">{prompt.userCode}</code>
                  <button type="button" className="btn btn-secondary btn-compact" onClick={() => void copyLoginCode(prompt.userCode)}>
                    {codeCopied ? <Check size={14} /> : <Copy size={14} />}
                    <span>{t(codeCopied ? 'minecraft.codeCopied' : 'minecraft.copyCode')}</span>
                  </button>
                </div>
                <div className="cloud-login-actions">
                  <button type="button" className="btn btn-secondary btn-compact" onClick={() => void window.sytronic.cloudOpenLogin()}>
                    <ExternalLink size={14} />
                    <span>{t('minecraft.openLoginPage')}</span>
                  </button>
                  <button type="button" className="btn btn-secondary btn-compact" onClick={() => void cancelSignIn()}>
                    <X size={14} />
                    <span>{t('minecraft.cancelLogin')}</span>
                  </button>
                </div>
              </div>
            )}
          </section>
          {playtimeCard}
        </div>
      ) : (
        <>
          <section className="panel cloud-account-panel cloud-account-hero">
            <div className="cloud-account-identity">
              <span className="cloud-avatar cloud-avatar--lg" aria-hidden="true">
                <span>{(cloud.user?.displayName || 'S').slice(0, 1).toUpperCase()}</span>
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt=""
                    onError={(event) => {
                      event.currentTarget.style.display = 'none';
                    }}
                  />
                ) : null}
              </span>
              <div className="cloud-account-copy">
                <div className="cloud-account-caption-row">
                  <span className="cloud-account-caption">{t('cloud.accountCaption')}</span>
                  {signInMethod ? (
                    <span className={`cloud-login-method cloud-login-method--${signInMethod}`}>
                      {signInMethod === 'hub' ? <SytronicLogo size={12} /> : <MicrosoftLogo size={12} />}
                      <span>{t(signInMethod === 'hub' ? 'cloud.loginMethodHub' : 'cloud.loginMethodMicrosoft')}</span>
                    </span>
                  ) : null}
                </div>
                <h2>{cloud.user?.displayName || t('cloud.accountTitle')}</h2>
                <p>{cloud.user?.email || t('cloud.accountHint')}</p>
              </div>
            </div>
            <div className="cloud-account-actions">
              <button type="button" className="btn btn-secondary btn-compact" disabled={refreshing || loadingOverview} onClick={() => void refreshOverview()}>
                {refreshing ? <Spinner size={13} /> : <RefreshCw size={14} />}
                <span>{t('cloud.refresh')}</span>
              </button>
              <button type="button" className="btn btn-secondary btn-compact" onClick={() => void signOut()}>
                <LogOut size={14} />
                <span>{t('cloud.signOut')}</span>
              </button>
            </div>
          </section>
          <section className="panel cloud-binding-panel">
            <div className="cloud-binding-heading">
              <span className="cloud-card-icon"><Link2 size={18} /></span>
              <div>
                <h2>{t('cloud.bindingTitle')}</h2>
                <p>{t('cloud.bindingHint')}</p>
              </div>
            </div>
            <div className="cloud-binding-list">
              <div className="cloud-binding-row">
                <div className="cloud-binding-provider">
                  <span className="cloud-provider-mark"><MicrosoftLogo size={15} /></span>
                  <div>
                    <strong>Microsoft</strong>
                    <span>{microsoftLinked ? (cloud.user?.email || t('cloud.bindingConnected')) : t('cloud.bindingNotConnected')}</span>
                  </div>
                </div>
                {microsoftLinked ? (
                  <button
                    type="button"
                    className="btn btn-danger-quiet btn-compact cloud-binding-action"
                    disabled={Boolean(prompt) || Boolean(microsoftBusy) || Boolean(hubBusy)}
                    onClick={() => void unbindMicrosoft()}
                  >
                    {microsoftBusy === 'unbinding' ? <Spinner size={13} /> : <Unlink size={13} />}
                    <span>{t('cloud.unbind')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-compact cloud-binding-action"
                    disabled={Boolean(prompt) || Boolean(microsoftBusy) || Boolean(hubBusy) || signingIn}
                    onClick={() => void startMicrosoftBind()}
                  >
                    {microsoftBusy === 'binding' ? <Spinner size={13} /> : <Link2 size={13} />}
                    <span>{t('cloud.bind')}</span>
                  </button>
                )}
              </div>
              <div className="cloud-binding-row">
                <div className="cloud-binding-provider">
                  <span className="cloud-provider-mark cloud-provider-mark--hub"><SytronicLogo size={20} /></span>
                  <div>
                    <strong>Sytronic Account</strong>
                    <span>
                      {hub.linked && hub.hub
                        ? `@${hub.hub.username} · UID ${hub.hub.uid}`
                        : t('cloud.bindingNotConnected')}
                    </span>
                  </div>
                </div>
                {hub.linked ? (
                  <button
                    type="button"
                    className="btn btn-danger-quiet btn-compact cloud-binding-action"
                    disabled={Boolean(hubBusy) || Boolean(hubFlow) || Boolean(prompt) || Boolean(microsoftBusy)}
                    onClick={() => void unlinkHub()}
                  >
                    {hubBusy === 'unlink' ? <Spinner size={13} /> : <Unlink size={13} />}
                    <span>{t('cloud.unbind')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-compact cloud-binding-action"
                    disabled={Boolean(hubBusy) || Boolean(hubFlow) || Boolean(prompt) || Boolean(microsoftBusy) || signingIn}
                    onClick={() => void startHubFlow('link')}
                  >
                    {hubBusy === 'link' ? <Spinner size={13} /> : <Link2 size={13} />}
                    <span>{t('cloud.bind')}</span>
                  </button>
                )}
              </div>
            </div>
          </section>
          {hub.linked ? <section className="panel cloud-hub-panel">
            <div className="cloud-hub-heading">
              <span className="cloud-card-icon"><SytronicLogo size={18} /></span>
              <div>
                <h2>{t('cloud.hubTitle')}</h2>
                <p>{t('cloud.hubBody')}</p>
              </div>
            </div>
            <div className="cloud-hub-linked">
              <div className="cloud-hub-identity">
                <strong>{hub.hub?.nickname || t('cloud.hubTitle')}</strong>
                <span>{hub.hub?.username ? `@${hub.hub.username}` : ''}{hub.hub?.username ? ' · ' : ''}UID {hub.hub?.uid}</span>
              </div>
              <div className="cloud-hub-sharing">
                <div className="cloud-share-toggle">
                  <span>
                    <strong>{t('cloud.hubSharePlaytime')}</strong>
                    <small>{t('cloud.hubSharePlaytimeHint')}</small>
                  </span>
                  <Switch
                    checked={hub.sharing.playtime}
                    disabled={Boolean(hubBusy)}
                    label={t('cloud.hubSharePlaytime')}
                    onChange={(next) => void updateHubSharing(next, hub.sharing.status)}
                  />
                </div>
                <div className="cloud-share-toggle">
                  <span>
                    <strong>{t('cloud.hubShareStatus')}</strong>
                    <small>{t('cloud.hubShareStatusHint')}</small>
                  </span>
                  <Switch
                    checked={hub.sharing.status}
                    disabled={Boolean(hubBusy)}
                    label={t('cloud.hubShareStatus')}
                    onChange={(next) => void updateHubSharing(hub.sharing.playtime, next)}
                  />
                </div>
              </div>
              <p className="cloud-muted cloud-hub-note">{t('cloud.hubStorageNote')}</p>
            </div>
          </section> : null}
          <div className="cloud-grid">
            {playtimeCard}
            <section className="panel cloud-card cloud-backup-card">
              <div className="cloud-card-heading">
                <span className="cloud-card-icon"><RotateCcw size={18} /></span>
                <div>
                  <h2>{t('cloud.backupTitle')}</h2>
                  <p>{t('cloud.backupBody')}</p>
                </div>
              </div>
              <div className="cloud-backup-actions">
                <button type="button" id="cloud-backup-create" className="btn btn-primary btn-compact" disabled={backupBusy} onClick={() => void createBackup()}>
                  {backupBusy ? <Spinner size={14} /> : <Cloud size={14} />}
                  <span>{backupBusy ? t('cloud.backingUp') : t('cloud.backupButton')}</span>
                </button>
              </div>
              {loadingOverview && !overview ? <div className="cloud-loading"><Spinner size={16} /><span>{t('cloud.refreshing')}</span></div> : null}
              {overview && overview.backups.length === 0 ? <p className="cloud-muted cloud-empty">{t('cloud.backupEmpty')}</p> : null}
              {overview && overview.backups.length > 0 ? (
                <ul className="cloud-backup-list">
                  {overview.backups.map((backup) => (
                    <li key={backup.id}>
                      <div>
                        <strong>{backup.name}</strong>
                        <span>{formatDate(backup.createdAt, 'medium', app.locale)} · {formatBytes(backup.sizeBytes, app.locale)}</span>
                      </div>
                      <div className="cloud-backup-buttons">
                        <button type="button" className="btn btn-secondary btn-compact" onClick={() => restoreBackup(backup)}>
                          <RotateCcw size={13} />
                          <span>{t('cloud.backupRestore')}</span>
                        </button>
                        <button type="button" className="btn btn-danger-quiet btn-compact" onClick={() => deleteBackup(backup)}>
                          <Trash2 size={13} />
                          <span>{t('cloud.backupDelete')}</span>
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          </div>
          <section className="panel cloud-danger-panel">
            <div>
              <h2>{t('cloud.accountTitle')}</h2>
              <p className="settings-intro">{t('cloud.accountHint')}</p>
              <p className="cloud-muted">{t('cloud.deleteAccountBody')}</p>
            </div>
            <button type="button" className="btn btn-danger-quiet btn-compact" onClick={deleteCloudAccount}>
              <Trash2 size={14} />
              <span>{t('cloud.deleteAccount')}</span>
            </button>
          </section>
        </>
      )}
    </div>
  );
}
