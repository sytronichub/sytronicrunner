import { useState } from 'react';
import { ArrowRight, FileArchive, FolderInput, LoaderCircle, Upload } from 'lucide-react';
import { useApp, type ModalState } from '../app-context';
import { Modal, Spinner } from './ui';

// ---------------------------------------------------------------------- add mods

export function AddModsModal({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const { t } = app;
  const profile = app.activeProfile;
  const [busy, setBusy] = useState<'folder' | 'zip' | 'jar' | 'resourcepack' | 'shader' | 'modpack' | null>(null);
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

  const handleMinecraftModpack = async (action: 'import' | 'export') => {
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
      } else {
        const result = await window.sytronic.exportMinecraftModpack(profile.id);
        if (result.cancelled) return;
        app.toast(
          t('toast.modpackExported'),
          t('toast.modpackExportedDetail', { count: result.files ?? 0, name: profile.name }),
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
      {isMinecraft ? (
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
