import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from './util.js';
import { MICROSOFT_CLIENT_ID } from './minecraft-auth.js';
import { accountDisplayName } from '../../shared/account-name.js';
import { maskEmail } from '../../shared/privacy.js';

const SESSION_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const CLOUD_SCOPE = 'openid profile email User.Read';
const MICROSOFT_GRAPH_PHOTO = 'https://graph.microsoft.com/v1.0/me/photo/$value';
const DEFAULT_API_BASE = 'https://sytronic-cloud.sytronichub.com';

function emptyHubSummary() {
  return { linked: false, hub: null, sharing: { playtime: false, status: false }, linkedAt: null };
}

function tenantBase() {
  const tenant = String(process.env.SYTRONIC_MICROSOFT_TENANT || 'common').trim() || 'common';
  return `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0`;
}

async function readJsonResponse(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

async function postForm(fetchImpl, url, values) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': 'Sytronic-Runner',
      },
      body: new URLSearchParams(values).toString(),
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    throw new Error('Could not reach Microsoft sign-in. Check your internet connection.');
  }
  return { ok: response.ok, status: response.status, data: await readJsonResponse(response) };
}

async function fetchMicrosoftAvatar(fetchImpl, accessToken) {
  if (!accessToken) return null;
  try {
    const response = await fetchImpl(MICROSOFT_GRAPH_PHOTO, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'image/*' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;
    const type = String(response.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!type.startsWith('image/')) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 512 * 1024) return null;
    return `data:${type};base64,${bytes.toString('base64')}`;
  } catch {
    return null;
  }
}

/**
 * Optional Sytronic Cloud identity. Signing in here is separate from the
 * Minecraft account: local play and local profiles work without it.
 */
