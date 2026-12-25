import { useEffect, useState, type FormEvent } from 'react';
import { FolderOpen, ImagePlus, LoaderCircle, RotateCcw, Trash2 } from 'lucide-react';
import { useApp } from '../app-context';
import type {
  GameEdition,
  GameProfile,
  LoaderType,
  MinecraftDownloadProgress,
  MinecraftLoaderType,
  MinecraftManifest,
  MinecraftVersionInfo,
  Preset,
} from '../types';
import { basename, dirname, formatBytes, joinPath } from '../lib/format';
import { ArtTile, Modal, Spinner } from './ui';

interface GameFormState {
  name: string;
  presetId: string;
  edition: GameEdition;
  exePath: string;
  loaderType: LoaderType;
  loaderDir: string;
  loaderPath: string;
  loaderArgs: string;
  modsDir: string;
  minecraftDir: string;
  minecraftVersion: string;
  minecraftIsolation: boolean;
  minecraftMemoryMB: number;
  javaPath: string;
  accent: string;
  art: string;
}

function initialForm(profile: GameProfile | null): GameFormState {
  if (!profile) {
    return {
      name: '',
      presetId: 'custom',
      edition: 'unspecified',
      exePath: '',
      loaderType: '3dmigoto',
      loaderDir: '',
      loaderPath: '',
      loaderArgs: '',
      modsDir: '',
      minecraftDir: '',
      minecraftVersion: '',
      minecraftIsolation: true,
      minecraftMemoryMB: 2048,
      javaPath: '',
      accent: '#6D747A',
      art: 'graphite',
    };
  }
  return {
    name: profile.name,
    presetId: profile.presetId || 'custom',
    edition: profile.edition || 'unspecified',
    exePath: profile.exePath,
    loaderType: profile.loaderType,
    loaderDir: profile.loaderType === '3dmigoto' ? dirname(profile.loaderPath) : '',
    loaderPath: profile.loaderType === 'custom' ? profile.loaderPath : '',
    loaderArgs: profile.loaderArgs || '',
    modsDir: profile.loaderType === 'custom' ? profile.modsDir : '',
    minecraftDir: profile.minecraftDir || '',
    minecraftVersion: profile.minecraftVersion || '',
    minecraftIsolation: Boolean(profile.minecraftIsolation),
    minecraftMemoryMB: Number(profile.minecraftMemoryMB) || 2048,
    javaPath: profile.javaPath || '',
    accent: profile.accent,
    art: profile.art,
  };
}

function matchingPreset(presets: Preset[], exePath: string): Preset | null {
  const exe = basename(exePath).toLowerCase();
  if (!exe) return null;
  return presets.find((preset) => preset.exeNames.some((item) => item.toLowerCase() === exe)) || null;
}

function editionForChosenExe(preset: Preset, exePath: string): GameEdition | null {
  const exe = basename(exePath).toLowerCase();
  if (!exe || !preset.editionExeNames) return null;
  for (const edition of ['cn', 'global'] as const) {
    if (preset.editionExeNames[edition]?.some((name) => name.toLowerCase() === exe)) return edition;
  }
  return null;
}

function minecraftTargetDir(root: string) {
  const trimmed = root.trim().replace(/[\\/]+$/, '');
  if (!trimmed) return '';
  return basename(trimmed).toLowerCase() === '.minecraft' ? trimmed : joinPath(trimmed, '.minecraft');
}

