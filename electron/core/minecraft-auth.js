import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Microsoft shows the app registration name on its sign-in and consent pages.
// This is Sytronic Runner's own public app registration (registered under the
// project's Entra tenant). Forks can override the client id/tenant with the
// environment variables without changing the source.
const SYTRONIC_MICROSOFT_CLIENT_ID = 'a943663f-425f-4df0-9e96-27a02e5267d1';
const LEGACY_MICROSOFT_CLIENT_ID = '00000000402b5328';
const configuredMicrosoftClientId = String(process.env.SYTRONIC_MICROSOFT_CLIENT_ID || '').trim();
const configuredMicrosoftTenant = String(process.env.SYTRONIC_MICROSOFT_TENANT || 'common').trim() || 'common';
export const MICROSOFT_CLIENT_ID = configuredMicrosoftClientId || SYTRONIC_MICROSOFT_CLIENT_ID;
export const MICROSOFT_SCOPE = 'XboxLive.signin offline_access';
const MICROSOFT_IDENTITY_BASE = `https://login.microsoftonline.com/${encodeURIComponent(configuredMicrosoftTenant)}/oauth2/v2.0`;
const DEVICE_CODE_URL = `${MICROSOFT_IDENTITY_BASE}/devicecode`;
const TOKEN_URL = `${MICROSOFT_IDENTITY_BASE}/token`;
const LEGACY_TOKEN_URL = 'https://login.live.com/oauth20_token.srf';
const XBOX_LIVE_URL = 'https://user.auth.xboxlive.com/user/authenticate';
const XSTS_URL = 'https://xsts.auth.xboxlive.com/xsts/authorize';
const MINECRAFT_LOGIN_URL = 'https://api.minecraftservices.com/authentication/login_with_xbox';
const ENTITLEMENTS_URL = 'https://api.minecraftservices.com/entitlements/mcstore';
const PROFILE_URL = 'https://api.minecraftservices.com/minecraft/profile';
const DEVICE_CODE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

const XSTS_ERRORS = {
  2148916227: 'This Xbox account is banned from Xbox Live.',
  2148916233: 'This Microsoft account has no Xbox profile. Sign in to Xbox once, then try again.',
  2148916235: 'Xbox Live is not available in this account’s country or region.',
  2148916238: 'This is a child account and needs to be added to a Microsoft family group.',
};

/** Java's UUID.nameUUIDFromBytes("OfflinePlayer:" + name). */
export function offlineUuid(username) {
  const bytes = crypto.createHash('md5').update(`OfflinePlayer:${username}`, 'utf8').digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x30;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function normalizeUuid(value) {
  const hex = String(value || '').replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(hex)) return String(value || '');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function validateOfflineSkin(filePath) {
  const resolved = path.resolve(String(filePath || ''));
  let bytes;
  try {
    bytes = fs.readFileSync(resolved);
  } catch {
    throw new Error('The selected skin file could not be read.');
  }
  if (bytes.length > 2 * 1024 * 1024) throw new Error('Choose a PNG skin file smaller than 2 MB.');
  if (!bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    throw new Error('Choose a PNG skin file.');
  }
  const width = bytes.length >= 24 ? bytes.readUInt32BE(16) : 0;
  const height = bytes.length >= 24 ? bytes.readUInt32BE(20) : 0;
  if (width !== 64 || (height !== 64 && height !== 32)) {
    throw new Error('Minecraft skins must be a 64×64 or 64×32 PNG.');
  }
  return { bytes, resolved };
}

async function safeJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function postForm(fetchImpl, url, values, label) {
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
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error(`Could not reach ${label}. Check your internet connection.`);
  }
  const data = await safeJson(response);
  return { ok: response.ok, status: response.status, data };
}

async function postJson(fetchImpl, url, body, label) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'Sytronic-Runner' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error(`Could not reach ${label}. Check your internet connection.`);
  }
  const data = await safeJson(response);
  return { ok: response.ok, status: response.status, data };
}

async function getJson(fetchImpl, url, token, label) {
  let response;
  try {
    response = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'Sytronic-Runner' },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error(`Could not reach ${label}. Check your internet connection.`);
  }
  const data = await safeJson(response);
  return { ok: response.ok, status: response.status, data };
}

