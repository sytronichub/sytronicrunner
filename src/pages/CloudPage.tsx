import { useEffect, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  ExternalLink,
  LogIn,
  LogOut,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../app-context';
import { PageHead } from '../components/PageHead';
import { Spinner } from '../components/ui';
import { formatBytes, formatDate } from '../lib/format';
import type { CloudBackupSummary, CloudLoginPrompt, CloudOverview } from '../types';

function durationParts(seconds: number) {
  const value = Math.max(0, Math.round(Number(seconds) || 0));
  return { hours: Math.floor(value / 3600), minutes: Math.floor((value % 3600) / 60) };
}

export function CloudPage() {
  const app = useApp();
  const { t } = app;
  const cloud = app.data.runtime.cloud;
  const playtime = app.data.runtime.playtime;
  const [prompt, setPrompt] = useState<CloudLoginPrompt | null>(null);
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
        const result = await window.sytronic.cloudLoginPoll();
        if (cancelled) return;
        if (result.status === 'success') {
          setPrompt(null);
          await app.refresh();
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
  }, [prompt]);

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

  const playtimeCard = (
    <section className="panel cloud-card cloud-playtime-card">
      <div className="cloud-card-heading">
        <span className="cloud-card-icon"><Cloud size={18} /></span>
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
                <strong>{session.gameName}</strong>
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
              <span>{game.gameName}</span>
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
    <div className="page page--cloud">
      <PageHead title={t('cloud.title')} subtitle={t('cloud.subtitle')} />
      {error ? <div className="cloud-error form-error" role="alert">{error}</div> : null}

      {!cloud.signedIn ? (
        <div className="cloud-grid cloud-grid--signed-out">
          <section className="panel cloud-card cloud-signin-card">
            <span className="cloud-hero-icon"><Cloud size={26} /></span>
            <h2>{t('cloud.signInTitle')}</h2>
            <p className="settings-intro">{t('cloud.signInBody')}</p>
            {!prompt ? (
              <button type="button" id="cloud-sign-in" className="btn btn-primary" disabled={signingIn} onClick={() => void startSignIn()}>
                {signingIn ? <Spinner size={14} /> : <LogIn size={15} />}
                <span>{signingIn ? t('cloud.signingIn') : t('cloud.signIn')}</span>
              </button>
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
          <section className="panel cloud-account-panel">
            <div className="cloud-account-identity">
              <span className="cloud-avatar">{(cloud.user?.displayName || 'S').slice(0, 1).toUpperCase()}</span>
              <div>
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
