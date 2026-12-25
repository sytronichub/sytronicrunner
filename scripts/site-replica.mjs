import { translate } from '../shared/i18n.js';

const localeTags = {
  en: 'en-US',
  'zh-CN': 'zh-CN',
  'zh-TW': 'zh-TW',
  ja: 'ja-JP',
  ko: 'ko-KR',
};

const icons = {
  overview:
    '<path d="M7 8h10a4 4 0 0 1 3.7 5.5l-1 2.7a2.3 2.3 0 0 1-4 .3L14.2 15H9.8l-1.5 1.5a2.3 2.3 0 0 1-4-.3l-1-2.7A4 4 0 0 1 7 8Z"/><path d="M8 11v4M6 13h4M16 11.6h.01M18 14.4h.01"/>',
  library: '<path d="M4 5v14M9 5v14M14 5l5 14"/>',
  activity: '<path d="M3 12h4l2.2-6 4.1 12 2.2-6H21"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4ZM14 6l4 4"/>',
  folder: '<path d="M3 6h7l2 2h9v10H3V6Z"/>',
  play: '<path d="m8 5 11 7-11 7V5Z" fill="currentColor" stroke="none"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  feedback: '<path d="M4 5h16v12H9l-5 3V5Z"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6 18 18M18 6l-1.4 1.4M7.4 16.6 6 18"/>',
  cube: '<path d="m12 3.5 8 4.6v8.8l-8 4.6-8-4.6V8.1l8-4.6Z"/><path d="m4 8.1 8 4.7 8-4.7M12 12.8v8.7"/>',
};

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function icon(name) {
  return `<svg class="rep-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.overview}</svg>`;
}

function logo() {
  return '<svg class="rep-brand-logo" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="5" fill="#EF5B25"/><path d="M6.8 6.7 11.8 12 6.8 17.3M12.3 6.7 17.3 12 12.3 17.3" fill="none" stroke="#15181B" stroke-width="2.1" stroke-linecap="square" stroke-linejoin="miter"/><rect x="17.7" y="15.7" width="2.1" height="2.1" fill="#fff"/></svg>';
}

function relativeTime(locale, value, unit) {
  try {
    return new Intl.RelativeTimeFormat(localeTags[locale.code] || 'en-US', { numeric: 'auto' }).format(value, unit);
  } catch {
    return `${Math.abs(value)} ${unit}${Math.abs(value) === 1 ? '' : 's'} ago`;
  }
}

function shortDate(locale, date) {
  try {
    return new Intl.DateTimeFormat(localeTags[locale.code] || 'en-US', { month: 'short', day: 'numeric' }).format(date);
  } catch {
    return 'Dec 18';
  }
}

function sidebar(locale, page, version, t) {
  const item = (id, label) =>
    `<div class="rep-nav-item${page === id ? ' is-active' : ''}">${icon(id)}<span>${escapeHtml(label)}</span></div>`;
  return `<aside class="rep-sidebar">
    <div class="rep-side-inner">
      <div class="rep-side-label">${escapeHtml(t('nav.workspace'))}</div>
      <div class="rep-nav">
        ${item('overview', t('nav.overview'))}
        ${item('library', t('nav.library'))}
        ${item('activity', t('nav.activity'))}
      </div>
      <div class="rep-side-rule"></div>
      <div class="rep-side-label rep-side-label--profiles"><span>${escapeHtml(t('nav.gameProfiles'))}</span><span>1</span></div>
      <div class="rep-profile-tab">
        ${logo()}
        <div><strong>Starlit Echo</strong><span>${escapeHtml(t('nav.sample'))}</span></div>
      </div>
      <div class="rep-add-game"><span class="rep-plus">+</span><span>${escapeHtml(t('nav.addGame'))}</span></div>
    </div>
    <div class="rep-side-footer">
      <div class="rep-side-link">${icon('feedback')}<span>${escapeHtml(t('nav.feedback'))}</span></div>
      <div class="rep-side-bottom">${icon('settings')}<span>${escapeHtml(t('nav.settings'))}</span><em>v${escapeHtml(version)}</em></div>
    </div>
  </aside>`;
}