export class CloudAccountManager {
  constructor({
    dataDir,
    safeStorage = null,
    fetchImpl = globalThis.fetch,
    apiBase = process.env.SYTRONIC_CLOUD_API_URL || DEFAULT_API_BASE,
  }) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'cloud-account.json');
    this.safeStorage = safeStorage;
    this.fetchImpl = fetchImpl;
    this.apiBase = String(apiBase || DEFAULT_API_BASE).replace(/\/+$/, '');
    this.state = null;
    this.pending = null;
    this.onChange = null;
  }

  load() {
    if (!this.safeStorage?.isEncryptionAvailable?.() || !fs.existsSync(this.file)) return this;
    try {
      const stored = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!stored?.data || !stored?.encrypted) return this;
      const decrypted = JSON.parse(this.safeStorage.decryptString(Buffer.from(stored.data, 'base64')));
      if (!decrypted?.token || !decrypted?.user?.id) return this;
      if (Date.parse(decrypted.expiresAt) <= Date.now()) {
        fs.rmSync(this.file, { force: true });
        return this;
      }
      this.state = decrypted;
    } catch {
      this.state = null;
    }
    return this;
  }

  save() {
    if (!this.state) return;
    if (!this.safeStorage?.isEncryptionAvailable?.()) return;
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const encrypted = this.safeStorage.encryptString(JSON.stringify(this.state)).toString('base64');
      writeJsonAtomic(this.file, { encrypted: true, data: encrypted });
    } catch {
      /* The in-memory session still works for this run. */
    }
  }

  changed() {
    this.onChange?.();
  }

  clearState() {
    this.state = null;
    try {
      fs.rmSync(this.file, { force: true });
    } catch {
      /* ignore an already-removed session file */
    }
    this.changed();
  }

  getPublicState() {
    const hub = this.state?.hub || emptyHubSummary();
    const user = this.state?.user || null;
    return {
      signedIn: Boolean(this.state),
      user: user ? {
        ...user,
        displayName: accountDisplayName(user, hub) || user.displayName || '',
        email: maskEmail(user.email || ''),
      } : null,
      expiresAt: this.state?.expiresAt || null,
      hub,
      signInMethod: this.state?.signInMethod || null,
      microsoftLinked: this.state?.microsoftLinked ?? null,
      avatarDataUrl: this.state?.avatarDataUrl || null,
    };
  }

  getVerificationUri() {
    return this.pending?.verificationUri || 'https://login.microsoft.com/device';
  }

  async startLogin() {
    return this.beginDeviceLogin('login');
  }

  async startMicrosoftLink() {
    if (!this.state?.token) throw new Error('Sign in to Sytronic Cloud first.');
    if (this.state?.microsoftLinked) throw new Error('Microsoft account is already linked.');
    return this.beginDeviceLogin('link');
  }

  async beginDeviceLogin(mode) {
    if (this.pending) throw new Error('A Microsoft account action is already in progress.');
    const result = await postForm(this.fetchImpl, `${tenantBase()}/devicecode`, {
      client_id: MICROSOFT_CLIENT_ID,
      scope: CLOUD_SCOPE,
    });
    if (!result.ok || !result.data?.device_code || !result.data?.user_code) {
      throw new Error(result.data?.error_description || 'Sytronic Cloud sign-in could not be started.');
    }
    this.pending = {
      deviceCode: String(result.data.device_code),
      userCode: String(result.data.user_code),
      verificationUri: String(result.data.verification_uri || 'https://login.microsoft.com/device'),
      interval: Math.max(1, Number(result.data.interval) || 5),
      expiresIn: Math.max(60, Number(result.data.expires_in) || 900),
      mode,
    };
    return {
      userCode: this.pending.userCode,
      verificationUri: this.pending.verificationUri,
      interval: this.pending.interval,
      expiresIn: this.pending.expiresIn,
    };
  }

  async pollLogin() {
    return this.completePendingLogin('login');
  }

  async pollMicrosoftLink() {
    return this.completePendingLogin('link');
  }

  async completePendingLogin(mode) {
    const pending = this.pending;
    if (!pending || (pending.mode || 'login') !== mode) {
      throw new Error('Start the Microsoft account action first.');
    }
    const result = await postForm(this.fetchImpl, `${tenantBase()}/token`, {
      grant_type: SESSION_GRANT,
      client_id: MICROSOFT_CLIENT_ID,
      device_code: pending.deviceCode,
    });
    const error = String(result.data?.error || '');
    if (error === 'authorization_pending') return { status: 'pending' };
    if (error === 'slow_down') return { status: 'slow_down' };
    if (error === 'expired_token') {
      this.pending = null;
      return { status: 'expired' };
    }
    if (error === 'authorization_declined' || error === 'access_denied') {
      this.pending = null;
      return { status: 'declined' };
    }
    if (!result.ok || !result.data?.id_token) {
      throw new Error(result.data?.error_description || error || `Microsoft sign-in failed (${result.status}).`);
    }
    this.pending = null;
    const avatarPromise = fetchMicrosoftAvatar(this.fetchImpl, result.data.access_token);
    if (mode === 'link') {
      const linked = await this.request('/api/account/microsoft', {
        method: 'POST',
        body: { idToken: result.data.id_token },
      });
      const avatarDataUrl = await avatarPromise;
      if (!linked?.user?.id) throw new Error('Sytronic Cloud did not return the linked account.');
      if (this.state) {
        this.state.user = linked.user;
        this.state.hub = linked.hub || this.state.hub;
        this.state.signInMethod = linked.signInMethod || this.state.signInMethod;
        this.state.microsoftLinked = linked.microsoftLinked ?? true;
        if (avatarDataUrl) this.state.avatarDataUrl = avatarDataUrl;
        this.save();
        this.changed();
      }
      return { status: 'success', account: linked.user };
    }
    const session = await this.request('/api/auth/microsoft', {
      method: 'POST',
      body: { idToken: result.data.id_token },
      auth: false,
    });
    if (!session?.token || !session?.user?.id) throw new Error('Sytronic Cloud did not return a session.');
    const avatarDataUrl = await avatarPromise;
    this.state = {
      token: session.token,
      expiresAt: session.expiresAt,
      user: session.user,
      hub: session.hub || emptyHubSummary(),
      signInMethod: session.signInMethod || 'microsoft',
      microsoftLinked: session.microsoftLinked ?? true,
      avatarDataUrl,
    };
    this.save();
    this.changed();
    return { status: 'success', account: session.user };
  }

  cancelLogin() {
    this.pending = null;
  }

  async request(pathname, { method = 'GET', body = undefined, auth = true } = {}) {
    if (auth && !this.state?.token) throw new Error('Sign in to Sytronic Cloud first.');
    const headers = { Accept: 'application/json', 'User-Agent': 'Sytronic-Runner' };
    if (auth) headers.Authorization = `Bearer ${this.state.token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await this.fetchImpl(`${this.apiBase}${pathname}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      throw new Error('Could not reach Sytronic Cloud. Check your internet connection.');
    }
    const data = await readJsonResponse(response);
    if (response.status === 401 && auth) {
      this.clearState();
      throw new Error(data?.error || 'Your Sytronic Cloud session has expired. Sign in again.');
    }
    if (!response.ok) throw new Error(data?.error || `Sytronic Cloud request failed (${response.status}).`);
    return data;
  }

  async logout() {
    if (this.state) {
      try {
        await this.request('/api/auth/logout', { method: 'POST' });
      } catch {
        /* Local sign-out still removes the session from this device. */
      }
    }
    this.clearState();
  }

  async getOverview() {
    const result = await this.request('/api/me');
    if (this.state && result) {
      if (result.hub) this.state.hub = result.hub;
      if (result.signInMethod) this.state.signInMethod = result.signInMethod;
      if (typeof result.microsoftLinked === 'boolean') this.state.microsoftLinked = result.microsoftLinked;
      this.save();
      this.changed();
    }
    return result;
  }

  async startHubAuth(mode) {
    if (mode !== 'login' && mode !== 'link') throw new Error('Choose Sytronic Hub sign-in or account linking.');
    const result = await this.request('/api/hub/auth/start', {
      method: 'POST',
      body: { mode },
      auth: mode === 'link',
    });
    if (!result?.authorizeUrl || !result?.pollToken) {
      throw new Error('Sytronic Cloud did not return a Sytronic Hub sign-in link.');
    }
    return result;
  }

  async pollHubAuth(pollToken) {
    const result = await this.request('/api/hub/auth/poll', {
      method: 'POST',
      body: { pollToken },
      auth: false,
    });
    if (result?.status === 'success' && result.token) {
      if (!result.user?.id) throw new Error('Sytronic Cloud did not return a session.');
      this.state = {
        token: result.token,
        expiresAt: result.expiresAt,
        user: result.user,
        hub: result.hub || emptyHubSummary(),
        signInMethod: result.signInMethod || 'hub',
        microsoftLinked: result.microsoftLinked ?? false,
      };
      this.save();
      this.changed();
    } else if (result?.status === 'success' && result.hub && this.state) {
      this.state.hub = result.hub;
      this.save();
      this.changed();
    }
    return result;
  }

  async setHubSharing(sharePlaytime, shareStatus) {
    const result = await this.request('/api/hub/sharing', {
      method: 'POST',
      body: { sharePlaytime: Boolean(sharePlaytime), shareStatus: Boolean(shareStatus) },
    });
    if (this.state && result?.hub) {
      this.state.hub = result.hub;
      this.save();
      this.changed();
    }
    return result;
  }

  async unlinkHub() {
    const result = await this.request('/api/hub/link', { method: 'DELETE' });
    if (this.state) {
      this.state.hub = result?.hub || emptyHubSummary();
      this.save();
      this.changed();
    }
    return result;
  }

  async unlinkMicrosoft() {
    const result = await this.request('/api/account/microsoft', { method: 'DELETE' });
    if (this.state) {
      if (result?.user) this.state.user = result.user;
      if (result?.hub) this.state.hub = result.hub;
      if (result?.signInMethod) this.state.signInMethod = result.signInMethod;
      if (typeof result?.microsoftLinked === 'boolean') this.state.microsoftLinked = result.microsoftLinked;
      if (result?.microsoftLinked === false) this.state.avatarDataUrl = null;
      this.save();
      this.changed();
    }
    return result;
  }

  async syncPresence(playing = null) {
    return this.request('/api/hub/presence', { method: 'POST', body: { playing } });
  }

  async syncPlaySessions(sessions) {
    return this.request('/api/play-sessions', { method: 'POST', body: { sessions } });
  }

  async createBackup(name, payload) {
    const result = await this.request('/api/backups', { method: 'POST', body: { name, payload } });
    return result.backup;
  }

  async getBackup(id) {
    const result = await this.request(`/api/backups/${encodeURIComponent(id)}`);
    return result.backup;
  }

  async deleteBackup(id) {
    await this.request(`/api/backups/${encodeURIComponent(id)}`, { method: 'DELETE' });
    return true;
  }

  async deleteAccount() {
    await this.request('/api/account', { method: 'DELETE' });
    this.clearState();
    return true;
  }
}