export async function requestDeviceCode({ fetchImpl = globalThis.fetch } = {}) {
  const result = await postForm(
    fetchImpl,
    DEVICE_CODE_URL,
    { client_id: MICROSOFT_CLIENT_ID, scope: MICROSOFT_SCOPE },
    'Microsoft sign-in',
  );
  if (!result.ok || !result.data?.device_code || !result.data?.user_code) {
    throw new Error(result.data?.error_description || 'Microsoft sign-in could not be started.');
  }
  return {
    deviceCode: String(result.data.device_code),
    userCode: String(result.data.user_code),
    verificationUri: String(result.data.verification_uri || 'https://www.microsoft.com/link'),
    interval: Math.max(1, Number(result.data.interval) || 5),
    expiresIn: Math.max(60, Number(result.data.expires_in) || 900),
  };
}

/** Poll the Microsoft device-code token endpoint once. */
export async function exchangeDeviceCode(deviceCode, { fetchImpl = globalThis.fetch } = {}) {
  const result = await postForm(
    fetchImpl,
    TOKEN_URL,
    { grant_type: DEVICE_CODE_GRANT, client_id: MICROSOFT_CLIENT_ID, device_code: deviceCode },
    'Microsoft sign-in',
  );
  const error = String(result.data?.error || '');
  if (error === 'authorization_pending') return { status: 'pending' };
  if (error === 'slow_down') return { status: 'slow_down' };
  if (error === 'expired_token') return { status: 'expired' };
  if (error === 'authorization_declined' || error === 'access_denied') return { status: 'declined' };
  if (!result.ok || !result.data?.access_token) {
    throw new Error(result.data?.error_description || error || `Microsoft sign-in failed (${result.status}).`);
  }
  return { status: 'success', token: result.data };
}

async function refreshMicrosoftToken(refreshToken, fetchImpl) {
  const result = await postForm(
    fetchImpl,
    TOKEN_URL,
    { grant_type: 'refresh_token', client_id: MICROSOFT_CLIENT_ID, refresh_token: refreshToken },
    'Microsoft sign-in',
  );
  if (!result.ok || !result.data?.access_token) {
    // Refresh tokens issued before 0.6.15 belong to the old public client.
    // They cannot be redeemed by the Sytronic Runner client, so give already
    // signed-in users a chance to rotate them using the original endpoint.
    if (MICROSOFT_CLIENT_ID !== LEGACY_MICROSOFT_CLIENT_ID) {
      try {
        const legacy = await postForm(
          fetchImpl,
          LEGACY_TOKEN_URL,
          { grant_type: 'refresh_token', client_id: LEGACY_MICROSOFT_CLIENT_ID, refresh_token: refreshToken },
          'Microsoft sign-in',
        );
        if (legacy.ok && legacy.data?.access_token) return legacy.data;
      } catch {
        /* report the original sign-in error below */
      }
    }
    throw new Error('Your Microsoft sign-in has expired. Sign in again.');
  }
  return result.data;
}