function shell(locale, page, content, ariaLabel, version) {
  const t = (key, params) => translate(locale.code, key, params);
  const crumb = page === 'overview' ? t('topbar.pageOverview') : t('topbar.pageLibrary');
  return `<div class="app-replica app-replica--${page}" role="img" aria-label="${escapeHtml(ariaLabel)}">
    <div class="rep-titlebar">
      <div class="rep-titlebar-brand">${logo()}<span class="rep-brand-strong">SYTRONIC</span><span class="rep-brand-rule"></span><span class="rep-brand-light">RUNNER</span></div>
    </div>
    <div class="rep-body">
      ${sidebar(locale, page, version, t)}
      <div class="rep-main">
        <div class="rep-topbar"><span>Starlit Echo</span><span class="rep-crumb-sep">›</span><span>${escapeHtml(crumb)}</span></div>
        ${content}
      </div>
    </div>
  </div>`;
}

const overviewMods = [
  { name: 'Moonlit Atelier', author: 'Lune Works', category: 'category.outfits', version: '1.3.0' },
  { name: 'Starlace Hair', author: 'Mina K.', category: 'category.cosmetics', version: '1.1.2' },
  { name: 'Cinderwing Coat', author: 'Mina K.', category: 'category.outfits', version: '1.0.4' },
  { name: 'Aurora HUD', author: 'Kite Systems', category: 'category.interface', version: '2.0.1' },
];

export function overviewReplica(locale, content, version) {
  const t = (key, params) => translate(locale.code, key, params);
  const threeHoursAgo = relativeTime(locale, -3, 'hour');
  const dec18 = shortDate(locale, new Date('2026-12-18T12:00:00Z'));
  const mods = overviewMods
    .map(
      (mod) => `<div class="rep-mod-row">
          <div><strong>${escapeHtml(mod.name)}</strong><small>${escapeHtml(mod.author)} · ${escapeHtml(t(mod.category))} · v${escapeHtml(mod.version)}</small></div>
          <span class="rep-toggle is-on"></span>
        </div>`,
    )
    .join('\n        ');
  const contentHtml = `<div class="rep-page rep-page--overview">
      <div class="rep-page-head">
        <div class="rep-page-head-copy"><div class="rep-page-title">${escapeHtml(t('overview.title'))}</div><p>${escapeHtml(t('overview.subtitleSample'))}</p></div>
        <span class="rep-btn rep-btn--outline">${icon('edit')}<span>${escapeHtml(t('common.editProfile'))}</span></span>
      </div>
      <div class="rep-profile-card">
        <div class="rep-profile-art">
          <span class="rep-app-logo">${logo()}</span>
          <span class="rep-profile-badge">${escapeHtml(t('overview.profileBadgeSample'))}</span>
        </div>
        <div class="rep-profile-main">
          <div class="rep-eyebrow">${escapeHtml(t('overview.currentProfile'))}</div>
          <div class="rep-profile-name">Starlit Echo</div>
          <div class="rep-profile-meta">${escapeHtml(t('overview.loaderCustom'))}<span>·</span>SAMPLE</div>
          <div class="rep-profile-path">${icon('folder')}<span>…\\artifacts\\.site-preview\\${escapeHtml(locale.code)}\\demo-game\\Starlit Echo Demo.exe</span></div>
          <div class="rep-profile-actions">
            <span class="rep-btn rep-btn--primary">${icon('play')}<span>${escapeHtml(t('overview.launch'))}</span></span>
            <span class="rep-btn rep-btn--outline">${escapeHtml(t('overview.launchClean'))}</span>
            <span class="rep-launch-note">${escapeHtml(t('overview.armedNoteOther', { count: 4 }))}</span>
          </div>
        </div>
        <dl class="rep-profile-facts">
          <div><dt>${escapeHtml(t('overview.lastPlayed'))}</dt><dd>${escapeHtml(threeHoursAgo)}</dd></div>
          <div><dt>${escapeHtml(t('overview.modsFolder'))}</dt><dd>…\\artifacts\\.site-preview\\${escapeHtml(locale.code)}\\demo-game\\Mods</dd></div>
          <div><dt>${escapeHtml(t('overview.launchArgs'))}</dt><dd>${escapeHtml(t('overview.launchArgsNone'))}</dd></div>
        </dl>
      </div>
      <div class="rep-overview-lower">
        <div class="rep-panel rep-armed-panel">
          <div class="rep-panel-head">
            <div><strong>${escapeHtml(t('overview.armedMods'))}</strong><small>${escapeHtml(t('overview.armedSummary', { armed: 4, total: 6 }))}</small></div>
            <span class="rep-head-link">${escapeHtml(t('common.openLibrary'))} <span aria-hidden="true">→</span></span>
          </div>
          <div class="rep-mod-list">
        ${mods}
          </div>
        </div>
        <div class="rep-panel rep-activity-panel">
          <div class="rep-panel-head">
            <strong>${escapeHtml(t('overview.recentActivity'))}</strong>
            <span class="rep-head-link">${escapeHtml(t('overview.viewAll'))} <span aria-hidden="true">→</span></span>
          </div>
          <div class="rep-activity-list">
            <div class="rep-activity-row">
              <span class="rep-activity-icon">${icon('play')}</span>
              <div><strong>Session closed</strong><small>Starlit Echo · sample run · 5s</small></div>
              <span class="rep-activity-time">${escapeHtml(threeHoursAgo)}</span>
            </div>
            <div class="rep-activity-row">
              <span class="rep-activity-icon">${icon('cube')}</span>
              <div><strong>Mods armed</strong><small>4 of 6 mods ready for Starlit Echo</small></div>
              <span class="rep-activity-time">${escapeHtml(threeHoursAgo)}</span>
            </div>
            <div class="rep-activity-row">
              <span class="rep-activity-icon">${icon('overview')}</span>
              <div><strong>Sample profile created</strong><small>Starlit Echo · bundled demo workspace</small></div>
              <span class="rep-activity-time">${escapeHtml(dec18)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>`;
  return shell(locale, 'overview', contentHtml, content.hero.alt, version);
}

