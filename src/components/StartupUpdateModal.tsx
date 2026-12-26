import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../app-context';
import { Modal, Spinner } from './ui';
import type { UpdateCheckResult } from '../types';

function inlineMarkdown(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

function ReleaseNotes({ notes }: { notes: string }) {
  const app = useApp();
  const value = String(notes || '').replace(/\r\n/g, '\n').trim();
  if (!value) return <p className="muted-copy">{app.t('startupUpdate.noNotes')}</p>;

  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let listKey = 0;
  let blockKey = 0;
  const flushList = () => {
    if (!list.length) return;
    const key = `list-${listKey++}`;
    blocks.push(
      <ul key={key} className="startup-update-notes-list">
        {list.map((item, index) => <li key={index}>{inlineMarkdown(item)}</li>)}
      </ul>,
    );
    list = [];
  };
  for (const raw of value.split('\n')) {
    const line = raw.trim();
    if (!line) {
      flushList();
      continue;
    }
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    if (heading) {
      flushList();
      blocks.push(<h4 key={`heading-${blockKey++}`}>{inlineMarkdown(heading[1])}</h4>);
      continue;
    }
    const item = /^(?:[-*]|\d+[.)])\s+(.+)$/.exec(line);
    if (item) {
      list.push(item[1]);
      continue;
    }
    flushList();
    blocks.push(<p key={`paragraph-${blockKey++}`}>{inlineMarkdown(line)}</p>);
  }
  flushList();
  return <div className="startup-update-notes">{blocks}</div>;
}

export function StartupUpdateModal({
  result,
  onClose,
}: {
  result: UpdateCheckResult;
  onClose: () => void;
}) {
  const app = useApp();
  const { t } = app;
  const [phase, setPhase] = useState<'idle' | 'downloading' | 'installing'>('idle');
  const [error, setError] = useState<string | null>(null);
  const busy = phase !== 'idle';

  useEffect(() => {
    return window.sytronic.onUpdateProgress((progress) => {
      if (progress.phase === 'downloading') setPhase('downloading');
      if (progress.phase === 'installing') setPhase('installing');
      if (progress.phase === 'cancelled') setPhase('idle');
    });
  }, []);

  const install = async () => {
    if (busy) return;
    setPhase('downloading');
    setError(null);
    try {
      const outcome = await window.sytronic.installUpdate(result.latestVersion);
      if (outcome.cancelled) {
        setPhase('idle');
        app.toast(t('settings.updateCancelled'));
      } else if (outcome.installing) {
        setPhase('installing');
      } else {
        setPhase('idle');
      }
    } catch (caught) {
      setPhase('idle');
      setError(app.cleanError(caught));
    }
  };

  const cancel = async () => {
    if (phase !== 'downloading') return;
    try {
      await window.sytronic.cancelUpdate();
    } catch (caught) {
      setError(app.cleanError(caught));
    }
  };

  const openRelease = async () => {
    try {
      await window.sytronic.openUpdateRelease(result.htmlUrl);
    } catch (caught) {
      setError(app.cleanError(caught));
    }
  };

  const footer = (
    <>
      {phase === 'idle' ? (
        <button type="button" className="btn btn-secondary btn-compact" onClick={onClose}>
          {t('startupUpdate.later')}
        </button>
      ) : null}
      <div className="modal-footer-spacer" />
      {phase === 'idle' ? (
        <button type="button" className="btn btn-secondary btn-compact" onClick={() => void openRelease()}>
          {t('settings.openRelease')}
        </button>
      ) : null}
      {phase === 'downloading' ? (
        <button type="button" className="btn btn-secondary btn-compact" onClick={() => void cancel()}>
          {t('settings.cancelUpdate')}
        </button>
      ) : null}
      {phase === 'idle' && result.installable ? (
        <button type="button" className="btn btn-primary btn-compact" onClick={() => void install()}>
          {t('settings.installUpdate', { version: result.latestVersion })}
        </button>
      ) : null}
      {phase === 'installing' ? (
        <span className="startup-update-installing"><Spinner size={14} />{t('settings.installingUpdate')}</span>
      ) : null}
    </>
  );

  return (
    <Modal
      title={t('settings.updateAvailable', { version: result.latestVersion })}
      description={t('startupUpdate.body')}
      onClose={onClose}
      closeDisabled={busy}
      width={640}
      className="startup-update-modal"
      footer={footer}
    >
      <div className="startup-update-body">
        <h3>{t('startupUpdate.notesTitle')}</h3>
        <ReleaseNotes notes={result.releaseNotes} />
        {!result.installable ? <p className="startup-update-note">{t('settings.installUnavailable')}</p> : null}
        {phase === 'downloading' ? (
          <div className="startup-update-progress" role="status">
            <Spinner size={14} />
            <span>{t('settings.downloadingUpdate', { version: result.latestVersion })}</span>
          </div>
        ) : null}
        {error ? <div className="form-error" role="alert">{error}</div> : null}
      </div>
    </Modal>
  );
}