/** Complete the Xbox Live → XSTS → Minecraft login chain with a Microsoft access token. */
export async function completeMicrosoftAuth({
  microsoftAccessToken,
  refreshToken = '',
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!microsoftAccessToken) throw new Error('Microsoft sign-in did not return an access token.');
  const xblResponse = await postJson(
    fetchImpl,
    XBOX_LIVE_URL,
    {
      Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `d=${microsoftAccessToken}` },
      RelyingParty: 'http://auth.xboxlive.com',
      TokenType: 'JWT',
    },
    'Xbox Live',
  );
  const xbl = xblResponse.data;
  if (!xblResponse.ok || !xbl?.Token) {
    throw new Error(xbl?.XErr ? `Xbox Live sign-in failed (${xbl.XErr}).` : 'Xbox Live sign-in failed.');
  }
  const uhs = xbl.DisplayClaims?.xui?.[0]?.uhs;
  if (!uhs) throw new Error('Xbox Live sign-in did not return the expected account data.');

  const xstsResponse = await postJson(
    fetchImpl,
    XSTS_URL,
    {
      Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.Token] },
      RelyingParty: 'rp://api.minecraftservices.com/',
      TokenType: 'JWT',
    },
    'Xbox Live',
  );
  const xsts = xstsResponse.data;
  if (!xstsResponse.ok || !xsts?.Token) {
    const xerr = Number(xsts?.XErr);
    throw new Error(XSTS_ERRORS[xerr] || `Xbox Live authorization failed${xerr ? ` (XErr ${xerr})` : ''}.`);
  }
  const xuid = String(xsts.DisplayClaims?.xui?.[0]?.xid || '');

  const minecraftResponse = await postJson(
    fetchImpl,
    MINECRAFT_LOGIN_URL,
    { identityToken: `XBL3.0 x=${uhs};${xsts.Token}` },
    'Minecraft services',
  );
  const minecraft = minecraftResponse.data;
  if (!minecraftResponse.ok || !minecraft?.access_token) {
    throw new Error(
      minecraftResponse.status === 403
        ? 'Microsoft sign-in was accepted, but Minecraft services rejected the sign-in request.'
        : 'Minecraft sign-in failed. Try signing in again.',
    );
  }

  const entitlements = await getJson(fetchImpl, ENTITLEMENTS_URL, minecraft.access_token, 'Minecraft services');
  const items = Array.isArray(entitlements.data?.items) ? entitlements.data.items : [];
  const ownsJava = items.some((item) =>
    ['product_minecraft', 'game_minecraft', 'product_game_pass_pc'].includes(String(item?.name || '')),
  );
  if (!entitlements.ok) {
    throw new Error('Minecraft services could not verify your Java Edition ownership.');
  }
  if (!ownsJava) {
    throw new Error('This Microsoft account does not own Minecraft: Java Edition.');
  }

  const profile = await getJson(fetchImpl, PROFILE_URL, minecraft.access_token, 'Minecraft services');
  if (!profile.ok || !profile.data?.id || !profile.data?.name) {
    throw new Error('This Microsoft account has no Minecraft: Java Edition profile. Create one in the official launcher first.');
  }
  const expiresIn = Math.max(60, Number(minecraft.expires_in) || 86_400);
  return {
    account: { id: normalizeUuid(profile.data.id), name: String(profile.data.name) },
    accessToken: String(minecraft.access_token),
    refreshToken: String(refreshToken || ''),
    expiresAt: Date.now() + expiresIn * 1000,
    xuid,
  };
}

export class MinecraftAuthManager {
  constructor({ dataDir, safeStorage = null, fetchImpl = globalThis.fetch }) {
    this.dataDir = dataDir;
    this.safeStorage = safeStorage;
    this.fetchImpl = fetchImpl;
    this.file = path.join(dataDir, 'minecraft-account.json');
    this.localFile = path.join(dataDir, 'minecraft-local-account.json');
    this.authlibFile = path.join(dataDir, 'minecraft-authlib-accounts.json');
    this.state = null;
    this.microsoftAccounts = [];
    this.pending = null;
    this.persisted = false;
    this.mode = 'online';
    this.activeKind = 'microsoft';
    this.localAccount = null;
    this.offlineAccounts = [];
    this.authlibAccounts = [];
    this.activeOfflineId = null;
    this.activeAuthlibId = null;
  }

