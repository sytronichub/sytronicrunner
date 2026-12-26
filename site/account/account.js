(() => {
  const API_BASE = 'https://sytronic-cloud.sytronichub.com';
  const STORAGE_KEY = 'sytronic-runner-web-session-v1';
  const MICROSOFT_OAUTH_KEY = 'sytronic-runner-web-microsoft-oauth-v1';
  const FLASH_KEY = 'sytronic-runner-web-flash-v1';
  const root = document.getElementById('accountRoot');
  const content = document.getElementById('accountContent');
  const notice = document.getElementById('accountNotice');
  const messages = JSON.parse(document.getElementById('account-i18n').textContent);
  let noticeTimer = 0;
  let hubTimer = 0;

  const state = {
    session: loadSession(),
    overview: null,
    loading: Boolean(loadSession()),
    loadError: '',
    flow: null,
    busy: '',
    tab: 'overview',
  };

  const MICROSOFT_LOGO = '<svg class="xw-provider-logo" width="20" height="20" viewBox="0 0 23 23" aria-hidden="true"><path fill="#F25022" d="M1 1h10v10H1z"/><path fill="#7FBA00" d="M12 1h10v10H12z"/><path fill="#00A4EF" d="M1 12h10v10H1z"/><path fill="#FFB900" d="M12 12h10v10H12z"/></svg>';
  const SYTRONIC_LOGO = '<img class="xw-provider-logo" src="/assets/sytronic-account.png" width="22" height="22" alt="">';

  class ApiError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }

  function t(key, params = {}) {
    const pattern = messages[key] ?? key;
    return String(pattern).replace(/\{(\w+)\}/g, (_match, name) =>
      params[name] === undefined || params[name] === null ? `{${name}}` : String(params[name]),
    );
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function maskEmail(email) {
    const value = String(email || '');
    const at = value.indexOf('@');
    if (at <= 0) return value;
    const local = value.slice(0, at);
    const domain = value.slice(at + 1);
    if (!local || !domain || local.includes('*')) return value;
    if (local.length === 1) return `${local}***@${domain}`;
    if (local.length === 2) return `${local[0]}***${local[1]}@${domain}`;
    return `${local[0]}***${local[local.length - 1]}@${domain}`;
  }

  function randomBase64Url(bytes = 32) {
    const data = new Uint8Array(bytes);
    crypto.getRandomValues(data);
    let binary = '';
    for (const byte of data) binary += String.fromCharCode(byte);
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  }

  async function sha256Base64Url(value) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    const bytes = new Uint8Array(digest);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  }

  function loadSession() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const value = JSON.parse(raw);
      if (!value?.token || (value.expiresAt && Date.parse(value.expiresAt) <= Date.now())) {
        localStorage.removeItem(STORAGE_KEY);
        return null;
      }
      return value;
    } catch {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        /* ignore storage access errors */
      }
      return null;
    }
  }

  function adoptSession(value) {
    if (!value?.token) return;
    state.session = { token: value.token, expiresAt: value.expiresAt || null, user: value.user || state.session?.user || null };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.session));
    } catch {
      /* The session still works for this tab when storage is unavailable. */
    }
  }

  function clearSession() {
    state.session = null;
    state.overview = null;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore storage access errors */
    }
  }

  function showNotice(message, tone = 'error') {
    window.clearTimeout(noticeTimer);
    notice.textContent = message;
    notice.className = `xw-notice xw-notice--${tone}`;
    notice.hidden = false;
    noticeTimer = window.setTimeout(() => {
      notice.hidden = true;
    }, tone === 'error' ? 9000 : 5500);
  }

  function reportError(error) {
    showNotice(error?.message || t('web.actionFailed'), 'error');
  }

  async function api(path, { method = 'GET', body, auth = true } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth && state.session?.token) headers.Authorization = `Bearer ${state.session.token}`;
    let response;
    try {
      response = await fetch(API_BASE + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined,
      });
    } catch {
      throw new ApiError(0, t('web.networkError'));
    }
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (response.status === 401 && auth && state.session) {
      clearSession();
      throw new ApiError(401, t('web.sessionExpired'));
    }
    if (!response.ok) throw new ApiError(response.status, data?.error || t('web.actionFailed'));
    return data || {};
  }

  function duration(seconds) {
    const value = Math.max(0, Number(seconds) || 0);
    return t('cloud.totalDuration', {
      hours: Math.floor(value / 3600),
      minutes: Math.floor((value % 3600) / 60),
    });
  }

  function gameRecordLabel(game) {
    const base = String(game?.gameName || '').trim();
    const profile = String(game?.profileName || '').trim();
    if (!base) return profile || String(game?.profileId || '') || 'Game';
    const region = game?.edition === 'cn' ? 'CN' : game?.edition === 'global' ? 'Global' : '';
    const real = `${base}${region ? ` (${region})` : ''}`;
    if (!profile || profile === real || profile === base) return real;
    return `${profile} (${real})`;
  }

  function formatBytes(value) {
    const bytes = Number(value) || 0;
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatDate(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    try {
      return new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
        year: 'numeric', month: 'short', day: 'numeric',
      }).format(date);
    } catch {
      return date.toLocaleDateString();
    }
  }

  function button(label, action, className = 'xw-btn xw-btn--secondary', attrs = '') {
    return `<button type="button" class="${className}" data-action="${action}" ${attrs}>${escapeHtml(label)}</button>`;
  }

  function statusLabel(item) {
    const checked = Boolean(item.value);
    return `<button type="button" class="xw-switch${checked ? ' is-on' : ''}" role="switch" aria-checked="${checked}" aria-label="${escapeHtml(item.label)}" data-action="${item.action}" ${item.disabled ? 'disabled' : ''}><span class="xw-switch-thumb"></span></button>`;
  }

  function flowBox(flow) {
    if (!flow || flow.type !== 'hub') return '';
    const title = flow.mode === 'login' ? t('cloud.hubWaitingLogin') : t('cloud.hubWaitingLink');
    return `<div class="xw-flow" role="status">
      <p class="xw-flow-eyebrow">${escapeHtml(title)}</p>
      <p>${escapeHtml(t('cloud.hubWaitingBody'))}</p>
      <div class="xw-flow-actions">
        ${flow.authorizeUrl ? `<a class="xw-btn xw-btn--green" href="${escapeHtml(flow.authorizeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t(flow.mode === 'login' ? 'cloud.hubSignIn' : 'cloud.hubConnect'))}</a>` : ''}
        <button type="button" class="xw-btn xw-btn--ghost" data-action="cancel-flow">${escapeHtml(t('web.flowCancel'))}</button>
      </div>
    </div>`;
  }

  function renderLoading() {
    return `<div class="xw-console">
      <div class="xw-loading">
        <span class="xw-spinner" aria-hidden="true"></span>
        <p>${escapeHtml(state.loadError || t('web.loading'))}</p>
        ${state.loadError ? button(t('web.retry'), 'refresh') : ''}
      </div>
    </div>`;
  }

  function renderSignedOut() {
    const flow = state.flow;
    return `<div class="xw-console xw-console--signin">
      <div class="xw-signin">
        <div class="xw-signin-mark">${SYTRONIC_LOGO}</div>
        <h1>${escapeHtml(t('cloud.signInTitle'))}</h1>
        <p class="xw-lead">${escapeHtml(t('cloud.signInBody'))}</p>
        ${flow ? flowBox(flow) : `<div class="xw-signin-actions">
          <button type="button" class="xw-btn xw-btn--green xw-btn--wide" data-action="ms-login" ${state.busy ? 'disabled' : ''}>${MICROSOFT_LOGO}<span>${escapeHtml(t('cloud.signIn'))}</span></button>
          <button type="button" class="xw-btn xw-btn--secondary xw-btn--wide" data-action="hub-login" ${state.busy ? 'disabled' : ''}>${SYTRONIC_LOGO}<span>${escapeHtml(t('cloud.hubSignIn'))}</span></button>
        </div>`}
        <p class="xw-footnote">${escapeHtml(t('cloud.accountHint'))}</p>
      </div>
    </div>`;
  }

  function renderSignedIn() {
    const overview = state.overview;
    if (!overview) return renderLoading();
    const user = overview.user || {};
    const hub = overview.hub || { linked: false, hub: null, sharing: { playtime: false, status: false } };
    const playtime = overview.playtime || { totalSeconds: 0, games: [] };
    const backups = Array.isArray(overview.backups) ? overview.backups : [];
    const locked = Boolean(state.busy) || Boolean(state.flow);
    const disabled = locked ? 'disabled' : '';
    const signedInLabel = overview.signInMethod === 'hub' ? t('cloud.loginMethodHub') : t('cloud.loginMethodMicrosoft');
    const hubProfile = hub?.linked && hub.hub ? hub.hub : null;
    const displayName =
      String(hubProfile?.nickname || '').trim() ||
      String(hubProfile?.username || '').trim() ||
      String(user.displayName || '').trim() ||
      t('cloud.accountTitle');
    const avatarUrl = hub.hub?.avatarUrl || '';
    const initial = String(displayName || 'S').trim().slice(0, 1).toUpperCase() || 'S';
    const avatar = avatarUrl
      ? `<span class="xw-avatar"><img src="${escapeHtml(avatarUrl)}" alt="" onerror="this.remove()"><span>${escapeHtml(initial)}</span></span>`
      : `<span class="xw-avatar"><span>${escapeHtml(initial)}</span></span>`;
    const games = (playtime.games || []).map((game) => {
      const metadata = [
        t('web.sessionsCount', { count: Number(game.sessions) || 0 }),
        game.deviceName || t('web.unknownDevice'),
        game.lastPlayedAt ? `${t('web.lastPlayed')} ${formatDate(game.lastPlayedAt)}` : '',
      ].filter(Boolean).join(' · ');
      return `<li class="xw-game">
        <div class="xw-game-name"><strong>${escapeHtml(gameRecordLabel(game))}</strong><span>${escapeHtml(metadata)}</span></div>
        <span class="xw-game-duration">${escapeHtml(duration(game.totalSeconds))}</span>
      </li>`;
    }).join('');
    const backupsHtml = backups.length
      ? `<ul class="xw-backup-list">${backups.map((backup) => `<li class="xw-backup">
          <div><strong>${escapeHtml(backup.name || 'Backup')}</strong><span>${escapeHtml(formatDate(backup.createdAt))} · ${escapeHtml(formatBytes(backup.sizeBytes))}</span></div>
          <div class="xw-backup-actions">
            <button type="button" class="xw-btn xw-btn--secondary xw-btn--small" data-action="backup-download" data-id="${escapeHtml(backup.id)}" ${disabled}>${escapeHtml(t('web.backupDownload'))}</button>
            <button type="button" class="xw-btn xw-btn--danger xw-btn--small" data-action="backup-delete" data-id="${escapeHtml(backup.id)}" ${disabled}>${escapeHtml(t('cloud.backupDelete'))}</button>
          </div>
        </li>`).join('')}</ul>`
      : `<p class="xw-empty">${escapeHtml(t('cloud.backupEmpty'))}</p>`;
    const sharingHtml = hub.linked
      ? `<div class="xw-sharing">
          <div class="xw-share-row">
            <div><strong>${escapeHtml(t('cloud.hubSharePlaytime'))}</strong><span>${escapeHtml(t('cloud.hubSharePlaytimeHint'))}</span></div>
            ${statusLabel({ label: t('cloud.hubSharePlaytime'), action: 'share-playtime', value: hub.sharing?.playtime, disabled })}
          </div>
          <div class="xw-share-row">
            <div><strong>${escapeHtml(t('cloud.hubShareStatus'))}</strong><span>${escapeHtml(t('cloud.hubShareStatusHint'))}</span></div>
            ${statusLabel({ label: t('cloud.hubShareStatus'), action: 'share-status', value: hub.sharing?.status, disabled })}
          </div>
        </div>
        <p class="xw-note">${escapeHtml(t('cloud.hubStorageNote'))}</p>`
      : `<p class="xw-empty">${escapeHtml(t('cloud.bindingNotConnected'))} · ${escapeHtml(t('cloud.hubBody'))}</p>`;
    const microsoftStatus = overview.microsoftLinked
      ? (maskEmail(user.email) || t('cloud.bindingConnected'))
      : t('cloud.bindingNotConnected');
    const hubStatus = hub.linked && hub.hub
      ? `@${escapeHtml(hub.hub.username || '')} · UID ${escapeHtml(hub.hub.uid)}`
      : escapeHtml(t('cloud.bindingNotConnected'));

    const tabs = [
      ['overview', 'web.navOverview'],
      ['sharing', 'web.navSharing'],
      ['playtime', 'web.navPlaytime'],
      ['backups', 'web.navBackups'],
    ];
    const tabsHtml = tabs.map(([key, label]) => `<button type="button" role="tab" aria-selected="${state.tab === key}" class="${state.tab === key ? 'is-active' : ''}" data-action="tab" data-tab="${key}">${escapeHtml(t(label))}</button>`).join('');
    const overviewPanel = `<section class="xw-section" id="account">
      <div class="xw-section-head"><h2>${escapeHtml(t('cloud.bindingTitle'))}</h2><p>${escapeHtml(t('cloud.bindingHint'))}</p></div>
      <div class="xw-binding-list">
        <div class="xw-binding-row">
          <div class="xw-provider"><span class="xw-provider-mark">${MICROSOFT_LOGO}</span><div><strong>Microsoft</strong><span>${escapeHtml(microsoftStatus)}</span></div></div>
          ${overview.microsoftLinked
            ? button(t('cloud.unbind'), 'ms-unbind', 'xw-btn xw-btn--danger', disabled)
            : button(t('cloud.bind'), 'ms-bind', 'xw-btn xw-btn--green', disabled)}
        </div>
        <div class="xw-binding-row">
          <div class="xw-provider"><span class="xw-provider-mark">${SYTRONIC_LOGO}</span><div><strong>${escapeHtml(t('cloud.hubTitle'))}</strong><span>${hubStatus}</span></div></div>
          ${hub.linked
            ? button(t('cloud.unbind'), 'hub-unbind', 'xw-btn xw-btn--danger', disabled)
            : button(t('cloud.bind'), 'hub-bind', 'xw-btn xw-btn--green', disabled)}
        </div>
      </div>
    </section>
    <section class="xw-section xw-danger-section" id="danger">
      <div class="xw-section-head"><h2>${escapeHtml(t('cloud.accountTitle'))}</h2><p>${escapeHtml(t('cloud.deleteAccountBody'))}</p></div>
      ${button(t('cloud.deleteAccount'), 'delete-account', 'xw-btn xw-btn--danger', disabled)}
    </section>`;
    const sharingPanel = `<section class="xw-section" id="sharing">
      <div class="xw-section-head"><h2>${escapeHtml(t('web.navSharing'))}</h2><p>${escapeHtml(t('cloud.hubBody'))}</p></div>
      ${sharingHtml}
    </section>`;
    const playtimePanel = `<section class="xw-section" id="playtime">
      <div class="xw-section-head"><h2>${escapeHtml(t('cloud.playtimeTitle'))}</h2><p>${escapeHtml(t('web.cloudPlaytimeNote'))}</p></div>
      <div class="xw-stat"><span>${escapeHtml(t('cloud.cloudTotal'))}</span><strong>${escapeHtml(duration(playtime.totalSeconds))}</strong></div>
      ${games ? `<ul class="xw-game-list">${games}</ul>` : `<p class="xw-empty">${escapeHtml(t('cloud.noPlaytime'))}</p>`}
      <p class="xw-note">${escapeHtml(t('web.localPlaytimeNote'))}</p>
    </section>`;
    const backupsPanel = `<section class="xw-section" id="backups">
      <div class="xw-section-head"><h2>${escapeHtml(t('cloud.backupTitle'))}</h2><p>${escapeHtml(t('web.backupWebNote'))}</p></div>
      ${backupsHtml}
    </section>`;
    const activePanel =
      state.tab === 'sharing' ? sharingPanel
        : state.tab === 'playtime' ? playtimePanel
          : state.tab === 'backups' ? backupsPanel
            : overviewPanel;
    return `<div class="xw-console" id="overview">
      <header class="xw-header">
        <div class="xw-profile">
          ${avatar}
          <div class="xw-profile-copy">
            <p class="xw-profile-caption">${escapeHtml(t('cloud.accountCaption'))}</p>
            <h1>${escapeHtml(displayName)}</h1>
            <p class="xw-profile-meta">${escapeHtml(maskEmail(user.email) || t('cloud.accountHint'))}<span aria-hidden="true"> • </span>${escapeHtml(signedInLabel)}</p>
          </div>
          <div class="xw-topbar-actions xw-profile-actions">
            ${button(state.busy === 'refresh' ? t('cloud.refreshing') : t('cloud.refresh'), 'refresh', 'xw-btn xw-btn--top', `data-refresh="1" ${locked ? 'disabled' : ''}`)}
            ${button(t('cloud.signOut'), 'signout', 'xw-btn xw-btn--top', `data-signout="1" ${locked ? 'disabled' : ''}`)}
          </div>
        </div>
        <nav class="xw-tabs" role="tablist" aria-label="${escapeHtml(t('cloud.title'))}">
          ${tabsHtml}
        </nav>
      </header>
      <div class="xw-console-body" role="tabpanel">
        ${state.flow ? `<div class="xw-flow-block">${flowBox(state.flow)}</div>` : ''}
        ${activePanel}
      </div>
    </div>`;
  }

  function render() {
    if (!state.session) {
      content.innerHTML = renderSignedOut();
      return;
    }
    content.innerHTML = state.overview ? renderSignedIn() : renderLoading();
  }

  async function loadOverview() {
    if (!state.session) {
      state.loading = false;
      render();
      return;
    }
    if (!state.overview) {
      state.loading = true;
      state.loadError = '';
      render();
    }
    try {
      const data = await api('/api/me');
      state.overview = data;
      state.loadError = '';
      if (state.session) {
        state.session.user = data.user || state.session.user;
        adoptSession(state.session);
      }
    } catch (error) {
      state.loadError = error?.message || t('web.actionFailed');
      reportError(error);
    } finally {
      state.loading = false;
      render();
    }
  }

  async function refresh() {
    if (state.busy || state.flow) return;
    state.busy = 'refresh';
    render();
    try {
      await loadOverview();
    } finally {
      state.busy = '';
      render();
    }
  }

  function clearFlowTimers() {
    window.clearTimeout(hubTimer);
  }

  function cancelFlow() {
    clearFlowTimers();
    if (state.flow?.popup && !state.flow.popup.closed) {
      try {
        state.flow.popup.close();
      } catch {
        /* ignore popup close errors */
      }
    }
    state.flow = null;
    render();
  }

  async function startMicrosoftFlow(mode) {
    if (state.flow || state.busy) return;
    if (mode === 'link' && !state.overview?.hub?.linked) {
      showNotice(t('cloud.microsoftLinkNeedsHub'), 'error');
      return;
    }
    state.busy = 'microsoft-oauth';
    render();
    try {
      const config = await api('/api/web/auth/microsoft/config', { auth: false });
      if (!config?.clientId || !config?.redirectUri) throw new ApiError(0, t('web.actionFailed'));
      const codeVerifier = randomBase64Url(48);
      const codeChallenge = await sha256Base64Url(codeVerifier);
      const oauthState = `runnerweb.${randomBase64Url(24)}`;
      const tenant = String(config.tenant || 'common');
      const authorizeUrl = `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize?${new URLSearchParams({
        client_id: config.clientId,
        response_type: 'code',
        redirect_uri: config.redirectUri,
        response_mode: 'query',
        scope: config.scope || 'openid profile email',
        state: oauthState,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        prompt: 'select_account',
      }).toString()}`;
      sessionStorage.setItem(MICROSOFT_OAUTH_KEY, JSON.stringify({
        state: oauthState,
        verifier: codeVerifier,
        mode,
        returnPath: location.pathname || '/account/',
      }));
      window.location.assign(authorizeUrl);
    } catch (error) {
      state.busy = '';
      reportError(error);
      render();
    }
  }

  function cleanOAuthCallbackUrl() {
    try {
      window.history.replaceState(null, '', location.pathname);
    } catch {
      /* ignore history restrictions */
    }
  }

  function allowedAccountReturnPath(value) {
    return /^\/(?:(?:zh-CN|zh-TW|ja|ko)\/)?account\/$/.test(String(value || ''));
  }

  async function handleMicrosoftCallback() {
    const params = new URLSearchParams(location.search);
    const code = params.get('code');
    const returnedState = params.get('state');
    const oauthError = params.get('error');
    if (!code && !returnedState && !oauthError) return false;
    let pending = null;
    try {
      pending = JSON.parse(sessionStorage.getItem(MICROSOFT_OAUTH_KEY) || 'null');
    } catch {
      pending = null;
    }
    if (!pending || !returnedState || pending.state !== returnedState) {
      cleanOAuthCallbackUrl();
      try {
        sessionStorage.removeItem(MICROSOFT_OAUTH_KEY);
      } catch {
        /* ignore storage access errors */
      }
      showNotice(t('web.microsoftOAuthFailed'), 'error');
      return false;
    }
    if (oauthError || !code) {
      cleanOAuthCallbackUrl();
      sessionStorage.removeItem(MICROSOFT_OAUTH_KEY);
      showNotice(oauthError === 'access_denied' ? t('minecraft.declined') : t('web.microsoftOAuthFailed'), 'error');
      return false;
    }
    try {
      const result = await api('/api/web/auth/microsoft/exchange', {
        method: 'POST',
        body: { code, codeVerifier: pending.verifier, mode: pending.mode },
        auth: pending.mode === 'link',
      });
      if (pending.mode === 'login') adoptSession(result);
      sessionStorage.removeItem(MICROSOFT_OAUTH_KEY);
      sessionStorage.setItem(FLASH_KEY, JSON.stringify({
        key: pending.mode === 'login' ? 'cloud.signInSuccess' : 'cloud.microsoftBindSuccess',
        tone: 'success',
      }));
      const returnPath = allowedAccountReturnPath(pending.returnPath) ? pending.returnPath : '/account/';
      window.location.replace(returnPath);
      return true;
    } catch (error) {
      try {
        sessionStorage.removeItem(MICROSOFT_OAUTH_KEY);
      } catch {
        /* ignore storage access errors */
      }
      cleanOAuthCallbackUrl();
      reportError(error);
      render();
      return true;
    }
  }

  function scheduleHubPoll() {
    window.clearTimeout(hubTimer);
    if (!state.flow || state.flow.type !== 'hub') return;
    hubTimer = window.setTimeout(() => void pollHubFlow(), 1500);
  }

  async function startHubFlow(mode) {
    if (state.flow || state.busy) return;
    if (mode === 'link' && !state.session) return;
    let popup = null;
    try {
      popup = window.open('', 'sytronicRunnerAccountAuth', 'popup=yes,width=680,height=780');
      if (popup) {
        try {
          popup.document.write('<!doctype html><html><head><meta charset="utf-8"><title>Sytronic Account</title><style>body{font:15px system-ui;background:#0b1410;color:#f2f7f3;padding:36px}i{display:block;width:38px;height:6px;border-radius:99px;background:#9bf00b;margin-bottom:18px}</style></head><body><i></i><h2>Sytronic Account</h2><p>Opening secure authorization…</p></body></html>');
          popup.document.close();
        } catch {
          /* the popup will navigate as soon as the authorize URL is ready */
        }
      }
    } catch {
      popup = null;
    }
    const flow = { type: 'hub', mode, popup, pollToken: '', authorizeUrl: '' };
    state.flow = flow;
    render();
    try {
      const started = await api('/api/hub/auth/start', {
        method: 'POST', body: { mode }, auth: mode === 'link',
      });
      if (state.flow !== flow) return;
      flow.pollToken = started.pollToken;
      flow.authorizeUrl = started.authorizeUrl;
      if (popup && !popup.closed) popup.location.href = started.authorizeUrl;
      else showNotice(t('web.popupBlocked'), 'error');
      render();
      scheduleHubPoll();
    } catch (error) {
      if (state.flow !== flow) return;
      try {
        popup?.close();
      } catch {
        /* ignore */
      }
      state.flow = null;
      reportError(error);
      render();
    }
  }

  async function pollHubFlow() {
    const flow = state.flow;
    if (!flow || flow.type !== 'hub') return;
    try {
      const result = await api('/api/hub/auth/poll', {
        method: 'POST', body: { pollToken: flow.pollToken }, auth: false,
      });
      if (state.flow !== flow) return;
      if (result.status === 'pending') {
        scheduleHubPoll();
        return;
      }
      window.clearTimeout(hubTimer);
      if (result.status === 'success') {
        state.flow = null;
        try {
          flow.popup?.close();
        } catch {
          /* ignore */
        }
        if (flow.mode === 'login' && result.token) {
          adoptSession(result);
          showNotice(t('cloud.hubLoginSuccess'), 'success');
        } else {
          showNotice(t(flow.mode === 'login' ? 'cloud.hubLoginSuccess' : 'cloud.hubLinkSuccess'), 'success');
        }
        await loadOverview();
        return;
      }
      state.flow = null;
      showNotice(result.status === 'error' ? (result.error || t('web.actionFailed')) : t('cloud.hubFlowExpired'), 'error');
      render();
    } catch (error) {
      if (state.flow !== flow) return;
      state.flow = null;
      reportError(error);
      render();
    }
  }

  async function signOut() {
    if (state.busy || state.flow) return;
    if (!window.confirm(t('web.signOutConfirm'))) return;
    state.busy = 'signout';
    render();
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      /* Local sign-out still removes the browser session. */
    }
    clearSession();
    state.flow = null;
    state.busy = '';
    showNotice(t('web.signOutSuccess'), 'success');
    render();
  }

  async function unlinkMicrosoft() {
    if (state.busy || state.flow || !state.overview) return;
    if (!state.overview.hub?.linked) {
      showNotice(t('web.microsoftUnlinkNeedsHub'), 'error');
      return;
    }
    if (!window.confirm(t('cloud.microsoftUnbindConfirm'))) return;
    state.busy = 'microsoft';
    render();
    try {
      await api('/api/account/microsoft', { method: 'DELETE' });
      showNotice(t('cloud.microsoftUnbindSuccess'), 'success');
      await loadOverview();
    } catch (error) {
      reportError(error);
    } finally {
      state.busy = '';
      render();
    }
  }

  async function unlinkHub() {
    if (state.busy || state.flow || !state.overview) return;
    if (!window.confirm(t('cloud.hubUnlinkConfirm'))) return;
    state.busy = 'hub';
    render();
    try {
      await api('/api/hub/link', { method: 'DELETE' });
      showNotice(t('cloud.hubUnlinked'), 'success');
      await loadOverview();
    } catch (error) {
      showNotice(`${t('cloud.hubUnlinkFailed')}: ${error.message || t('web.actionFailed')}`, 'error');
    } finally {
      state.busy = '';
      render();
    }
  }

  async function toggleSharing(kind) {
    if (state.busy || state.flow || !state.overview?.hub?.linked) return;
    const current = state.overview.hub.sharing || { playtime: false, status: false };
    const nextPlaytime = kind === 'playtime' ? !current.playtime : Boolean(current.playtime);
    const nextStatus = kind === 'status' ? !current.status : Boolean(current.status);
    state.busy = 'sharing';
    render();
    try {
      const result = await api('/api/hub/sharing', {
        method: 'POST', body: { sharePlaytime: nextPlaytime, shareStatus: nextStatus },
      });
      if (state.overview && result.hub) state.overview.hub = result.hub;
    } catch (error) {
      showNotice(`${t('cloud.hubUpdateFailed')}: ${error.message || t('web.actionFailed')}`, 'error');
    } finally {
      state.busy = '';
      render();
    }
  }

  async function downloadBackup(id) {
    if (state.busy || state.flow) return;
    const backup = state.overview?.backups?.find((item) => item.id === id);
    if (!backup) return;
    state.busy = 'backup';
    render();
    try {
      const data = await api(`/api/backups/${encodeURIComponent(id)}`);
      const blob = new Blob([JSON.stringify(data.backup?.payload ?? data.payload ?? {}, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${String(backup.name || 'sytronic-runner-backup').replace(/[\\/:*?"<>|]+/g, '-')}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      showNotice(t('web.backupDownloaded'), 'success');
    } catch (error) {
      showNotice(`${t('web.backupDownloadFailed')}: ${error.message || t('web.actionFailed')}`, 'error');
    } finally {
      state.busy = '';
      render();
    }
  }

  async function deleteBackup(id) {
    if (state.busy || state.flow) return;
    if (!window.confirm(`${t('cloud.backupDeleteTitle')}\n\n${t('cloud.backupDeleteBody')}`)) return;
    state.busy = 'backup';
    render();
    try {
      await api(`/api/backups/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (state.overview) state.overview.backups = (state.overview.backups || []).filter((item) => item.id !== id);
      showNotice(t('cloud.backupDeleted'), 'success');
    } catch (error) {
      showNotice(`${t('cloud.backupDeleteFailed')}: ${error.message || t('web.actionFailed')}`, 'error');
    } finally {
      state.busy = '';
      render();
    }
  }

  async function deleteAccount() {
    if (state.busy || state.flow) return;
    if (!window.confirm(`${t('cloud.deleteAccountTitle')}\n\n${t('cloud.deleteAccountBody')}`)) return;
    state.busy = 'delete';
    render();
    try {
      await api('/api/account', { method: 'DELETE' });
      clearSession();
      state.flow = null;
      state.busy = '';
      showNotice(t('cloud.deleteAccountDone'), 'success');
      render();
    } catch (error) {
      state.busy = '';
      showNotice(`${t('cloud.deleteAccountFailed')}: ${error.message || t('web.actionFailed')}`, 'error');
      render();
    }
  }

  content.addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target || target.disabled) return;
    const action = target.dataset.action;
    if (action === 'tab') {
      const next = target.dataset.tab || '';
      if (['overview', 'sharing', 'playtime', 'backups'].includes(next) && next !== state.tab) {
        state.tab = next;
        render();
      }
    }
    else if (action === 'ms-login') void startMicrosoftFlow('login');
    else if (action === 'hub-login') void startHubFlow('login');
    else if (action === 'ms-bind') void startMicrosoftFlow('link');
    else if (action === 'hub-bind') void startHubFlow('link');
    else if (action === 'ms-unbind') void unlinkMicrosoft();
    else if (action === 'hub-unbind') void unlinkHub();
    else if (action === 'share-playtime') void toggleSharing('playtime');
    else if (action === 'share-status') void toggleSharing('status');
    else if (action === 'refresh') void refresh();
    else if (action === 'signout') void signOut();
    else if (action === 'cancel-flow') cancelFlow();
    else if (action === 'backup-download') void downloadBackup(target.dataset.id || '');
    else if (action === 'backup-delete') void deleteBackup(target.dataset.id || '');
    else if (action === 'delete-account') void deleteAccount();
  });

  async function boot() {
    if (await handleMicrosoftCallback()) return;
    try {
      const rawFlash = sessionStorage.getItem(FLASH_KEY);
      if (rawFlash) {
        sessionStorage.removeItem(FLASH_KEY);
        const flash = JSON.parse(rawFlash);
        if (flash?.key) showNotice(t(flash.key), flash.tone === 'success' ? 'success' : 'error');
      }
    } catch {
      /* ignore malformed or unavailable flash state */
    }
    render();
    if (state.session) void loadOverview();
  }

  void boot();
})();
