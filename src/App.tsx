import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppContext, type AppModel, type ModalState, type RunOptions, type ToastItem, type ToastTone } from './app-context';
import { effectiveLanguage, LOCALES, normalizeLanguage, translate } from '../shared/i18n.js';
import { ClosePromptModal } from './components/ClosePromptModal';
import { GameModal } from './components/GameModal';
import { ModDetailDrawer } from './components/ModDetailDrawer';
import { AddModsModal, ConfirmModal } from './components/SimpleModals';
import { StartupUpdateModal } from './components/StartupUpdateModal';
import { PageTopBar, Sidebar, TitleBar, Toasts } from './components/Chrome';
import { Logo, Spinner } from './components/ui';
import { cleanError } from './lib/errors';
import { ActivityPage } from './pages/ActivityPage';
import { LibraryPage } from './pages/LibraryPage';
import { MinecraftProfilePage } from './pages/MinecraftProfilePage';
import { AccountPage } from './pages/AccountPage';
import { OverviewPage } from './pages/OverviewPage';
import { SettingsPage } from './pages/SettingsPage';
import type { Bootstrap, Mod, Page, UpdateCheckResult } from './types';

export default function App() {
  const [data, setData] = useState<Bootstrap | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [page, setPage] = useState<Page>('overview');
  const [modal, setModal] = useState<ModalState>(null);
  const [closePromptOpen, setClosePromptOpen] = useState(false);
  const [startupUpdate, setStartupUpdate] = useState<UpdateCheckResult | null>(null);
  const startupUpdateChecked = useRef(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeq = useRef(0);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback((title: string, detail?: string, tone: ToastTone = 'neutral') => {
    const id = (toastSeq.current += 1);
    setToasts((current) => [...current.slice(-3), { id, title, detail, tone }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id));
    }, tone === 'error' ? 8000 : 5200);
  }, []);

  useEffect(() => {
    const bridge = window.sytronic;
    if (!bridge) return;
    let mounted = true;
    bridge
      .bootstrap()
      .then((initial) => {
        if (mounted) setData(initial);
      })
      .catch((caught) => {
        if (mounted) setFatal(cleanError(caught));
      });
    const offState = bridge.onState((next) => setData(next));
    const offCloseRequest = bridge.onCloseRequest(() => setClosePromptOpen(true));
    return () => {
      mounted = false;
      offState?.();
      offCloseRequest?.();
    };
  }, []);

  const language = data
    ? effectiveLanguage(data.workspace.settings.language, data.runtime.systemLanguage)
    : normalizeLanguage(typeof navigator !== 'undefined' ? navigator.language : 'en');
  const locale = LOCALES[language];
  const booted = Boolean(data);

  const t = useCallback(
    (key: string, params: Record<string, string | number> = {}) => translate(language, key, params),
    [language],
  );

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    if (!booted) return undefined;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || startupUpdateChecked.current) return;
      startupUpdateChecked.current = true;
      window.sytronic
        .checkForUpdates()
        .then((result) => {
          if (!cancelled && result.available) setStartupUpdate(result);
        })
        .catch(() => {
          /* Startup update checks are best-effort and never block the app. */
        });
    }, 700);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [booted]);

  const refresh = useCallback(async () => {
    try {
      const next = await window.sytronic.bootstrap();
      setData(next);
    } catch (caught) {
      toast(t('app.refreshError'), cleanError(caught), 'error');
    }
  }, [t, toast]);

  const run = useCallback(
    async <T,>(task: () => Promise<T>, options: RunOptions<T> = {}): Promise<T | undefined> => {
      try {
        const result = await task();
        if (options.successTitle) {
          const detail =
            typeof options.successDetail === 'function' ? options.successDetail(result) : options.successDetail;
          toast(options.successTitle, detail, 'success');
        }
        return result;
      } catch (caught) {
        const message = cleanError(caught);
        toast(options.errorTitle || t('app.actionFailed'), message, 'error');
        options.onError?.(message);
        return undefined;
      }
    },
    [t, toast],
  );

  const activeProfile = useMemo(() => {
    if (!data) return null;
    return (
      data.workspace.profiles.find((profile) => profile.id === data.workspace.activeProfileId) ||
      data.workspace.profiles[0] ||
      null
    );
  }, [data]);

  useEffect(() => {
    if (page === 'minecraftProfile' && activeProfile?.presetId !== 'minecraft') setPage('overview');
  }, [page, activeProfile]);

  const activeMods = useMemo(() => {
    if (!data || !activeProfile) return [];
    return data.workspace.mods.filter((mod) => mod.profileId === activeProfile.id);
  }, [data, activeProfile]);

  const isRunning = useCallback(
    (profileId: string) => Boolean(data?.runtime.runningProfileIds.includes(profileId)),
    [data],
  );

  const setActiveProfile = useCallback(
    async (profileId: string) => {
      await run(() => window.sytronic.setActiveGame(profileId), { errorTitle: t('app.switchProfileError') });
    },
    [run, t],
  );

  const toggleMod = useCallback(
    async (mod: Mod, enabled: boolean) => {
      await run(() => window.sytronic.toggleMod(mod.id, enabled), {
        errorTitle: enabled ? t('app.armModError') : t('app.disarmModError'),
      });
    },
    [run, t],
  );

  const closeModal = useCallback(() => setModal(null), []);

  if (!data) {
    return (
      <div className="boot-screen">
        <TitleBar />
        <div className="boot-center">
          <Logo size={40} />
          <h1>Sytronic Runner</h1>
          {fatal || !window.sytronic ? (
            <>
              <p className="boot-error">{fatal || t('app.desktopOnly')}</p>
              <button type="button" className="btn btn-secondary" onClick={() => window.location.reload()}>
                {t('app.tryAgain')}
              </button>
            </>
          ) : (
            <p className="boot-status">
              <Spinner size={14} />
              <span>{t('app.openingWorkspace')}</span>
            </p>
          )}
        </div>
      </div>
    );
  }

  const model: AppModel = {
    data,
    language,
    locale,
    t,
    page,
    setPage,
    activeProfile,
    activeMods,
    isRunning,
    modal,
    setModal,
    toast,
    run,
    refresh,
    setActiveProfile,
    toggleMod,
    cleanError,
  };

  let pageContent;
  switch (page) {
    case 'library':
      pageContent = <LibraryPage />;
      break;
    case 'activity':
      pageContent = <ActivityPage />;
      break;
    case 'settings':
      pageContent = <SettingsPage />;
      break;
    case 'minecraftProfile':
      pageContent = <MinecraftProfilePage />;
      break;
    case 'cloud':
      pageContent = <AccountPage />;
      break;
    default:
      pageContent = <OverviewPage />;
  }

  const detailMod = modal?.type === 'modDetail' ? data.workspace.mods.find((mod) => mod.id === modal.modId) || null : null;
  const editingProfile =
    modal?.type === 'game' && modal.profileId
      ? data.workspace.profiles.find((profile) => profile.id === modal.profileId) || null
      : null;

  return (
    <AppContext.Provider value={model}>
      <div className="app-shell">
        <TitleBar />
        <Sidebar />
        <main className="main-shell">
          <PageTopBar />
          <div className="page-scroll" key={page}>
            {pageContent}
          </div>
        </main>

        {modal?.type === 'game' ? (
          <GameModal key={modal.profileId || 'new'} profile={editingProfile} onClose={closeModal} />
        ) : null}
        {modal?.type === 'addMods' ? <AddModsModal onClose={closeModal} /> : null}
        {modal?.type === 'confirm' ? <ConfirmModal modal={modal} onClose={closeModal} /> : null}
        {detailMod ? <ModDetailDrawer modId={detailMod.id} onClose={closeModal} /> : null}
        {closePromptOpen ? <ClosePromptModal onClose={() => setClosePromptOpen(false)} /> : null}
        {startupUpdate ? <StartupUpdateModal result={startupUpdate} onClose={() => setStartupUpdate(null)} /> : null}

        <Toasts items={toasts} onDismiss={dismissToast} />
      </div>
    </AppContext.Provider>
  );
}