  async load() {
    if (fs.existsSync(this.file) && this.safeStorage?.isEncryptionAvailable?.()) {
      try {
        const stored = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (stored?.data && stored?.encrypted) {
          const decrypted = this.safeStorage.decryptString(Buffer.from(stored.data, 'base64'));
          const state = JSON.parse(decrypted);
          if (Array.isArray(state?.accounts)) {
            this.microsoftAccounts = state.accounts.filter((entry) => entry?.refreshToken && entry?.account?.id && entry?.account?.name);
            this.state = this.microsoftAccounts.find((entry) => entry.account.id === state.activeId) || this.microsoftAccounts[0] || null;
          } else if (state?.refreshToken && state?.account?.id && state?.account?.name) {
            this.microsoftAccounts = [state];
            this.state = state;
          }
          this.persisted = Boolean(this.state);
        }
      } catch {
        this.state = null;
        this.persisted = false;
      }
    }
    try {
      if (fs.existsSync(this.localFile)) {
        const local = JSON.parse(fs.readFileSync(this.localFile, 'utf8'));
        const accounts = Array.isArray(local.offlineAccounts) ? local.offlineAccounts : [];
        this.offlineAccounts = accounts
          .filter((account) => account && account.username)
          .map((account) => ({
            id: String(account.id || offlineUuid(String(account.username))),
            username: String(account.username),
            skinPath: account.skinPath && fs.existsSync(account.skinPath) ? String(account.skinPath) : '',
          }));
        if (local.username) {
          const id = offlineUuid(String(local.username));
          if (!this.offlineAccounts.some((account) => account.id === id)) {
            this.offlineAccounts.push({
              id,
              username: String(local.username),
              skinPath: local.skinPath && fs.existsSync(local.skinPath) ? String(local.skinPath) : '',
            });
          }
        }
        this.activeOfflineId = local.activeOfflineId || (local.mode === 'offline' && local.username ? offlineUuid(String(local.username)) : this.offlineAccounts[0]?.id || null);
        this.activeAuthlibId = local.activeAuthlibId || null;
        this.activeKind = ['microsoft', 'offline', 'authlib'].includes(local.activeKind)
          ? local.activeKind
          : local.mode === 'authlib'
            ? 'authlib'
            : local.mode === 'offline'
              ? 'offline'
              : 'microsoft';
        this.localAccount = this.offlineAccounts.find((account) => account.id === this.activeOfflineId) || null;
        this.mode = this.activeKind === 'authlib' ? 'authlib' : this.activeKind === 'offline' ? 'offline' : 'online';
      }
    } catch {
      this.offlineAccounts = [];
      this.localAccount = null;
      this.activeOfflineId = null;
      this.activeKind = 'microsoft';
      this.mode = 'online';
    }
    if (fs.existsSync(this.authlibFile) && this.safeStorage?.isEncryptionAvailable?.()) {
      try {
        const stored = JSON.parse(fs.readFileSync(this.authlibFile, 'utf8'));
        if (stored?.data && stored?.encrypted) {
          const decrypted = JSON.parse(this.safeStorage.decryptString(Buffer.from(stored.data, 'base64')));
          if (Array.isArray(decrypted?.accounts)) {
            this.authlibAccounts = decrypted.accounts.filter((account) => account?.id && account?.serverUrl && account?.serverName && account?.name && account?.accessToken);
          }
        }
      } catch {
        this.authlibAccounts = [];
      }
    }
    if (this.activeKind === 'authlib' && !this.getActiveAuthlib()) {
      this.activeKind = 'microsoft';
      this.mode = 'online';
    }
    return this.state;
  }

