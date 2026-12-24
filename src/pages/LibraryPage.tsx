import { useMemo, useState } from 'react';
import { Package, Plus, Search, X } from 'lucide-react';
import { useApp } from '../app-context';
import { PageHead } from '../components/PageHead';
import { Switch } from '../components/ui';
import { categoryLabel } from '../lib/display';
import { formatBytes } from '../lib/format';
import type { Mod } from '../types';

type ModFilter = 'all' | 'armed' | 'idle';

export function LibraryPage() {
  const app = useApp();
  const { activeProfile, activeMods, t, locale } = app;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ModFilter>('all');

  const counts = useMemo(
    () => ({
      all: activeMods.length,
      armed: activeMods.filter((mod) => mod.enabled).length,
      idle: activeMods.filter((mod) => !mod.enabled).length,
    }),
    [activeMods],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return activeMods.filter((mod) => {
      if (filter === 'armed' && !mod.enabled) return false;
      if (filter === 'idle' && mod.enabled) return false;
      if (!needle) return true;
      return [mod.name, mod.author, categoryLabel(t, mod.category), mod.version].some((value) =>
        String(value || '').toLowerCase().includes(needle),
      );
    });
  }, [activeMods, filter, query, t]);

  if (!activeProfile) {
    return (
      <div className="page page--library">
        <PageHead title={t('library.title')} subtitle={t('library.noProfileSubtitle')} />
        <section className="panel simple-empty">
          <div className="simple-empty-icon">
            <Package size={22} strokeWidth={1.7} />
          </div>
          <h2>{t('library.noProfileTitle')}</h2>
          <p>{t('library.noProfileBody')}</p>
          <button type="button" className="btn btn-primary" onClick={() => app.setModal({ type: 'game' })}>
            <Plus size={15} />
            <span>{t('library.addGame')}</span>
          </button>
        </section>
      </div>
    );
  }

  const profile = activeProfile;
  const running = app.isRunning(profile.id);

  const openMod = (mod: Mod) => app.setModal({ type: 'modDetail', modId: mod.id });
  const countText =
    filtered.length === activeMods.length
      ? t(activeMods.length === 1 ? 'library.countOne' : 'library.countOther', { count: activeMods.length })
      : t('library.shownOf', { shown: filtered.length, total: activeMods.length });

  return (
    <div className="page page--library">
      <PageHead title={t('library.title')} subtitle={t('library.subtitle', { name: profile.name })}>
        <button type="button" className="btn btn-primary" onClick={() => app.setModal({ type: 'addMods' })}>
          <Plus size={15} />
          <span>{t('common.addMods')}</span>
        </button>
      </PageHead>

      {running ? (
        <div className="running-inline" role="status">
          <span className="status-dot status-dot--orange status-dot--pulse" />
          <span>{t('library.runningNote', { name: profile.name })}</span>
        </div>
      ) : null}

      <div className="toolbar">
        <div className="search-box">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('library.searchPlaceholder')}
            aria-label={t('library.searchLabel')}
            spellCheck={false}
          />
          {query ? (
            <button
              type="button"
              className="search-clear"
              aria-label={t('library.clearSearch')}
              title={t('library.clearSearch')}
              onClick={() => setQuery('')}
            >
              <X size={13} />
            </button>
          ) : null}
        </div>

        <div className="segmented" role="tablist" aria-label={t('library.filterGroup')}>
          {(
            [
              ['all', 'library.filterAll', counts.all],
              ['armed', 'library.filterArmed', counts.armed],
              ['idle', 'library.filterIdle', counts.idle],
            ] as const
          ).map(([value, labelKey, count]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={filter === value}
              className={filter === value ? 'is-selected' : ''}
              onClick={() => setFilter(value)}
            >
              {t(labelKey)}
              <span className="segment-count">{count}</span>
            </button>
          ))}
        </div>

        <span className="toolbar-meta" aria-live="polite">
          {countText}
        </span>
      </div>

      {activeMods.length === 0 ? (
        <section className="panel simple-empty simple-empty--library">
          <div className="simple-empty-icon">
            <Package size={22} strokeWidth={1.7} />
          </div>
          <h2>{t('library.emptyTitle')}</h2>
          <p>{t('library.emptyBody')}</p>
          <button type="button" className="btn btn-primary" onClick={() => app.setModal({ type: 'addMods' })}>
            <Plus size={15} />
            <span>{t('library.addFirstMod')}</span>
          </button>
        </section>
      ) : (
        <section className="panel mod-table" aria-label={t('library.tableLabel', { name: profile.name })}>
          <div className="mod-table-head" aria-hidden="true">
            <span>{t('library.columnMod')}</span>
            <span>{t('library.columnCategory')}</span>
            <span>{t('library.columnVersion')}</span>
            <span>{t('library.columnSize')}</span>
            <span className="mod-head-armed">{t('library.columnArmed')}</span>
          </div>

          {filtered.length === 0 ? (
            <div className="table-empty">
              <strong>{t('library.noMatchesTitle')}</strong>
              <p>{t('library.noMatchesBody')}</p>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={() => {
                  setQuery('');
                  setFilter('all');
                }}
              >
                {t('library.clearFilters')}
              </button>
            </div>
          ) : (
            <div className="mod-rows">
              {filtered.map((mod) => (
                <div
                  key={mod.id}
                  className="mod-row"
                  role="button"
                  tabIndex={0}
                  aria-label={t('library.rowLabel', {
                    name: mod.name,
                    state: mod.enabled ? t('library.stateArmed') : t('library.stateIdle'),
                  })}
                  onClick={() => openMod(mod)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      openMod(mod);
                    }
                  }}
                >
                  <div className="mod-identity">
                    <div className="mod-identity-copy">
                      <strong title={mod.name}>{mod.name}</strong>
                      {mod.author ? <span title={mod.author}>{mod.author}</span> : null}
                    </div>
                  </div>
                  <span className="mod-cell-text mod-category">{categoryLabel(t, mod.category)}</span>
                  <span className="mod-cell-text mod-version">{mod.version ? `v${mod.version}` : ''}</span>
                  <span className="mod-cell-text mod-size">{formatBytes(mod.sizeBytes, locale)}</span>
                  <div className="mod-armed">
                    <Switch
                      checked={mod.enabled}
                      disabled={running}
                      label={t(mod.enabled ? 'library.disarmLabel' : 'library.armLabel', { name: mod.name })}
                      onChange={(next) => void app.toggleMod(mod, next)}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