export function GameModal({ profile, onClose }: { profile: GameProfile | null; onClose: () => void }) {
  const app = useApp();
  const { t } = app;
  const presets = app.data.presets;
  const [form, setForm] = useState<GameFormState>(() => initialForm(profile));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [detectingLoader, setDetectingLoader] = useState(false);
  const [customIcon, setCustomIcon] = useState<string | null>(() => (profile?.iconSource === 'custom' ? profile.imageDataUrl || null : null));
  const [iconTouched, setIconTouched] = useState(false);
  const [iconBusy, setIconBusy] = useState(false);
  const [minecraftVersions, setMinecraftVersions] = useState<MinecraftVersionInfo[]>([]);
  const [minecraftScanError, setMinecraftScanError] = useState<string | null>(null);
  const [scanningMinecraft, setScanningMinecraft] = useState(false);
  const [minecraftSource, setMinecraftSource] = useState<'installed' | 'download'>('installed');
  const [downloadRootDir, setDownloadRootDir] = useState(() => {
    const dir = (profile?.minecraftDir || '').replace(/[\\/]+$/, '');
    if (!dir) return '';
    return basename(dir).toLowerCase() === '.minecraft' ? dirname(dir) : dir;
  });
  const [selectedLoader, setSelectedLoader] = useState<MinecraftLoaderType>('vanilla');
  const [downloadSource, setDownloadSource] = useState<'official' | 'bmclapi'>('official');
  const [manifest, setManifest] = useState<MinecraftManifest | null>(null);
  const [manifestLoading, setManifestLoading] = useState(false);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [manifestSearch, setManifestSearch] = useState('');
  const [downloadVersionId, setDownloadVersionId] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [downloadingJava, setDownloadingJava] = useState(false);
  const [repairingVersion, setRepairingVersion] = useState(false);
  const [installingModBase, setInstallingModBase] = useState(false);
  const [modBaseLoader, setModBaseLoader] = useState<Exclude<MinecraftLoaderType, 'vanilla'>>('fabric');
  const [downloadProgress, setDownloadProgress] = useState<MinecraftDownloadProgress | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadPaused, setDownloadPaused] = useState(false);
  const isSample = profile?.presetId === 'sample';
  const isMinecraft = form.presetId === 'minecraft';

  const scanMinecraft = async (gameDir: string) => {
    if (!gameDir.trim()) {
      setMinecraftVersions([]);
      setMinecraftScanError(null);
      return;
    }
    setScanningMinecraft(true);
    try {
      const list = await window.sytronic.scanMinecraftVersions(gameDir);
      setMinecraftVersions(list);
      setMinecraftScanError(null);
      setForm((current) => {
        if (current.presetId !== 'minecraft') return current;
        if (current.minecraftVersion && list.some((version) => version.id === current.minecraftVersion)) return current;
        return { ...current, minecraftVersion: list[0]?.id || '' };
      });
    } catch (caught) {
      setMinecraftVersions([]);
      setMinecraftScanError(app.cleanError(caught));
    } finally {
      setScanningMinecraft(false);
    }
  };

  useEffect(() => {
    if (profile?.presetId === 'minecraft' && profile.minecraftDir) void scanMinecraft(profile.minecraftDir);
    // Scan once when editing an existing Minecraft profile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return window.sytronic.onMinecraftDownloadProgress((progress) => setDownloadProgress(progress));
  }, []);

  const loadManifest = async () => {
    if (manifest) return;
    setManifestLoading(true);
    setManifestError(null);
    try {
      const loaded = await window.sytronic.getMinecraftManifest();
      setManifest(loaded);
      const preferred = loaded.latest?.release || loaded.versions.find((version) => version.type === 'release')?.id || loaded.versions[0]?.id || '';
      setDownloadVersionId(preferred);
    } catch (caught) {
      setManifestError(app.cleanError(caught));
    } finally {
      setManifestLoading(false);
    }
  };

  const switchMinecraftSource = async (source: 'installed' | 'download') => {
    if (source === 'download' && !downloadRootDir.trim() && form.minecraftDir.trim()) {
      const dir = form.minecraftDir.trim().replace(/[\\/]+$/, '');
      setDownloadRootDir(basename(dir).toLowerCase() === '.minecraft' ? dirname(dir) : dir);
    }
    setMinecraftSource(source);
    if (source === 'download') await loadManifest();
  };

  const chooseDownloadRoot = async () => {
    const chosen = await window.sytronic.pickFolder({
      title: t('minecraft.downloadRoot'),
      defaultPath: downloadRootDir || undefined,
    });
    if (chosen) setDownloadRootDir(chosen);
  };

  const downloadMinecraft = async () => {
    const targetDir = minecraftTargetDir(downloadRootDir);
    if (downloading || !downloadVersionId || !targetDir) return;
    setDownloadPaused(false);
    setDownloading(true);
    setDownloadError(null);
    setDownloadProgress(null);
    try {
      const result = await window.sytronic.downloadMinecraftVersion({
        versionId: downloadVersionId,
        gameDir: targetDir,
        loader: selectedLoader,
        javaPath: form.javaPath,
        source: downloadSource,
      });
      await scanMinecraft(result.gameDir);
      const selectedVersion = result.selectedVersionId || result.versionId;
      setForm((current) => ({
        ...current,
        minecraftDir: result.gameDir,
        minecraftVersion: selectedVersion,
      }));
      setMinecraftSource('installed');
      app.toast(
        t('minecraft.downloadComplete'),
        t('minecraft.downloadCompleteDetail', { version: selectedVersion }),
        'success',
      );
    } catch (caught) {
      const message = app.cleanError(caught);
      if (/Minecraft download paused/i.test(message)) {
        setDownloadPaused(true);
        setDownloadError(null);
      } else {
        setDownloadError(message);
      }
    } finally {
      setDownloading(false);
    }
  };

  const downloadMatchingJava = async () => {
    if (downloadingJava || !form.minecraftDir.trim() || !form.minecraftVersion) return;
    setDownloadingJava(true);
    try {
      const result = await window.sytronic.downloadMatchingJava({
        gameDir: form.minecraftDir,
        versionId: form.minecraftVersion,
      });
      setForm((current) => ({ ...current, javaPath: result.javaPath }));
      app.toast(t('minecraft.javaDownloaded'), t('minecraft.javaDownloadedDetail', { major: result.major }), 'success');
    } catch (caught) {
      app.toast(t('minecraft.javaDownloadFailed'), app.cleanError(caught), 'error');
    } finally {
      setDownloadingJava(false);
    }
  };

  const repairMinecraft = async () => {
    if (repairingVersion || downloading || !form.minecraftDir.trim() || !form.minecraftVersion) return;
    setRepairingVersion(true);
    setDownloadProgress(null);
    try {
      const result = await window.sytronic.repairMinecraftVersion({
        gameDir: form.minecraftDir,
        versionId: form.minecraftVersion,
        source: downloadSource,
      });
      await scanMinecraft(form.minecraftDir);
      app.toast(
        t('minecraft.repairComplete'),
        t('minecraft.repairCompleteDetail', { version: result.repairedBaseVersion || form.minecraftVersion }),
        'success',
      );
    } catch (caught) {
      app.toast(t('minecraft.repairFailed'), app.cleanError(caught), 'error');
    } finally {
      setRepairingVersion(false);
      setDownloadProgress(null);
    }
  };

  const deleteMinecraftVersion = async () => {
    if (!form.minecraftDir.trim() || !form.minecraftVersion || repairingVersion || downloading) return;
    if (!window.confirm(t('minecraft.deleteVersionConfirm', { version: form.minecraftVersion }))) return;
    try {
      await window.sytronic.deleteMinecraftVersion(form.minecraftDir, form.minecraftVersion);
      app.toast(t('minecraft.versionDeleted'), form.minecraftVersion, 'success');
      setForm((current) => ({ ...current, minecraftVersion: '' }));
      await scanMinecraft(form.minecraftDir);
    } catch (caught) {
      app.toast(t('minecraft.deleteVersionFailed'), app.cleanError(caught), 'error');
    }
  };

  const installMinecraftModBase = async () => {
    if (installingModBase || downloading || repairingVersion || !form.minecraftDir.trim() || !form.minecraftVersion) return;
    const selected = minecraftVersions.find((version) => version.id === form.minecraftVersion);
    const baseVersion = selected?.loader === 'vanilla' ? selected.id : selected?.inheritsFrom || form.minecraftVersion;
    setInstallingModBase(true);
    setDownloadProgress(null);
    try {
      const result = await window.sytronic.installMinecraftModBase({
        gameDir: form.minecraftDir,
        gameVersion: baseVersion,
        loader: modBaseLoader,
        javaPath: form.javaPath,
      });
      await scanMinecraft(form.minecraftDir);
      setForm((current) => ({ ...current, minecraftVersion: result.versionId }));
      app.toast(t('minecraft.modBaseInstalled'), t('minecraft.modBaseInstalledDetail', { version: result.versionId }), 'success');
    } catch (caught) {
      app.toast(t('minecraft.modBaseInstallFailed'), app.cleanError(caught), 'error');
    } finally {
      setInstallingModBase(false);
      setDownloadProgress(null);
    }
  };

  const cancelMinecraftDownload = async () => {
    if (downloadPaused) {
      setDownloadPaused(false);
      setDownloadProgress(null);
      return;
    }
    try {
      await window.sytronic.cancelMinecraftDownload();
    } catch {
      /* the download promise still settles and reports its own error */
    }
  };

  const pauseMinecraftDownload = async () => {
    try {
      await window.sytronic.pauseMinecraftDownload();
    } catch {
      /* the active promise reports its own result */
    }
  };

  const update = <K extends keyof GameFormState>(key: K, value: GameFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    if (error) setError(null);
  };

  const applyPreset = (preset: Preset) => {
    setForm((current) => ({
      ...current,
      presetId: preset.id,
      loaderType: current.loaderType === 'minecraft' ? '3dmigoto' : current.loaderType,
      accent: preset.accent,
      art: preset.art,
      name: profile ? current.name || preset.name : preset.name,
    }));
    if (error) setError(null);
  };

  const selectCustomPreset = () => {
    setForm((current) => ({
      ...current,
      presetId: 'custom',
      loaderType: current.loaderType === 'minecraft' ? '3dmigoto' : current.loaderType,
      accent: profile ? current.accent : '#6D747A',
      art: profile ? current.art : 'graphite',
    }));
  };

  const detectLoaderForPreset = async (presetId = form.presetId, exePath = form.exePath, quiet = false) => {
    if (!['genshin', 'starrail', 'zzz', 'wuwa'].includes(presetId)) return null;
    setDetectingLoader(true);
    try {
      const suggestion = await window.sytronic.detectAnimeLoader({ presetId, exePath });
      if (suggestion) {
        setForm((current) => ({
          ...current,
          loaderType: suggestion.mode,
          loaderDir: suggestion.loaderDir || '',
          loaderPath: suggestion.loaderPath || '',
          loaderArgs: suggestion.loaderArgs || '',
          modsDir: suggestion.modsDir || current.modsDir,
        }));
        if (!quiet) app.toast(t('game.loaderDetected'), suggestion.label, 'success');
        return suggestion;
      }
      if (!quiet) app.toast(t('game.loaderNotDetected'), t('game.loaderNotDetectedDetail'), 'neutral');
    } catch (caught) {
      if (!quiet) app.toast(t('game.loaderNotDetected'), app.cleanError(caught), 'error');
    } finally {
      setDetectingLoader(false);
    }
    return null;
  };

  const chooseExecutable = async () => {
    const chosen = await window.sytronic.pickExecutable({ title: t('game.executable') });
    if (!chosen) return;
    const preset = matchingPreset(presets, chosen);
    setForm((current) => ({
      ...current,
      exePath: chosen,
      ...(preset
        ? {
            presetId: preset.id,
            accent: preset.accent,
            art: preset.art,
            name: profile ? current.name || preset.name : preset.name,
            edition: editionForChosenExe(preset, chosen) || current.edition,
          }
        : {}),
    }));
    if (error) setError(null);
    if (preset) void detectLoaderForPreset(preset.id, chosen, true);
  };

  const chooseLoaderFolder = async () => {
    const chosen = await window.sytronic.pickFolder({
      title: t('game.loaderFolder'),
      defaultPath: form.loaderDir || undefined,
    });
    if (chosen) update('loaderDir', chosen);
  };

  const chooseMinecraftFolder = async () => {
    const chosen = await window.sytronic.pickFolder({
      title: t('minecraft.folder'),
      defaultPath: form.minecraftDir || undefined,
    });
    if (!chosen) return;
    setForm((current) => ({ ...current, minecraftDir: chosen, minecraftVersion: '' }));
    if (error) setError(null);
    await scanMinecraft(chosen);
  };

  const chooseJavaExecutable = async () => {
    const chosen = await window.sytronic.pickExecutable({ title: t('minecraft.java') });
    if (chosen) update('javaPath', chosen);
  };

  const chooseCustomLauncher = async () => {
    const chosen = await window.sytronic.pickExecutable({ title: t('game.launcherExe') });
    if (!chosen) return;
    setForm((current) => ({
      ...current,
      loaderPath: chosen,
      modsDir: current.modsDir || (current.exePath ? joinPath(dirname(current.exePath), 'Mods') : ''),
    }));
    if (error) setError(null);
  };

  const chooseModsFolder = async () => {
    const chosen = await window.sytronic.pickFolder({
      title: t('game.modsFolder'),
      defaultPath: form.modsDir || undefined,
    });
    if (chosen) update('modsDir', chosen);
  };

  const changeLoaderType = (loaderType: LoaderType) => {
    setForm((current) => ({
      ...current,
      loaderType,
      modsDir:
        loaderType === 'custom'
          ? current.modsDir || (current.exePath ? joinPath(dirname(current.exePath), 'Mods') : '')
          : current.modsDir,
    }));
    if (error) setError(null);
  };

  const chooseCustomIcon = async () => {
    if (iconBusy) return;
    setIconBusy(true);
    try {
      const dataUrl = await window.sytronic.pickGameIcon();
      if (dataUrl) {
        setCustomIcon(dataUrl);
        setIconTouched(true);
        if (error) setError(null);
      }
    } catch (caught) {
      setError(app.cleanError(caught));
    } finally {
      setIconBusy(false);
    }
  };

  const resetCustomIcon = () => {
    if (!window.confirm(t('game.iconResetConfirm'))) return;
    setCustomIcon(null);
    setIconTouched(true);
    if (error) setError(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    if (!isSample && form.presetId === 'minecraft' && (!form.minecraftDir.trim() || !form.minecraftVersion)) {
      setError(t('minecraft.fieldsRequired'));
      setBusy(false);
      return;
    }
    let payload: Record<string, unknown>;
    if (!isSample && form.presetId === 'minecraft') {
      payload = {
        name: form.name,
        presetId: 'minecraft',
        minecraftDir: form.minecraftDir,
        minecraftVersion: form.minecraftVersion,
        minecraftIsolation: form.minecraftIsolation,
        minecraftMemoryMB: form.minecraftMemoryMB,
        javaPath: form.javaPath,
        accent: form.accent,
        art: form.art,
        edition: null,
      };
    } else {
      payload = {
        name: form.name,
        presetId: isSample ? 'sample' : form.presetId,
        edition: isSample ? null : form.edition,
        exePath: form.exePath,
        loaderType: form.loaderType,
        loaderArgs: form.loaderType === 'custom' ? form.loaderArgs : '',
        accent: form.accent,
        art: form.art,
      };
      if (form.loaderType === '3dmigoto') {
        payload.loaderDir = form.loaderDir;
      } else if (form.loaderType === 'custom') {
        payload.loaderPath = form.loaderPath;
        payload.modsDir = form.modsDir;
      } else {
        payload.loaderPath = '';
        payload.loaderArgs = '';
        payload.modsDir = '';
      }
    }
    try {
      let savedProfile: GameProfile | null = null;
      if (profile) {
        savedProfile = await window.sytronic.updateGame(profile.id, payload);
        app.toast(t('toast.profileUpdated'), t('toast.profileUpdatedDetail', { name: form.name || profile.name }), 'success');
      } else {
        savedProfile = await window.sytronic.createGame(payload);
        app.toast(t('toast.profileCreated'), t('toast.profileCreatedDetail', { name: form.name || 'Sytronic Runner' }), 'success');
      }
      if (iconTouched && savedProfile) {
        if (customIcon) await window.sytronic.setGameIcon(savedProfile.id, customIcon);
        else await window.sytronic.clearGameIcon(savedProfile.id);
      }
      onClose();
    } catch (caught) {
      setError(app.cleanError(caught));
    } finally {
      setBusy(false);
    }
  };

  const requestRemove = () => {
    if (!profile) return;
    app.setModal({
      type: 'confirm',
      title: t('game.removeTitle', { name: profile.name }),
      body: t('game.removeBody'),
      confirmLabel: t('game.removeConfirmLabel'),
      tone: 'danger',
      onConfirm: async () => {
        await window.sytronic.deleteGame(profile.id);
        app.toast(t('toast.profileRemoved'), t('toast.profileRemovedDetail', { name: profile.name }));
        app.setPage('overview');
      },
    });
  };

  const selectedPreset = presets.find((preset) => preset.id === form.presetId) || null;
  const minecraftModBases = minecraftVersions.filter((version) => version.loader !== 'vanilla');
  const minecraftVanillaVersions = minecraftVersions.filter((version) => version.loader === 'vanilla');
  const selectedMinecraftVersion = minecraftVersions.find((version) => version.id === form.minecraftVersion) || null;
  const manifestVersions = (manifest?.versions || []).filter((version) => {
    const query = manifestSearch.trim().toLowerCase();
    return !query || version.id.toLowerCase().includes(query) || version.type.toLowerCase().includes(query);
  });
  const downloadPercent = downloadProgress
    ? downloadProgress.bytesTotal && downloadProgress.bytesTotal > 0
      ? Math.min(100, Math.round(((downloadProgress.bytesReceived || 0) / downloadProgress.bytesTotal) * 100))
      : downloadProgress.total > 0
        ? Math.min(100, Math.round((downloadProgress.current / downloadProgress.total) * 100))
        : 0
    : 0;
  const downloadBytesLabel = downloadProgress?.bytesTotal
    ? `${formatBytes(downloadProgress.bytesReceived || 0, app.locale)} / ${formatBytes(downloadProgress.bytesTotal, app.locale)}`
    : '';
  const downloadSpeedLabel = downloadProgress?.bytesPerSecond
    ? `${formatBytes(downloadProgress.bytesPerSecond, app.locale)}/s`
    : '';
  const downloadPhaseLabel = downloadProgress
      ? {
        manifest: t('minecraft.downloadPhaseManifest'),
        client: t('minecraft.downloadPhaseClient'),
        libraries: t('minecraft.downloadPhaseLibraries'),
        'asset-index': t('minecraft.downloadPhaseAssets'),
        assets: t('minecraft.downloadPhaseAssets'),
        done: t('minecraft.downloadPhaseDone'),
        'loader-libraries': t('minecraft.downloadPhaseLoaderLibraries'),
        'loader-download': t('minecraft.downloadPhaseLoaderDownload'),
        installer: t('minecraft.downloadPhaseInstaller'),
        'java-download': t('minecraft.downloadPhaseJavaDownload'),
        'java-extract': t('minecraft.downloadPhaseJavaExtract'),
      }[downloadProgress.phase] || t('minecraft.downloadPhaseManifest')
    : '';
  const downloadTargetDir = minecraftTargetDir(downloadRootDir);
  const downloadCancelable = downloading && (!downloadProgress || ['manifest', 'client', 'libraries', 'asset-index', 'assets'].includes(downloadProgress.phase));
  const presetPreview = presets.find((preset) => preset.id === form.presetId)?.iconDataUrl || null;
  const defaultIconPreview = presetPreview || profile?.iconDataUrl || null;
  const shownIconPreview = iconTouched ? customIcon : customIcon || defaultIconPreview;
  const footer = (
    <>
      {profile ? (
        <button type="button" className="btn btn-danger-quiet" onClick={requestRemove} disabled={busy}>
          <Trash2 size={14} />
          <span>{t('game.removeConfirmLabel')}</span>
        </button>
      ) : null}
      <span className="modal-footer-spacer" />
      <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
        {t('common.cancel')}
      </button>
      <button type="submit" form="game-form" className="btn btn-primary" disabled={busy}>
        {busy ? <LoaderCircle size={14} className="spin" /> : null}
        {profile ? t('common.saveChanges') : t('common.createProfile')}
      </button>
    </>
  );

  return (
    <Modal
      title={profile ? t('game.editTitle') : t('game.addTitle')}
      description={profile ? t('game.editDesc') : t('game.addDesc')}
      onClose={onClose}
      footer={footer}
      width={600}
      closeDisabled={busy}
    >
      <form id="game-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {!isSample ? (
          <div className="game-icon-editor">
            <div className="game-icon-preview" aria-hidden="true">
              {shownIconPreview ? (
                <img src={shownIconPreview} alt="" draggable={false} />
              ) : (
                <span>{(form.name || profile?.name || '?').slice(0, 1).toUpperCase()}</span>
              )}
            </div>
            <div className="game-icon-copy">
              <span className="field-label">{t('game.icon')}</span>
              <span className="field-help">{t('game.iconHelp')}</span>
              <div className="game-icon-actions">
                <button
                  id="game-icon-pick"
                  type="button"
                  className="btn btn-secondary btn-compact"
                  disabled={busy || iconBusy}
                  onClick={() => void chooseCustomIcon()}
                >
                  {iconBusy ? <Spinner size={14} /> : <ImagePlus size={14} />}
                  <span>{t('game.iconPick')}</span>
                </button>
                {customIcon ? (
                  <button
                    id="game-icon-reset"
                    type="button"
                    className="btn btn-secondary btn-compact"
                    disabled={busy || iconBusy}
                    onClick={resetCustomIcon}
                  >
                    <RotateCcw size={14} />
                    <span>{t('game.iconReset')}</span>
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
        {isSample ? (
          <div className="inline-note">
            <span className="inline-note-label">{t('game.sampleLabel')}</span>
            <span>{t('game.sampleNote')}</span>
          </div>
        ) : (
          <div className="form-field">
            <div className="field-label-row">
              <span className="field-label">{t('game.presetLabel')}</span>
              <span className="field-hint">{t('game.presetHint')}</span>
            </div>
            <div className="preset-grid" role="group" aria-label={t('game.presetLabel')}>
              {presets.map((preset) => {
                const selected = form.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`preset-button ${selected ? 'is-selected' : ''}`}
                    aria-pressed={selected}
                    onClick={() => applyPreset(preset)}
                  >
                    {preset.iconDataUrl ? (
                      <img className="preset-game-icon" src={preset.iconDataUrl} alt="" draggable={false} />
                    ) : (
                      <ArtTile art={preset.art} accent={preset.accent} size="xs" />
                    )}
                    <span>{preset.name}</span>
                  </button>
                );
              })}
              <button
                type="button"
                className={`preset-button ${form.presetId === 'custom' ? 'is-selected' : ''}`}
                aria-pressed={form.presetId === 'custom'}
                onClick={selectCustomPreset}
              >
                <span className="preset-custom-mark">+</span>
                <span>{t('game.customPreset')}</span>
              </button>
            </div>
            <p className="field-help">
              {selectedPreset
                ? t(selectedPreset.id === 'minecraft' ? 'game.presetNoteMinecraft' : 'game.presetNote', {
                    family: selectedPreset.loaderFamily,
                  })
                : t('game.customNote')}
            </p>
          </div>
        )}

        {!isSample && form.presetId !== 'minecraft' ? (
          <div className="form-field">
            <span className="field-label" id="game-edition-label">
              {t('game.edition')}
            </span>
            <div
              className="segmented segmented--wide game-edition-control"
              role="radiogroup"
              aria-labelledby="game-edition-label"
            >
              {(['cn', 'global', 'unspecified'] as const).map((edition) => (
                <button
                  key={edition}
                  type="button"
                  role="radio"
                  aria-checked={form.edition === edition}
                  className={form.edition === edition ? 'is-selected' : ''}
                  onClick={() => update('edition', edition)}
                >
                  {t(`edition.${edition}`)}
                </button>
              ))}
            </div>
            <p className="field-help">{t('game.editionHelp')}</p>
          </div>
        ) : null}

        <div className="form-field">
          <label className="field-label" htmlFor="game-name">
            {t('game.name')}
          </label>
          <input
            id="game-name"
            data-autofocus
            className="text-input"
            value={form.name}
            onChange={(event) => update('name', event.target.value)}
            placeholder={t('game.namePlaceholder')}
            maxLength={60}
            autoComplete="off"
            spellCheck={false}
          />
        </div>

        {form.presetId === 'minecraft' ? (
          <>
            <div className="form-field">
              <span className="field-label" id="mc-source-label">{t('minecraft.sourceLabel')}</span>
              <div className="segmented segmented--wide" role="group" aria-labelledby="mc-source-label">
                <button
                  type="button"
                  className={minecraftSource === 'installed' ? 'is-selected' : ''}
                  aria-pressed={minecraftSource === 'installed'}
                  disabled={downloading}
                  onClick={() => void switchMinecraftSource('installed')}
                >
                  {t('minecraft.sourceInstalled')}
                </button>
                <button
                  type="button"
                  className={minecraftSource === 'download' ? 'is-selected' : ''}
                  aria-pressed={minecraftSource === 'download'}
                  disabled={downloading}
                  onClick={() => void switchMinecraftSource('download')}
                >
                  {t('minecraft.sourceDownload')}
                </button>
              </div>
              <p className="field-help">{t('minecraft.sourceHelp')}</p>
            </div>

            {minecraftSource === 'installed' ? (
              <>
                <div className="form-field">
                  <label className="field-label" htmlFor="mc-dir">
                    {t('minecraft.folder')}
                  </label>
                  <div className="path-input-row">
                    <input
                      id="mc-dir"
                      className="text-input path-input"
                      value={form.minecraftDir}
                      onChange={(event) => update('minecraftDir', event.target.value)}
                      placeholder="C:\Users\You\AppData\Roaming\.minecraft"
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button type="button" className="btn btn-secondary btn-compact" onClick={chooseMinecraftFolder}>
                      <FolderOpen size={14} />
                      <span>{t('common.browse')}</span>
                    </button>
                  </div>
                  <p className="field-help">{t('minecraft.folderHelp')}</p>
                </div>

                <div className="form-field">
                  <div className="field-label-row">
                    <label className="field-label" htmlFor="mc-version">
                      {t('minecraft.version')}
                    </label>
                    <button
                      type="button"
                      className="text-link"
                      disabled={scanningMinecraft}
                      onClick={() => void scanMinecraft(form.minecraftDir)}
                    >
                      {scanningMinecraft ? t('minecraft.scanning') : t('minecraft.refresh')}
                    </button>
                  </div>
                  <select
                    id="mc-version"
                    className="text-input"
                    value={form.minecraftVersion}
                    onChange={(event) => update('minecraftVersion', event.target.value)}
                    disabled={minecraftVersions.length === 0}
                  >
                    <option value="">
                      {minecraftVersions.length === 0 ? t('minecraft.noVersions') : t('minecraft.chooseVersion')}
                    </option>
                    {minecraftModBases.length > 0 ? (
                      <optgroup label={t('minecraft.modBases')}>
                        {minecraftModBases.map((version) => (
                          <option key={version.id} value={version.id}>
                            {version.loader.toUpperCase()} · {version.id}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {minecraftVanillaVersions.length > 0 ? (
                      <optgroup label={t('minecraft.vanillaVersions')}>
                        {minecraftVanillaVersions.map((version) => (
                          <option key={version.id} value={version.id}>
                            {version.id} · {t('minecraft.vanilla')}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                  <p className="field-help">{t('minecraft.versionHelp')}</p>
                  {selectedMinecraftVersion ? (
                    <p className="field-help minecraft-base-value">
                      {t('minecraft.modBaseValue', {
                        base:
                          selectedMinecraftVersion.loader === 'vanilla'
                            ? t('minecraft.vanilla')
                            : selectedMinecraftVersion.loader.toUpperCase(),
                      })}
                    </p>
                  ) : null}
                  {form.minecraftVersion ? (
                    <div className="minecraft-version-actions">
                      <button
                        id="mc-repair-version"
                        type="button"
                        className="btn btn-secondary btn-compact"
                        disabled={downloading || repairingVersion || scanningMinecraft}
                        onClick={() => void repairMinecraft()}
                      >
                        {repairingVersion ? <Spinner size={13} /> : null}
                        <span>{repairingVersion ? t('minecraft.repairingVersion') : t('minecraft.repairVersion')}</span>
                      </button>
                      <button
                        id="mc-delete-version"
                        type="button"
                        className="btn btn-danger-quiet btn-compact"
                        disabled={downloading || repairingVersion || scanningMinecraft || Boolean(profile && profile.minecraftVersion === form.minecraftVersion)}
                        title={profile && profile.minecraftVersion === form.minecraftVersion ? t('minecraft.deleteVersionSaveFirst') : undefined}
                        onClick={() => void deleteMinecraftVersion()}
                      >
                        {t('minecraft.deleteVersion')}
                      </button>
                      {repairingVersion && downloadProgress ? (
                        <span className="field-help minecraft-repair-progress">{downloadPhaseLabel} {downloadPercent}%{downloadBytesLabel ? ` · ${downloadBytesLabel}` : ''}{downloadSpeedLabel ? ` · ${downloadSpeedLabel}` : ''}</span>
                      ) : null}
                    </div>
                  ) : null}
                  {form.minecraftVersion ? (
                    <div className="minecraft-modbase-installer">
                      <div className="field-label-row">
                        <span className="field-label">{t('minecraft.modBaseDownloaderTitle')}</span>
                      </div>
                      <div className="minecraft-modbase-row">
                        <select
                          id="mc-modbase-loader"
                          className="text-input"
                          value={modBaseLoader}
                          onChange={(event) => setModBaseLoader(event.target.value as Exclude<MinecraftLoaderType, 'vanilla'>)}
                          disabled={installingModBase || downloading || repairingVersion}
                        >
                          <option value="fabric">{t('minecraft.loaderFabric')}</option>
                          <option value="quilt">{t('minecraft.loaderQuilt')}</option>
                          <option value="forge">{t('minecraft.loaderForge')}</option>
                          <option value="forge-optifine">{t('minecraft.loaderForgeOptiFine')}</option>
                          <option value="neoforge">{t('minecraft.loaderNeoForge')}</option>
                          <option value="optifine">{t('minecraft.loaderOptiFine')}</option>
                          <option value="liteloader">{t('minecraft.loaderLiteLoader')}</option>
                        </select>
                        <button
                          id="mc-install-modbase"
                          type="button"
                          className="btn btn-secondary btn-compact"
                          disabled={installingModBase || downloading || repairingVersion || scanningMinecraft}
                          onClick={() => void installMinecraftModBase()}
                        >
                          {installingModBase ? <Spinner size={13} /> : null}
                          <span>{installingModBase ? t('minecraft.installingModBase') : t('minecraft.downloadModBase')}</span>
                        </button>
                      </div>
                      <p className="field-help">{t('minecraft.modBaseDownloaderHelp')}</p>
                      {installingModBase && downloadProgress ? (
                        <p className="field-help">{downloadPhaseLabel} {downloadPercent}%{downloadBytesLabel ? ` · ${downloadBytesLabel}` : ''}{downloadSpeedLabel ? ` · ${downloadSpeedLabel}` : ''}</p>
                      ) : null}
                    </div>
                  ) : null}
                  {minecraftScanError ? <p className="field-help field-help--error">{minecraftScanError}</p> : null}
                </div>
              </>
            ) : (
              <div className="form-field">
                <label className="field-label" htmlFor="mc-download-root">{t('minecraft.downloadRoot')}</label>
                <div className="path-input-row">
                  <input
                    id="mc-download-root"
                    className="text-input path-input"
                    value={downloadRootDir}
                    onChange={(event) => setDownloadRootDir(event.target.value)}
                    placeholder="D:\Games"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={downloading}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    disabled={downloading}
                    onClick={() => void chooseDownloadRoot()}
                  >
                    <FolderOpen size={14} />
                    <span>{t('common.browse')}</span>
                  </button>
                </div>
                <p className="field-help">{t('minecraft.downloadRootHelp')}</p>
                {downloadTargetDir ? (
                  <p className="field-help minecraft-download-target" id="mc-download-target">
                    {t('minecraft.downloadTarget', { path: downloadTargetDir })}
                  </p>
                ) : null}
                <div className="minecraft-downloader">
                  <p className="field-help">{t('minecraft.downloadIntro')}</p>
                  {manifestLoading ? (
                    <p className="field-help minecraft-download-status">
                      <Spinner size={13} /> {t('minecraft.downloadLoadingManifest')}
                    </p>
                  ) : manifestError ? (
                    <div className="form-error" role="alert">{manifestError}</div>
                  ) : manifest ? (
                    <>
                      <input
                        id="mc-download-search"
                        className="text-input"
                        value={manifestSearch}
                        onChange={(event) => setManifestSearch(event.target.value)}
                        placeholder={t('minecraft.downloadSearch')}
                        autoComplete="off"
                        spellCheck={false}
                        disabled={downloading}
                      />
                      <select
                        id="mc-download-version"
                        className="text-input minecraft-download-list"
                        size={7}
                        value={downloadVersionId}
                        onChange={(event) => setDownloadVersionId(event.target.value)}
                        disabled={downloading}
                      >
                        {manifestVersions.map((version) => (
                          <option key={version.id} value={version.id}>
                            {version.id} · {version.type}
                            {version.releaseTime ? ` · ${version.releaseTime.slice(0, 10)}` : ''}
                          </option>
                        ))}
                      </select>
                      <div className="form-field minecraft-loader-field">
                        <label className="field-label" htmlFor="mc-download-source">{t('minecraft.downloadSource')}</label>
                        <select
                          id="mc-download-source"
                          className="text-input"
                          value={downloadSource}
                          onChange={(event) => setDownloadSource(event.target.value as 'official' | 'bmclapi')}
                          disabled={downloading}
                        >
                          <option value="official">{t('minecraft.downloadSourceOfficial')}</option>
                          <option value="bmclapi">{t('minecraft.downloadSourceMirror')}</option>
                        </select>
                        <p className="field-help">{t('minecraft.downloadSourceHelp')}</p>
                      </div>
                      <div className="form-field minecraft-loader-field">
                        <label className="field-label" htmlFor="mc-download-loader">{t('minecraft.loaderLabel')}</label>
                        <select
                          id="mc-download-loader"
                          className="text-input"
                          value={selectedLoader}
                          onChange={(event) => setSelectedLoader(event.target.value as MinecraftLoaderType)}
                          disabled={downloading}
                        >
                          <option value="vanilla">{t('minecraft.loaderVanilla')}</option>
                          <option value="fabric">{t('minecraft.loaderFabric')}</option>
                          <option value="quilt">{t('minecraft.loaderQuilt')}</option>
                          <option value="forge">{t('minecraft.loaderForge')}</option>
                          <option value="forge-optifine">{t('minecraft.loaderForgeOptiFine')}</option>
                          <option value="neoforge">{t('minecraft.loaderNeoForge')}</option>
                          <option value="optifine">{t('minecraft.loaderOptiFine')}</option>
                          <option value="liteloader">{t('minecraft.loaderLiteLoader')}</option>
                        </select>
                        <p className="field-help">{t('minecraft.loaderHelp')}</p>
                      </div>
                      <div className="minecraft-download-actions">
                        <button
                          id="mc-download-start"
                          type="button"
                          className="btn btn-primary btn-compact"
                          disabled={downloading || downloadPaused || !downloadVersionId || !downloadTargetDir}
                          onClick={() => void downloadMinecraft()}
                        >
                          {downloading ? <Spinner size={13} /> : null}
                          <span>{downloading ? t('minecraft.downloading') : t('minecraft.downloadButton')}</span>
                        </button>
                        {downloading && downloadProgress ? (
                          <span className="minecraft-download-status">
                            {downloadPhaseLabel} {downloadProgress.current}/{downloadProgress.total} ({downloadPercent}%){downloadBytesLabel ? ` · ${downloadBytesLabel}` : ''}{downloadSpeedLabel ? ` · ${downloadSpeedLabel}` : ''}
                          </span>
                        ) : null}
                        {downloading ? (
                          <button
                            id="mc-download-pause"
                            type="button"
                            className="btn btn-secondary btn-compact"
                            disabled={!downloadCancelable}
                            onClick={() => void pauseMinecraftDownload()}
                          >
                            {t('minecraft.downloadPause')}
                          </button>
                        ) : null}
                        {downloadPaused ? (
                          <button
                            id="mc-download-resume"
                            type="button"
                            className="btn btn-primary btn-compact"
                            onClick={() => void downloadMinecraft()}
                          >
                            {t('minecraft.downloadResume')}
                          </button>
                        ) : null}
                        {downloading || downloadPaused ? (
                          <button
                            id="mc-download-cancel"
                            type="button"
                            className="btn btn-secondary btn-compact"
                            disabled={downloading && !downloadCancelable}
                            onClick={() => void cancelMinecraftDownload()}
                          >
                            {t('minecraft.downloadCancel')}
                          </button>
                        ) : null}
                      </div>
                      {downloadPaused ? (
                        <p className="field-help minecraft-download-status">{t('minecraft.downloadPaused')}</p>
                      ) : null}
                      {downloading || downloadPaused ? (
                        <div
                          className="update-progress minecraft-download-progress"
                          role="progressbar"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={downloadPercent}
                        >
                          <span style={{ width: `${downloadPercent}%` }} />
                        </div>
                      ) : null}
                    </>
                  ) : null}
                  {downloadError ? (
                    <div className="form-error" role="alert">{downloadError}</div>
                  ) : null}
                </div>
              </div>
            )}

            <div className="form-grid-2">
              <div className="form-field">
                <label className="field-label" htmlFor="mc-memory">{t('minecraft.memory')}</label>
                <input
                  id="mc-memory"
                  className="text-input"
                  type="number"
                  min={512}
                  max={32768}
                  step={256}
                  value={form.minecraftMemoryMB}
                  onChange={(event) => update('minecraftMemoryMB', Math.min(32768, Math.max(512, Number(event.target.value) || 2048)))}
                />
                <p className="field-help">{t('minecraft.memoryHelp')}</p>
              </div>
              <div className="form-field">
                <label className="checkbox-row" htmlFor="mc-isolation">
                  <input
                    id="mc-isolation"
                    type="checkbox"
                    checked={form.minecraftIsolation}
                    onChange={(event) => update('minecraftIsolation', event.target.checked)}
                  />
                  <span>{t('minecraft.isolation')}</span>
                </label>
                <p className="field-help">{t('minecraft.isolationHelp')}</p>
              </div>
            </div>

            <div className="form-field">
              <label className="field-label" htmlFor="mc-java">
                {t('minecraft.java')} <span className="field-optional">{t('game.optional')}</span>
              </label>
              <div className="path-input-row">
                <input
                  id="mc-java"
                  className="text-input path-input"
                  value={form.javaPath}
                  onChange={(event) => update('javaPath', event.target.value)}
                  placeholder="C:\Program Files\Java\jdk-21\bin\javaw.exe"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button type="button" className="btn btn-secondary btn-compact" onClick={chooseJavaExecutable}>
                  <FolderOpen size={14} />
                  <span>{t('common.browse')}</span>
                </button>
              </div>
              <div className="minecraft-download-actions">
                <button
                  id="mc-download-java"
                  type="button"
                  className="btn btn-secondary btn-compact"
                  disabled={downloadingJava || downloading || !form.minecraftDir.trim() || !form.minecraftVersion}
                  onClick={() => void downloadMatchingJava()}
                >
                  {downloadingJava ? <Spinner size={13} /> : null}
                  <span>{downloadingJava ? t('minecraft.javaDownloading') : t('minecraft.javaDownload')}</span>
                </button>
                {downloadingJava && downloadProgress ? (
                  <span className="minecraft-download-status">{downloadPhaseLabel}{downloadBytesLabel ? ` · ${downloadBytesLabel}` : ''}{downloadSpeedLabel ? ` · ${downloadSpeedLabel}` : ''}</span>
                ) : null}
              </div>
              <p className="field-help">{t('minecraft.javaHelp')}</p>
            </div>
          </>
        ) : (
          <>
        <div className="form-field">
          <label className="field-label" htmlFor="game-exe">
            {t('game.executable')}
          </label>
          <div className="path-input-row">
            <input
              id="game-exe"
              className="text-input path-input"
              value={form.exePath}
              onChange={(event) => update('exePath', event.target.value)}
              placeholder="C:\Games\Your Game\Game.exe"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="button" className="btn btn-secondary btn-compact" onClick={chooseExecutable}>
              <FolderOpen size={14} />
              <span>{t('common.browse')}</span>
            </button>
          </div>
          <p className="field-help">{t('game.exeHelp')}</p>
        </div>

        <div className="form-field">
          <div className="field-label-row">
            <span className="field-label" id="loader-type-label">
              {t('game.launchMethod')}
            </span>
            {['genshin', 'starrail', 'zzz', 'wuwa'].includes(form.presetId) ? (
              <button
                id="detect-anime-loader"
                type="button"
                className="text-link"
                disabled={detectingLoader}
                onClick={() => void detectLoaderForPreset()}
              >
                {detectingLoader ? t('game.detectingLoader') : t('game.detectLoader')}
              </button>
            ) : null}
          </div>
          <div className="segmented segmented--wide" role="group" aria-labelledby="loader-type-label">
            <button
              type="button"
              className={form.loaderType === '3dmigoto' ? 'is-selected' : ''}
              aria-pressed={form.loaderType === '3dmigoto'}
              onClick={() => changeLoaderType('3dmigoto')}
            >
              {t('game.loader3dmigoto')}
            </button>
            <button
              type="button"
              className={form.loaderType === 'custom' ? 'is-selected' : ''}
              aria-pressed={form.loaderType === 'custom'}
              onClick={() => changeLoaderType('custom')}
            >
              {t('game.loaderCustom')}
            </button>
            <button
              type="button"
              className={form.loaderType === 'none' ? 'is-selected' : ''}
              aria-pressed={form.loaderType === 'none'}
              onClick={() => changeLoaderType('none')}
            >
              {t('game.loaderNone')}
            </button>
          </div>
          {form.loaderType === 'none' ? <p className="field-help">{t('game.loaderNoneHelp')}</p> : null}
        </div>

        {form.loaderType === '3dmigoto' ? (
          <div className="form-field">
            <label className="field-label" htmlFor="loader-dir">
              {t('game.loaderFolder')}
            </label>
            <div className="path-input-row">
              <input
                id="loader-dir"
                className="text-input path-input"
                value={form.loaderDir}
                onChange={(event) => update('loaderDir', event.target.value)}
                placeholder="C:\Modding\GIMI"
                autoComplete="off"
                spellCheck={false}
              />
              <button type="button" className="btn btn-secondary btn-compact" onClick={chooseLoaderFolder}>
                <FolderOpen size={14} />
                <span>{t('common.browse')}</span>
              </button>
            </div>
            <p className="field-help">{t('game.loaderFolderHelp')}</p>
          </div>
        ) : form.loaderType === 'custom' ? (
          <>
            <div className="form-field">
              <label className="field-label" htmlFor="loader-exe">
                {t('game.launcherExe')}
              </label>
              <div className="path-input-row">
                <input
                  id="loader-exe"
                  className="text-input path-input"
                  value={form.loaderPath}
                  onChange={(event) => update('loaderPath', event.target.value)}
                  placeholder="C:\Program Files\XXMI Launcher\Resources\Bin\XXMI Launcher.exe"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button type="button" className="btn btn-secondary btn-compact" onClick={chooseCustomLauncher}>
                  <FolderOpen size={14} />
                  <span>{t('common.browse')}</span>
                </button>
              </div>
            </div>

            <div className="form-grid-2">
              <div className="form-field">
                <label className="field-label" htmlFor="loader-args">
                  {t('game.launchArgs')} <span className="field-optional">{t('game.optional')}</span>
                </label>
                <input
                  id="loader-args"
                  className="text-input mono-input"
                  value={form.loaderArgs}
                  onChange={(event) => update('loaderArgs', event.target.value)}
                  placeholder="--nogui --xxmi GIMI"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <div className="form-field">
                <label className="field-label" htmlFor="mods-dir">
                  {t('game.modsFolder')}
                </label>
                <div className="path-input-row">
                  <input
                    id="mods-dir"
                    className="text-input path-input"
                    value={form.modsDir}
                    onChange={(event) => update('modsDir', event.target.value)}
                    placeholder="…\GIMI\Mods"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-icon-compact"
                    aria-label={t('game.browseModsFolder')}
                    title={t('game.browseModsFolder')}
                    onClick={chooseModsFolder}
                  >
                    <FolderOpen size={14} />
                  </button>
                </div>
              </div>
            </div>
            <p className="field-help">{t('game.customHelp')}</p>
          </>
        ) : null}
          </>
        )}

        {error ? (
          <div className="form-error" role="alert">
            {error}
          </div>
        ) : null}

        <div className="form-safety">
          <span>{t('game.safety')}</span>
        </div>
      </form>
    </Modal>
  );
}