  saveLocalConfig() {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(
        this.localFile,
        JSON.stringify({
          mode: this.mode,
          activeKind: this.activeKind,
          activeOfflineId: this.activeOfflineId,
          activeAuthlibId: this.activeAuthlibId,
          offlineAccounts: this.offlineAccounts,
          username: this.localAccount?.username || '',
          skinPath: this.localAccount?.skinPath || '',
        }),
        'utf8',
      );
    } catch {
      /* the in-memory local account still works if the data folder is read-only */
    }
  }

  saveAuthlibAccounts() {
    try {
      if (!this.safeStorage?.isEncryptionAvailable?.()) return;
      fs.mkdirSync(this.dataDir, { recursive: true });
      const data = this.safeStorage.encryptString(JSON.stringify({ accounts: this.authlibAccounts })).toString('base64');
      fs.writeFileSync(this.authlibFile, JSON.stringify({ version: 1, encrypted: true, data }), 'utf8');
    } catch {
      /* authlib accounts stay in memory if encryption is unavailable */
    }
  }

  save() {
    try {
      if (!this.state && this.microsoftAccounts.length === 0) {
        fs.rmSync(this.file, { force: true });
        this.persisted = false;
        return;
      }
      if (!this.state) this.state = this.microsoftAccounts[0] || null;
      if (!this.safeStorage?.isEncryptionAvailable?.()) {
        this.persisted = false;
        return;
      }
      const data = this.safeStorage
        .encryptString(JSON.stringify({ accounts: this.microsoftAccounts, activeId: this.state?.account?.id || null }))
        .toString('base64');
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify({ version: 1, encrypted: true, data }), 'utf8');
      this.persisted = true;
    } catch {
      this.persisted = false;
    }
  }

  getMode() {
    return this.mode;
  }

  getActiveOffline() {
    return this.offlineAccounts.find((account) => account.id === this.activeOfflineId) || this.localAccount || null;
  }

  getActiveAuthlib() {
    return this.authlibAccounts.find((account) => account.id === this.activeAuthlibId) || null;
  }

  getLocalAccount() {
    const account = this.getActiveOffline();
    return account ? { username: account.username, skinPath: account.skinPath || '' } : null;
  }

  getAccount() {
    if (this.mode === 'offline') {
      const account = this.getActiveOffline();
      return account ? { id: account.id, name: account.username, mode: 'offline' } : null;
    }
    if (this.mode === 'authlib') {
      const account = this.getActiveAuthlib();
      return account
        ? { id: account.id, name: account.name, mode: 'authlib', serverName: account.serverName, serverUrl: account.serverUrl }
        : null;
    }
    return this.state?.account ? { id: this.state.account.id, name: this.state.account.name, mode: 'online' } : null;
  }

  getActiveKey() {
    if (this.mode === 'offline' && this.activeOfflineId) return `offline:${this.activeOfflineId}`;
    if (this.mode === 'authlib' && this.activeAuthlibId) return `authlib:${this.activeAuthlibId}`;
    return this.state?.account?.id ? `microsoft:${this.state.account.id}` : 'microsoft';
  }

  getAccountsView() {
    const accounts = [];
    for (const entry of this.microsoftAccounts) {
      accounts.push({ key: `microsoft:${entry.account.id}`, kind: 'online', name: entry.account.name, id: entry.account.id });
    }
    for (const account of this.offlineAccounts) {
      accounts.push({ key: `offline:${account.id}`, kind: 'offline', name: account.username, id: account.id });
    }
    for (const account of this.authlibAccounts) {
      accounts.push({
        key: `authlib:${account.id}`,
        kind: 'authlib',
        name: account.name,
        id: account.id,
        serverName: account.serverName,
        serverUrl: account.serverUrl,
      });
    }
    return { accounts, activeKey: this.getActiveKey(), mode: this.mode };
  }

  getState() {
    return { mode: this.mode, account: this.getAccount(), localAccount: this.getLocalAccount() };
  }

  setMode(mode) {
    if (mode !== 'online' && mode !== 'offline') throw new Error('Choose online or offline Minecraft mode.');
    if (mode === 'online') {
      this.activeKind = 'microsoft';
      this.mode = 'online';
      if (!this.state && this.microsoftAccounts[0]) this.state = this.microsoftAccounts[0];
    } else {
      this.activeKind = 'offline';
      this.mode = 'offline';
      if (!this.activeOfflineId) this.activeOfflineId = this.localAccount?.id || this.offlineAccounts[0]?.id || null;
      this.localAccount = this.offlineAccounts.find((account) => account.id === this.activeOfflineId) || this.localAccount;
    }
    this.saveLocalConfig();
    return { mode: this.mode, account: this.getAccount() };
  }

  activateAccount(key) {
    if (key === 'microsoft') return this.setMode('online');
    if (String(key).startsWith('microsoft:')) {
      const id = String(key).slice('microsoft:'.length);
      const account = this.microsoftAccounts.find((item) => item.account.id === id);
      if (!account) throw new Error('That Microsoft account was not found.');
      this.state = account;
      this.activeKind = 'microsoft';
      this.mode = 'online';
      this.saveLocalConfig();
      this.save();
      return this.getState();
    }
    if (String(key).startsWith('offline:')) {
      const id = String(key).slice('offline:'.length);
      const account = this.offlineAccounts.find((item) => item.id === id);
      if (!account) throw new Error('That offline account was not found.');
      this.activeOfflineId = id;
      this.localAccount = account;
      this.activeKind = 'offline';
      this.mode = 'offline';
      this.saveLocalConfig();
      return this.getState();
    }
    if (String(key).startsWith('authlib:')) {
      const id = String(key).slice('authlib:'.length);
      const account = this.authlibAccounts.find((item) => item.id === id);
      if (!account) throw new Error('That third-party account was not found.');
      this.activeAuthlibId = id;
      this.activeKind = 'authlib';
      this.mode = 'authlib';
      this.saveLocalConfig();
      return this.getState();
    }
    throw new Error('That Minecraft account was not found.');
  }

  removeAccount(key) {
    const value = String(key || '');
    if (value.startsWith('microsoft:')) {
      const id = value.slice('microsoft:'.length);
      this.microsoftAccounts = this.microsoftAccounts.filter((account) => account.account.id !== id);
      if (this.state?.account?.id === id) this.state = this.microsoftAccounts[0] || null;
      this.pending = null;
      this.save();
      this.saveLocalConfig();
      return this.getState();
    }
    if (value.startsWith('offline:')) {
      const id = value.slice('offline:'.length);
      this.offlineAccounts = this.offlineAccounts.filter((account) => account.id !== id);
      if (this.activeOfflineId === id) {
        this.activeOfflineId = this.offlineAccounts[0]?.id || null;
        this.localAccount = this.offlineAccounts[0] || null;
        if (this.mode === 'offline') {
          if (!this.localAccount) {
            this.activeKind = 'microsoft';
            this.mode = 'online';
          }
        }
      }
    } else if (value.startsWith('authlib:')) {
      const id = value.slice('authlib:'.length);
      this.authlibAccounts = this.authlibAccounts.filter((account) => account.id !== id);
      this.saveAuthlibAccounts();
      if (this.activeAuthlibId === id) {
        this.activeAuthlibId = this.authlibAccounts[0]?.id || null;
        if (this.mode === 'authlib') {
          if (this.activeAuthlibId) this.activeKind = 'authlib';
          else {
            this.activeKind = 'microsoft';
            this.mode = 'online';
          }
        }
      }
    } else {
      throw new Error('That Minecraft account was not found.');
    }
    this.saveLocalConfig();
    return this.getState();
  }

  saveLocalAccount({ username, skinPath, id } = {}) {
    const name = String(username || '').trim();
    if (!name) throw new Error('Enter an offline username first.');
    if (name.length > 16 || /[\s\u0000-\u001f<>:"/\\|?*]/.test(name)) {
      throw new Error('Offline usernames must be 1–16 characters with no spaces or reserved symbols.');
    }
    const targetId = id && this.offlineAccounts.some((account) => account.id === id) ? String(id) : offlineUuid(name);
    const existing = this.offlineAccounts.find((account) => account.id === targetId);
    let nextSkin = existing?.skinPath || '';
    if (skinPath !== undefined) {
      const raw = String(skinPath || '').trim();
      if (!raw) nextSkin = '';
      else {
        const { bytes } = validateOfflineSkin(raw);
        const skinsDir = path.join(this.dataDir, 'minecraft-skins');
        fs.mkdirSync(skinsDir, { recursive: true });
        const hash = crypto.createHash('sha1').update(bytes).digest('hex');
        const dest = path.join(skinsDir, `${hash}.png`);
        fs.writeFileSync(dest, bytes);
        nextSkin = dest;
      }
    }
    const account = { id: targetId, username: name, skinPath: nextSkin };
    const index = this.offlineAccounts.findIndex((item) => item.id === targetId);
    if (index >= 0) this.offlineAccounts[index] = account;
    else this.offlineAccounts.push(account);
    this.activeOfflineId = targetId;
    this.localAccount = account;
    if (this.mode === 'offline') this.activeKind = 'offline';
    this.saveLocalConfig();
    return { mode: this.mode, account: this.getAccount(), localAccount: this.getLocalAccount() };
  }

  getOfflineSession() {
    const account = this.getActiveOffline();
    if (!account) throw new Error('Enter a local offline username first.');
    return {
      id: account.id || offlineUuid(account.username),
      name: account.username,
      accessToken: '0',
      xuid: '',
      userType: 'legacy',
      mode: 'offline',
    };
  }

  getOfflineProfile() {
    const account = this.getActiveOffline();
    if (!account) return null;
    let skinDataUrl = null;
    if (account.skinPath && fs.existsSync(account.skinPath)) {
      try {
        skinDataUrl = `data:image/png;base64,${fs.readFileSync(account.skinPath).toString('base64')}`;
      } catch {
        skinDataUrl = null;
      }
    }
    return { id: account.id || offlineUuid(account.username), name: account.username, mode: 'offline', skinDataUrl };
  }

  async authlibRequest(method, url, body = null, accessToken = null) {
    let response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'Sytronic-Runner/0.6.15',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: body === null ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new Error('Could not reach the third-party authentication server.');
    }
    let data = null;
    try {
      const text = await response.text();
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: response.ok, status: response.status, data };
  }

  static normalizeAuthlibUrl(raw) {
    let url;
    try {
      url = new URL(String(raw || '').trim());
    } catch {
      throw new Error('Enter a valid third-party authentication server URL.');
    }
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(url.hostname))) {
      throw new Error('The third-party authentication server must use HTTPS (HTTP is only allowed for localhost).');
    }
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/+$/, '');
  }

  async loginAuthlib({ serverUrl, username, password } = {}) {
    const apiRoot = MinecraftAuthManager.normalizeAuthlibUrl(serverUrl);
    const user = String(username || '').trim();
    if (!user || !password) throw new Error('Enter the third-party server address, username, and password.');
    const result = await this.authlibRequest('POST', `${apiRoot}/authserver/authenticate`, {
      agent: { name: 'Minecraft', version: 1 },
      username: user,
      password: String(password),
      requestUser: true,
    });
    if (!result.ok) {
      if (result.status === 403) throw new Error('Third-party sign-in failed: invalid username or password, or this account does not own the game.');
      throw new Error(result.data?.errorMessage || result.data?.error || `Third-party sign-in failed (${result.status}).`);
    }
    const accessToken = String(result.data?.accessToken || '');
    if (!accessToken) throw new Error('The third-party server did not return an access token.');
    const profile = result.data?.selectedProfile || (Array.isArray(result.data?.availableProfiles) ? result.data.availableProfiles[0] : null);
    if (!profile?.id || !profile?.name) throw new Error('This third-party account has no Minecraft profile.');
    const id = normalizeUuid(profile.id);
    const serverName = new URL(apiRoot).hostname;
    const account = {
      id,
      serverUrl: apiRoot,
      serverName,
      username: user,
      name: String(profile.name),
      accessToken,
      clientToken: String(result.data?.clientToken || ''),
      updatedAt: new Date().toISOString(),
    };
    const index = this.authlibAccounts.findIndex((item) => item.id === id);
    if (index >= 0) this.authlibAccounts[index] = account;
    else this.authlibAccounts.push(account);
    this.activeAuthlibId = id;
    this.activeKind = 'authlib';
    this.mode = 'authlib';
    this.saveAuthlibAccounts();
    this.saveLocalConfig();
    return this.getState();
  }

  async ensureAuthlibSession() {
    const account = this.getActiveAuthlib();
    if (!account) throw new Error('Sign in to a third-party account first.');
    let valid = false;
    try {
      const check = await this.authlibRequest('POST', `${account.serverUrl}/authserver/validate`, {
        accessToken: account.accessToken,
        clientToken: account.clientToken || undefined,
      });
      valid = check.ok;
    } catch {
      valid = false;
    }
    if (!valid) {
      const refreshed = await this.authlibRequest('POST', `${account.serverUrl}/authserver/refresh`, {
        accessToken: account.accessToken,
        clientToken: account.clientToken || undefined,
        requestUser: true,
      });
      if (!refreshed.ok || !refreshed.data?.accessToken) {
        throw new Error('Third-party sign-in has expired. Sign in again from the Minecraft account panel.');
      }
      account.accessToken = String(refreshed.data.accessToken);
      if (refreshed.data.clientToken) account.clientToken = String(refreshed.data.clientToken);
      if (refreshed.data.selectedProfile?.name) account.name = String(refreshed.data.selectedProfile.name);
      account.updatedAt = new Date().toISOString();
      this.saveAuthlibAccounts();
    }
    return {
      id: account.id,
      name: account.name,
      accessToken: account.accessToken,
      clientToken: account.clientToken || '',
      xuid: '',
      userType: 'mojang',
      mode: 'authlib',
      authlibApiRoot: account.serverUrl,
    };
  }

  async startLogin() {
    this.activeKind = 'microsoft';
    this.mode = 'online';
    this.saveLocalConfig();
    const prompt = await requestDeviceCode({ fetchImpl: this.fetchImpl });
    this.pending = { ...prompt, expiresAt: Date.now() + prompt.expiresIn * 1000 };
    return {
      userCode: prompt.userCode,
      verificationUri: prompt.verificationUri,
      expiresIn: prompt.expiresIn,
      interval: prompt.interval,
    };
  }

  async pollLogin() {
    if (!this.pending) throw new Error('No Microsoft sign-in is in progress.');
    if (Date.now() > this.pending.expiresAt) {
      this.pending = null;
      return { status: 'expired' };
    }
    const result = await exchangeDeviceCode(this.pending.deviceCode, { fetchImpl: this.fetchImpl });
    if (result.status !== 'success') {
      if (result.status === 'expired' || result.status === 'declined') this.pending = null;
      return { status: result.status };
    }
    const state = await completeMicrosoftAuth({
      microsoftAccessToken: result.token.access_token,
      refreshToken: result.token.refresh_token || '',
      fetchImpl: this.fetchImpl,
    });
    const existingIndex = this.microsoftAccounts.findIndex((entry) => entry.account.id === state.account.id);
    if (existingIndex >= 0) this.microsoftAccounts[existingIndex] = state;
    else this.microsoftAccounts.push(state);
    this.state = state;
    this.pending = null;
    this.activeKind = 'microsoft';
    this.mode = 'online';
    this.saveLocalConfig();
    this.save();
    return { status: 'success', account: this.getAccount() };
  }

  async ensureSession() {
    if (this.mode === 'offline') return this.getOfflineSession();
    if (this.mode === 'authlib') return this.ensureAuthlibSession();
    if (this.state?.accessToken && this.state.account && this.state.expiresAt > Date.now() + 60_000) {
      return {
        id: this.state.account.id,
        name: this.state.account.name,
        accessToken: this.state.accessToken,
        xuid: this.state.xuid || '',
      };
    }
    if (this.state?.refreshToken) {
      const token = await refreshMicrosoftToken(this.state.refreshToken, this.fetchImpl);
      const state = await completeMicrosoftAuth({
        microsoftAccessToken: token.access_token,
        refreshToken: token.refresh_token || this.state.refreshToken,
        fetchImpl: this.fetchImpl,
      });
      const existingIndex = this.microsoftAccounts.findIndex((entry) => entry.account.id === state.account.id);
      if (existingIndex >= 0) this.microsoftAccounts[existingIndex] = state;
      else this.microsoftAccounts.push(state);
      this.state = state;
      this.save();
      return { id: state.account.id, name: state.account.name, accessToken: state.accessToken, xuid: state.xuid || '' };
    }
    throw new Error('Sign in with a Microsoft account that owns Minecraft: Java Edition first.');
  }

  async getProfileInfo() {
    const session = await this.ensureSession();
    const profile = await getJson(this.fetchImpl, PROFILE_URL, session.accessToken, 'Minecraft services');
    if (!profile.ok || !profile.data?.id || !profile.data?.name) {
      throw new Error('Could not load your Minecraft profile. Try signing in again.');
    }
    const skins = Array.isArray(profile.data.skins) ? profile.data.skins : [];
    return {
      id: normalizeUuid(profile.data.id),
      name: String(profile.data.name),
      skins: skins
        .filter((skin) => skin && skin.url)
        .map((skin) => ({ id: String(skin.id || ''), state: String(skin.state || ''), url: String(skin.url) })),
    };
  }

  logout() {
    const activeId = this.state?.account?.id;
    if (activeId) this.microsoftAccounts = this.microsoftAccounts.filter((entry) => entry.account.id !== activeId);
    this.state = this.microsoftAccounts[0] || null;
    this.pending = null;
    this.save();
    this.saveLocalConfig();
    return true;
  }
}
