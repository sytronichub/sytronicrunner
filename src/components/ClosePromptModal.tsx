import { useState } from 'react';
import { Minimize2, Power } from 'lucide-react';
import { useApp } from '../app-context';
import { Modal, Spinner } from './ui';

export function ClosePromptModal({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const { t } = app;
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState<'tray' | 'exit' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const resolve = async (action: 'tray' | 'exit') => {
    if (busy) return;
    setBusy(action);
    setError(null);
    try {
      await window.sytronic.resolveCloseAction({ action, remember });
      onClose();
    } catch (caught) {
      const message = app.cleanError(caught);
      setError(message);
      app.toast(t('closePrompt.error'), message, 'error');
      setBusy(null);
    }
  };

  return (
    <Modal
      title={t('closePrompt.title')}
      onClose={onClose}
      width={480}
      closeDisabled={Boolean(busy)}
      className="close-prompt-modal"
    >
      <p className="body-copy close-prompt-body">{t('closePrompt.body')}</p>

      <div className="close-choice-grid">
        <button
          type="button"
          className="close-choice"
          data-autofocus
          disabled={Boolean(busy)}
          onClick={() => void resolve('tray')}
        >
          <span className="close-choice-icon">
            <Minimize2 size={20} strokeWidth={1.8} />
          </span>
          <span className="close-choice-copy">
            <strong>{t('closePrompt.trayTitle')}</strong>
            <span>{t('closePrompt.trayBody')}</span>
          </span>
          {busy === 'tray' ? <Spinner size={16} /> : null}
        </button>

        <button
          type="button"
          className="close-choice"
          disabled={Boolean(busy)}
          onClick={() => void resolve('exit')}
        >
          <span className="close-choice-icon">
            <Power size={20} strokeWidth={1.8} />
          </span>
          <span className="close-choice-copy">
            <strong>{t('closePrompt.exitTitle')}</strong>
            <span>{t('closePrompt.exitBody')}</span>
          </span>
          {busy === 'exit' ? <Spinner size={16} /> : null}
        </button>
      </div>

      <label className="remember-row">
        <input
          type="checkbox"
          checked={remember}
          disabled={Boolean(busy)}
          onChange={(event) => setRemember(event.target.checked)}
        />
        <span>{t('closePrompt.remember')}</span>
      </label>

      {error ? (
        <div className="form-error" role="alert">
          {error}
        </div>
      ) : null}

      <div className="close-prompt-footer">
        <button type="button" className="btn btn-secondary btn-compact" onClick={onClose} disabled={Boolean(busy)}>
          {t('closePrompt.cancel')}
        </button>
      </div>
    </Modal>
  );
}
