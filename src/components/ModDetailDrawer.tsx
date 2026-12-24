import { useEffect, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { useApp } from '../app-context';
import { categoryLabel, sourceLabel } from '../lib/display';
import { formatBytes, formatDate, joinPath } from '../lib/format';
import { Switch } from './ui';

export function ModDetailDrawer({ modId, onClose }: { modId: string; onClose: () => void }) {
  const app = useApp();
  const { t, locale } = app;
  const mod = app.data.workspace.mods.find((item) => item.id === modId) || null;
  const profile = mod ? app.data.workspace.profiles.find((item) => item.id === mod.profileId) || null : null;
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  if (!mod || !profile) return null;
  const running = app.isRunning(profile.id);

  const handleToggle = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    await app.toggleMod(mod, next);
    setBusy(false);
  };

  const requestRemove = () => {
    app.setModal({
      type: 'confirm',
      title: t('detail.removeConfirmTitle', { name: mod.name }),
      body: t('detail.removeConfirmBody', { profile: profile.name }),
      confirmLabel: t('detail.removeConfirmLabel'),
      tone: 'danger',
      onConfirm: async () => {
        await window.sytronic.removeMod(mod.id);
        app.toast(t('toast.modRemoved'), t('toast.modRemovedDetail', { name: mod.name, profile: profile.name }));
      },
    });
  };

  return (
    <div
      className="drawer-layer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={mod.name}>
        <button
          type="button"
          className="drawer-close icon-button"
          aria-label={t('detail.closeLabel')}
          title={t('common.close')}
          onClick={onClose}
        >
          <X size={16} />
        </button>

        <div className="drawer-content">
          <div className="drawer-heading">
            <span className="eyebrow">
              {categoryLabel(t, mod.category)}
              {mod.version ? (
                <>
                  {' '}
                  <span className="eyebrow-separator">/</span> v{mod.version}
                </>
              ) : null}
            </span>
            <h2>{mod.name}</h2>
            {mod.author ? <p className="drawer-author">{t('detail.author', { author: mod.author })}</p> : null}
          </div>

          <p className="drawer-description">{mod.description || t('detail.descriptionFallback')}</p>

          <dl className="detail-facts">
            <div>
              <dt>{t('detail.files')}</dt>
              <dd>{mod.fileCount}</dd>
            </div>
            <div>
              <dt>{t('detail.size')}</dt>
              <dd>{formatBytes(mod.sizeBytes, locale)}</dd>
            </div>
            <div>
              <dt>{t('detail.installed')}</dt>
              <dd>{formatDate(mod.installedAt, 'long', locale)}</dd>
            </div>
            <div>
              <dt>{t('detail.source')}</dt>
              <dd>{sourceLabel(t, mod.source)}</dd>
            </div>
          </dl>

          <div className="drawer-section">
            <div className="drawer-section-label">{t('detail.libraryPath')}</div>
            <code className="path-chip">{joinPath(joinPath('library', profile.id), mod.id)}</code>
          </div>

          <div className="drawer-arm">
            <div className="drawer-arm-copy">
              <strong>{t('detail.armedTitle')}</strong>
              <span>
                {running
                  ? t('detail.runningNote', { name: profile.name })
                  : mod.enabled
                    ? t('detail.armedOn', { name: profile.name })
                    : t('detail.armedOff')}
              </span>
            </div>
            <Switch
              checked={mod.enabled}
              disabled={running || busy}
              label={t(mod.enabled ? 'library.disarmLabel' : 'library.armLabel', { name: mod.name })}
              onChange={(next) => void handleToggle(next)}
            />
          </div>

          <div className="drawer-footer">
            <button type="button" className="btn btn-danger-quiet" onClick={requestRemove} disabled={running || busy}>
              <Trash2 size={14} />
              <span>{t('detail.remove')}</span>
            </button>
            <span className="drawer-file-count">
              {t(mod.fileCount === 1 ? 'detail.fileCountOne' : 'detail.fileCountOther', { count: mod.fileCount })}
            </span>
          </div>
        </div>
      </aside>
    </div>
  );
}