const libraryMods = [
  { name: 'Moonlit Atelier', author: 'Lune Works', category: 'category.outfits', version: '1.3.0', size: '464 B', armed: true },
  { name: 'Starlace Hair', author: 'Mina K.', category: 'category.cosmetics', version: '1.1.2', size: '320 B', armed: true },
  { name: 'Cinderwing Coat', author: 'Mina K.', category: 'category.outfits', version: '1.0.4', size: '326 B', armed: true },
  { name: 'Aurora HUD', author: 'Kite Systems', category: 'category.interface', version: '2.0.1', size: '316 B', armed: true },
  { name: 'Mint Tea Charm', author: 'Lune Works', category: 'category.accessories', version: '1.0.0', size: '326 B', armed: false },
  { name: 'Night Parade', author: 'Kite Systems', category: 'category.interface', version: '0.9.3', size: '322 B', armed: false },
];

export function libraryReplica(locale, content, version) {
  const t = (key, params) => translate(locale.code, key, params);
  const rows = libraryMods
    .map(
      (mod) => `<div class="rep-table-row">
          <div class="rep-table-mod"><strong>${escapeHtml(mod.name)}</strong><small>${escapeHtml(mod.author)}</small></div>
          <span class="rep-table-cell">${escapeHtml(t(mod.category))}</span>
          <span class="rep-table-cell">v${escapeHtml(mod.version)}</span>
          <span class="rep-table-cell">${escapeHtml(mod.size)}</span>
          <span class="rep-table-cell rep-table-toggle"><span class="rep-toggle${mod.armed ? ' is-on' : ''}"></span></span>
        </div>`,
    )
    .join('\n        ');
  const contentHtml = `<div class="rep-page rep-page--library">
      <div class="rep-page-head">
        <div class="rep-page-head-copy"><div class="rep-page-title">${escapeHtml(t('library.title'))}</div><p>${escapeHtml(t('library.subtitle', { name: 'Starlit Echo' }))}</p></div>
        <span class="rep-btn rep-btn--primary rep-btn--add">${icon('plus')}<span>${escapeHtml(t('common.addMods'))}</span></span>
      </div>
      <div class="rep-library-toolbar">
        <div class="rep-search">${icon('search')}<span>${escapeHtml(t('library.searchPlaceholder'))}</span></div>
        <div class="rep-filter">
          <span class="is-active">${escapeHtml(t('library.filterAll'))} <em>6</em></span>
          <span>${escapeHtml(t('library.filterArmed'))} <em>4</em></span>
          <span>${escapeHtml(t('library.filterIdle'))} <em>2</em></span>
        </div>
        <span class="rep-entry-count">${escapeHtml(t('library.countOther', { count: 6 }))}</span>
      </div>
      <div class="rep-table">
        <div class="rep-table-head">
          <span>${escapeHtml(t('library.columnMod'))}</span>
          <span>${escapeHtml(t('library.columnCategory'))}</span>
          <span>${escapeHtml(t('library.columnVersion'))}</span>
          <span>${escapeHtml(t('library.columnSize'))}</span>
          <span>${escapeHtml(t('library.columnArmed'))}</span>
        </div>
        <div class="rep-table-body">
        ${rows}
        </div>
      </div>
    </div>`;
  return shell(locale, 'library', contentHtml, content.showcase.alt, version);
}
