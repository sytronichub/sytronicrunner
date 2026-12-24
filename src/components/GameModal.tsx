import { useState, type FormEvent } from 'react';
import { FolderOpen, LoaderCircle, Trash2 } from 'lucide-react';
import { useApp } from '../app-context';
import type { GameEdition, GameProfile, LoaderType, Preset } from '../types';
import { basename, dirname, joinPath } from '../lib/format';
import { ArtTile, Modal } from './ui';

interface GameFormState {
  name: string;
  presetId: string;
  edition: GameEdition | '';
  exePath: string;
  loaderType: LoaderType;
  loaderDir: string;
  loaderPath: string;
  loaderArgs: string;
  modsDir: string;
  accent: string;
  art: string;
}

function initialForm(profile: GameProfile | null): GameFormState {
  if (!profile) {
    return {
      name: '',
      presetId: 'custom',
      edition: '',
      exePath: '',
      loaderType: '3dmigoto',
      loaderDir: '',
      loaderPath: '',
      loaderArgs: '',
      modsDir: '',
      accent: '#6D747A',
      art: 'graphite',
    };
  }
  return {
    name: profile.name,
    presetId: profile.presetId || 'custom',
    edition: profile.edition || '',
    exePath: profile.exePath,
    loaderType: profile.loaderType,
    loaderDir: profile.loaderType === '3dmigoto' ? dirname(profile.loaderPath) : '',
    loaderPath: profile.loaderType === 'custom' ? profile.loaderPath : '',
    loaderArgs: profile.loaderArgs || '',
    modsDir: profile.loaderType === 'custom' ? profile.modsDir : '',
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

export function GameModal({ profile, onClose }: { profile: GameProfile | null; onClose: () => void }) {
  const app = useApp();
  const { t } = app;
  const presets = app.data.presets;
  const [form, setForm] = useState<GameFormState>(() => initialForm(profile));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isSample = profile?.presetId === 'sample';

  const update = <K extends keyof GameFormState>(key: K, value: GameFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    if (error) setError(null);
  };

  const applyPreset = (preset: Preset) => {
    setForm((current) => ({
      ...current,
      presetId: preset.id,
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
      accent: profile ? current.accent : '#6D747A',
      art: profile ? current.art : 'graphite',
    }));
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
  };

  const chooseLoaderFolder = async () => {
    const chosen = await window.sytronic.pickFolder({
      title: t('game.loaderFolder'),
      defaultPath: form.loaderDir || undefined,
    });
    if (chosen) update('loaderDir', chosen);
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

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    if (!isSample && !form.edition) {
      setError(t('game.editionRequired'));
      setBusy(false);
      return;
    }
    const payload: Record<string, unknown> = {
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
    } else {
      payload.loaderPath = form.loaderPath;
      payload.modsDir = form.modsDir;
    }
    try {
      if (profile) {
        await window.sytronic.updateGame(profile.id, payload);
        app.toast(t('toast.profileUpdated'), t('toast.profileUpdatedDetail', { name: form.name || profile.name }), 'success');
      } else {
        await window.sytronic.createGame(payload);
        app.toast(t('toast.profileCreated'), t('toast.profileCreatedDetail', { name: form.name || 'Sytronic Runner' }), 'success');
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
              {selectedPreset ? t('game.presetNote', { family: selectedPreset.loaderFamily }) : t('game.customNote')}
            </p>
          </div>
        )}

        {!isSample ? (
          <div className="form-field">
            <span className="field-label" id="game-edition-label">
              {t('game.edition')}
            </span>
            <div
              className="segmented segmented--wide game-edition-control"
              role="radiogroup"
              aria-labelledby="game-edition-label"
            >
              {(['cn', 'global'] as const).map((edition) => (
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
          <span className="field-label" id="loader-type-label">
            {t('game.launchMethod')}
          </span>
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
          </div>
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
        ) : (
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
