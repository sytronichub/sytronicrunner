import { useEffect, useState } from 'react';
import { ArrowRight, FileArchive, FolderInput, LoaderCircle, Search, Upload } from 'lucide-react';
import type { ModrinthSearchHit } from '../types';
import { useApp, type ModalState } from '../app-context';
import { Modal, Spinner } from './ui';

// ---------------------------------------------------------------------- add mods

export function AddModsModal({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const { t } = app;
  const profile = app.activeProfile;
  const [busy, setBusy] = useState<'folder' | 'zip' | 'jar' | 'resourcepack' | 'shader' | 'modpack' | null>(null);
  const [browserOpen, setBrowserOpen] = useState(false);
  if (!profile) return null;
  const isMinecraft = profile.presetId === 'minecraft';

  const importFrom = async (kind: 'folder' | 'zip') => {
    if (busy) return;
    setBusy(kind);
    try {
      const result = await window.sytronic.importMods(profile.id, kind);
      if (result.cancelled) return;
      const added = result.added?.length ?? 0;
      if (added > 0) {
        app.toast(
          t(added === 1 ? 'toast.modsImportedOne' : 'toast.modsImportedOther', { count: added }),
          t('toast.modsImportedDetail', { name: profile.name }),
          'success',
        );
      } else {
        app.toast(t('toast.nothingImported'), t('toast.nothingImportedDetail'), 'neutral');
      }
      onClose();
    } catch (caught) {
      app.toast(t('toast.importFailed'), app.cleanError(caught), 'error');
    } finally {
      setBusy(null);
    }
  };

  const importMinecraft = async (kind: 'mod' | 'resourcepack' | 'shader') => {
    if (busy) return;
    setBusy(kind === 'mod' ? 'jar' : kind);
    try {
      const result = await window.sytronic.importMinecraftMods(profile.id, kind);
      if (result.cancelled) return;
      const added = result.added?.length ?? 0;
      if (added > 0) {
        app.toast(
          t(added === 1 ? 'toast.modsImportedOne' : 'toast.modsImportedOther', { count: added }),
          t('toast.modsImportedDetail', { name: profile.name }),
          'success',
        );
      } else {
        app.toast(t('toast.nothingImported'), t('toast.nothingImportedDetail'), 'neutral');
      }
      onClose();
    } catch (caught) {
      app.toast(t('toast.importFailed'), app.cleanError(caught), 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleMinecraftModpack = async (action: 'import' | 'export' | 'hmcl-export' | 'curseforge-export' | 'mcbbs-export') => {
    if (busy) return;
    setBusy('modpack');
    try {
      if (action === 'import') {
        const result = await window.sytronic.importMinecraftModpack(profile.id);
        if (result.cancelled) return;
        const added = result.added?.length ?? 0;
        app.toast(
          t(added === 1 ? 'toast.modsImportedOne' : 'toast.modsImportedOther', { count: added }),
          t('toast.modsImportedDetail', { name: profile.name }),
          'success',
        );
      } else if (action === 'export') {
        const result = await window.sytronic.exportMinecraftModpack(profile.id);
        if (result.cancelled) return;
        app.toast(
          t('toast.modpackExported'),
          t('toast.modpackExportedDetail', { count: result.files ?? 0, name: profile.name }),
          'success',
        );
      } else if (action === 'hmcl-export') {
        const result = await window.sytronic.exportHmclModpack(profile.id);
        if (result.cancelled) return;
        app.toast(
          t('toast.modpackExported'),
          t('toast.hmclPackExportedDetail', { count: result.files ?? 0, name: profile.name }),
          'success',
        );
      } else if (action === 'curseforge-export') {
        const result = await window.sytronic.exportCurseForgeModpack(profile.id);
        if (result.cancelled) return;
        app.toast(
          t('toast.modpackExported'),
          t('toast.curseforgePackExportedDetail', { count: result.files ?? 0, name: profile.name }),
          'success',
        );
      } else {
        const result = await window.sytronic.exportMcbbsModpack(profile.id);
        if (result.cancelled) return;
        app.toast(
          t('toast.modpackExported'),
          t('toast.mcbbsPackExportedDetail', { count: result.files ?? 0, name: profile.name }),
          'success',
        );
      }
      onClose();
    } catch (caught) {
      app.toast(t('toast.importFailed'), app.cleanError(caught), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      title={t('addMods.title')}
      description={t('addMods.description', { name: profile.name })}
      onClose={onClose}
      width={510}
      closeDisabled={Boolean(busy)}
    >
      {isMinecraft && browserOpen ? (
        <ModrinthBrowser profile={profile} onClose={onClose} onBack={() => setBrowserOpen(false)} />
      ) : isMinecraft ? (
        <div className="choice-list">
          <button type="button" className="choice-card" disabled={Boolean(busy)} onClick={() => void importMinecraft('mod')}>
            <span className="choice-icon">
              <FileArchive size={19} />
            </span>
            <span className="choice-copy">
              <strong>{t('addMods.minecraftTitle')}</strong>
              <span>{t('addMods.minecraftBody')}</span>
            </span>
            <span className="choice-tail">{busy === 'jar' ? <Spinner size={16} /> : <ArrowRight size={16} />}</span>
          </button>
          <button type="button" className="choice-card" disabled={Boolean(busy)} onClick={() => void importMinecraft('resourcepack')}>
            <span className="choice-icon">
              <FolderInput size={19} />
            </span>
            <span className="choice-copy">
              <strong>{t('addMods.resourcePackTitle')}</strong>
              <span>{t('addMods.resourcePackBody')}</span>
            </span>
            <span className="choice-tail">{busy === 'resourcepack' ? <Spinner size={16} /> : <ArrowRight size={16} />}</span>
          </button>
          <button type="button" className="choice-card" disabled={Boolean(busy)} onClick={() => void importMinecraft('shader')}>
            <span className="choice-icon">
              <FolderInput size={19} />
            </span>
            <span className="choice-copy">
              <strong>{t('addMods.shaderTitle')}</strong>
              <span>{t('addMods.shaderBody')}</span>
            </span>
            <span className="choice-tail">{busy === 'shader' ? <Spinner size={16} /> : <ArrowRight size={16} />}</span>
          </button>
          <button type="button" className="choice-card" disabled={Boolean(busy)} onClick={() => void handleMinecraftModpack('import')}>
            <span className="choice-icon">
              <FileArchive size={19} />
            </span>
            <span className="choice-copy">
              <strong>{t('addMods.modpackImportTitle')}</strong>
              <span>{t('addMods.modpackImportBody')}</span>
            </span>
            <span className="choice-tail">{busy === 'modpack' ? <Spinner size={16} /> : <ArrowRight size={16} />}</span>
          </button>
          <button type="button" className="choice-card" disabled={Boolean(busy)} onClick={() => void handleMinecraftModpack('export')}>
            <span className="choice-icon">
              <Upload size={19} />
            </span>
            <span className="choice-copy">
              <strong>{t('addMods.modpackExportTitle')}</strong>
              <span>{t('addMods.modpackExportBody')}</span>
            </span>
            <span className="choice-tail">{busy === 'modpack' ? <Spinner size={16} /> : <ArrowRight size={16} />}</span>
          </button>
          <button type="button" className="choice-card" disabled={Boolean(busy)} onClick={() => void handleMinecraftModpack('hmcl-export')}>
            <span className="choice-icon">
              <Upload size={19} />
            </span>
            <span className="choice-copy">
              <strong>{t('addMods.hmclExportTitle')}</strong>
              <span>{t('addMods.hmclExportBody')}</span>
            </span>
            <span className="choice-tail">{busy === 'modpack' ? <Spinner size={16} /> : <ArrowRight size={16} />}</span>
          </button>
          <button type="button" className="choice-card" disabled={Boolean(busy)} onClick={() => void handleMinecraftModpack('curseforge-export')}>
            <span className="choice-icon">
              <Upload size={19} />
            </span>
            <span className="choice-copy">
              <strong>{t('addMods.curseforgeExportTitle')}</strong>
              <span>{t('addMods.curseforgeExportBody')}</span>
            </span>
            <span className="choice-tail">{busy === 'modpack' ? <Spinner size={16} /> : <ArrowRight size={16} />}</span>
          </button>
          <button type="button" className="choice-card" disabled={Boolean(busy)} onClick={() => void handleMinecraftModpack('mcbbs-export')}>
            <span className="choice-icon">
              <Upload size={19} />
            </span>
            <span className="choice-copy">
              <strong>{t('addMods.mcbbsExportTitle')}</strong>
              <span>{t('addMods.mcbbsExportBody')}</span>
            </span>
            <span className="choice-tail">{busy === 'modpack' ? <Spinner size={16} /> : <ArrowRight size={16} />}</span>
          </button>
          <button type="button" className="choice-card" disabled={Boolean(busy)} onClick={() => setBrowserOpen(true)}>
            <span className="choice-icon">
              <Search size={19} />
            </span>
            <span className="choice-copy">
              <strong>{t('addMods.modrinthTitle')}</strong>
              <span>{t('addMods.modrinthBody')}</span>
            </span>
            <span className="choice-tail"><ArrowRight size={16} /></span>
          </button>
        </div>
      ) : (
        <div className="choice-list">
          <button type="button" className="choice-card" disabled={Boolean(busy)} onClick={() => void importFrom('folder')}>
            <span className="choice-icon">
              <FolderInput size={19} />
            </span>
            <span className="choice-copy">
              <strong>{t('addMods.folderTitle')}</strong>
              <span>{t('addMods.folderBody')}</span>
            </span>
            <span className="choice-tail">{busy === 'folder' ? <Spinner size={16} /> : <ArrowRight size={16} />}</span>
          </button>

          <button type="button" className="choice-card" disabled={Boolean(busy)} onClick={() => void importFrom('zip')}>
            <span className="choice-icon">
              <FileArchive size={19} />
            </span>
            <span className="choice-copy">
              <strong>{t('addMods.zipTitle')}</strong>
              <span>{t('addMods.zipBody')}</span>
            </span>
            <span className="choice-tail">{busy === 'zip' ? <Spinner size={16} /> : <ArrowRight size={16} />}</span>
          </button>
        </div>
      )}
      <p className="modal-footnote">{isMinecraft ? t('addMods.minecraftFootnote') : t('addMods.footnote')}</p>
    </Modal>
  );
}

function ModrinthBrowser({
  profile,
  onClose,
  onBack,
}: {
  profile: { id: string; name: string };
  onClose: () => void;
  onBack: () => void;
}) {
  const app = useApp();
  const { t } = app;
  const [context, setContext] = useState<{ loader: string; gameVersion: string } | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ModrinthSearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updating, setUpdating] = useState<string | null>(null);
  const [updates, setUpdates] = useState<Array<{ id: string; name: string; projectId: string; projectType: 'mod' | 'resourcepack' | 'shader'; currentVersion: string; latestVersion: string; enabled: boolean }> | null>(null);
  const [projectType, setProjectType] = useState<'mod' | 'resourcepack' | 'shader' | 'modpack'>('mod');
  const supported = Boolean(context && ['fabric', 'quilt', 'forge', 'neoforge'].includes(context.loader));
  const modBlocked = (projectType === 'mod' || projectType === 'modpack') && Boolean(context) && !supported;

  const load = async (value: string, loader: string, gameVersion: string, type: 'mod' | 'resourcepack' | 'shader' | 'modpack' = projectType) => {
    setLoading(true);
    setError(null);
    try {
      const response = await window.sytronic.searchModrinth({ query: value, loader, gameVersion, projectType: type, limit: 12 });
      setResults(response.hits);
    } catch (caught) {
      setResults([]);
      setError(app.cleanError(caught));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const info = await window.sytronic.minecraftModrinthContext(profile.id);
        if (!active) return;
        setContext(info);
        if (!['fabric', 'quilt', 'forge', 'neoforge'].includes(info.loader)) return;
        setLoading(true);
        const response = await window.sytronic.searchModrinth({ query: '', loader: info.loader, gameVersion: info.gameVersion, limit: 12 });
        if (active) setResults(response.hits);
      } catch (caught) {
        if (active) setError(app.cleanError(caught));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [profile.id]);

  useEffect(() => {
    if (!context) return;
    if ((projectType === 'mod' || projectType === 'modpack') && !['fabric', 'quilt', 'forge', 'neoforge'].includes(context.loader)) {
      setResults([]);
      setError(null);
      return;
    }
    void load(query, context.loader, context.gameVersion, projectType);
  }, [projectType]);

  const install = async (hit: ModrinthSearchHit) => {
    if (installing) return;
    setInstalling(hit.projectId);
    try {
      await window.sytronic.installModrinthMod(profile.id, hit.projectId, projectType);
      app.toast(t('toast.onlineContentInstalled'), t('toast.onlineContentInstalledDetail', { name: hit.title }), 'success');
      onClose();
    } catch (caught) {
      app.toast(t('toast.importFailed'), app.cleanError(caught), 'error');
    } finally {
      setInstalling(null);
    }
  };

  const checkUpdates = async () => {
    if (checkingUpdates || installing || updating) return;
    setCheckingUpdates(true);
    try {
      const result = await window.sytronic.checkMinecraftContentUpdates(profile.id);
      setUpdates(result.updates);
      app.toast(t('addMods.updatesChecked'), t('addMods.updatesCheckedDetail', { count: result.updates.length }), result.updates.length > 0 ? 'success' : 'neutral');
    } catch (caught) {
      app.toast(t('toast.importFailed'), app.cleanError(caught), 'error');
    } finally {
      setCheckingUpdates(false);
    }
  };

  const applyUpdate = async (update: { id: string; name: string; projectId: string; projectType: 'mod' | 'resourcepack' | 'shader' }) => {
    if (updating || installing) return;
    setUpdating(update.id);
    try {
      await window.sytronic.installModrinthMod(profile.id, update.projectId, update.projectType);
      app.toast(t('toast.onlineContentInstalled'), t('toast.onlineContentInstalledDetail', { name: update.name }), 'success');
      setUpdates((current) => current?.filter((entry) => entry.id !== update.id) ?? []);
    } catch (caught) {
      app.toast(t('toast.importFailed'), app.cleanError(caught), 'error');
    } finally {
      setUpdating(null);
    }
  };

  return (
    <div className="modrinth-browser">
      <div className="modrinth-toolbar">
        <button type="button" id="modrinth-back" className="btn btn-secondary btn-compact" onClick={onBack}>
          {t('addMods.modrinthBack')}
        </button>
        <div className="modrinth-toolbar-right">
          {context ? <span className="modrinth-context">{projectType === 'mod' || projectType === 'modpack' ? `${context.loader} · ` : ''}{context.gameVersion}</span> : null}
          <button type="button" id="modrinth-check-updates" className="btn btn-secondary btn-compact" disabled={checkingUpdates || Boolean(installing) || Boolean(updating)} onClick={() => void checkUpdates()}>
            {checkingUpdates ? <Spinner size={14} /> : null}
            <span>{checkingUpdates ? t('addMods.updatesChecking') : t('addMods.updatesCheck')}</span>
          </button>
        </div>
      </div>
      {updates !== null ? (
        <div className="modrinth-updates">
          {updates.length === 0 ? <p className="field-help">{t('addMods.updatesNone')}</p> : updates.map((entry) => (
            <div className="modrinth-update-row" key={entry.id}>
              <span className="modrinth-update-name">{entry.name}</span>
              <span className="modrinth-update-version">{t('addMods.updateVersion', { current: entry.currentVersion || '?', latest: entry.latestVersion })}</span>
              <button type="button" className="btn btn-primary btn-compact" disabled={Boolean(updating) || Boolean(installing)} onClick={() => void applyUpdate(entry)}>
                {updating === entry.id ? <Spinner size={13} /> : null}
                <span>{t('addMods.updateInstall')}</span>
              </button>
            </div>
          ))}
        </div>
      ) : null}
      <div className="segmented modrinth-types" role="tablist" aria-label={t('addMods.modrinthTitle')}>
        {(['mod', 'resourcepack', 'shader', 'modpack'] as const).map((type) => (
          <button
            key={type}
            id={`modrinth-type-${type}`}
            type="button"
            role="tab"
            aria-selected={projectType === type}
            className={projectType === type ? 'is-selected' : ''}
            disabled={Boolean(installing)}
            onClick={() => setProjectType(type)}
          >
            {t(type === 'mod' ? 'addMods.modrinthTypeMods' : type === 'resourcepack' ? 'addMods.modrinthTypeResourcepacks' : type === 'shader' ? 'addMods.modrinthTypeShaders' : 'addMods.modrinthTypeModpacks')}
          </button>
        ))}
      </div>
      {modBlocked ? (
        <div className="inline-note">{t('addMods.modrinthNoMods')}</div>
      ) : (
        <>
          <form
            className="modrinth-search"
            onSubmit={(event) => {
              event.preventDefault();
              if (context) void load(query, context.loader, context.gameVersion, projectType);
            }}
          >
            <input
              id="modrinth-search"
              className="text-input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('addMods.modrinthSearchPlaceholder')}
              autoComplete="off"
              disabled={!context || Boolean(installing)}
            />
            <button id="modrinth-search-button" type="submit" className="btn btn-secondary btn-compact" disabled={!context || loading || Boolean(installing) || modBlocked}>
              {loading ? <Spinner size={14} /> : <Search size={14} />}
              <span>{t('addMods.modrinthSearch')}</span>
            </button>
          </form>
          {error ? <div className="form-error" role="alert">{error}</div> : null}
          {loading ? (
            <div className="inline-note"><Spinner size={16} /><span>{t('addMods.modrinthLoading')}</span></div>
          ) : results.length === 0 ? (
            !error ? <p className="field-help">{t('addMods.modrinthEmpty')}</p> : null
          ) : (
            <div className="modrinth-results">
              {results.map((hit) => (
                <div className="modrinth-result" key={hit.projectId}>
                  {hit.iconUrl ? <img className="modrinth-icon" src={hit.iconUrl} alt="" loading="lazy" /> : <span className="modrinth-icon modrinth-icon--fallback">{hit.title.slice(0, 1).toUpperCase()}</span>}
                  <div className="modrinth-copy">
                    <strong>{hit.title}</strong>
                    <span className="modrinth-author">{hit.author} · {t('addMods.modrinthDownloads', { count: hit.downloads.toLocaleString() })}</span>
                    <span className="modrinth-description">{hit.description}</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-compact modrinth-install"
                    disabled={Boolean(installing)}
                    onClick={() => void install(hit)}
                  >
                    {installing === hit.projectId ? <Spinner size={14} /> : null}
                    <span>{t('addMods.modrinthInstall')}</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// --------------------------------------------------------------------- confirm

export function ConfirmModal({
  modal,
  onClose,
}: {
  modal: Extract<ModalState, { type: 'confirm' }>;
  onClose: () => void;
}) {
  const app = useApp();
  const { t } = app;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await modal.onConfirm();
      onClose();
    } catch (caught) {
      setError(app.cleanError(caught));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={modal.title}
      onClose={onClose}
      width={440}
      closeDisabled={busy}
      footer={
        <>
          <span className="modal-footer-spacer" />
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className={`btn ${modal.tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
            onClick={() => void confirm()}
            disabled={busy}
          >
            {busy ? <LoaderCircle size={14} className="spin" /> : null}
            {modal.confirmLabel}
          </button>
        </>
      }
    >
      <p className="body-copy">{modal.body}</p>
      {error ? (
        <div className="form-error" role="alert">
          {error}
        </div>
      ) : null}
    </Modal>
  );
}
