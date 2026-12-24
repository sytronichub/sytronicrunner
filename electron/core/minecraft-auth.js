import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const MICROSOFT_CLIENT_ID = '00000000402b5328';
export const MICROSOFT_SCOPE = 'XboxLive.signin offline_access';
const DEVICE_CODE_URL = 'https://login.live.com/oauth20_connect.srf';
const TOKEN_URL = 'https://login.live.com/oauth20_token.srf';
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
    { client_id: MICROSOFT_CLIENT_ID, scope: MICROSOFT_SCOPE, response_type: 'device_code' },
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
    this.state = null;
    this.pending = null;
    this.persisted = false;
    this.mode = 'online';
    this.localAccount = null;
  }

  async load() {
    if (fs.existsSync(this.file) && this.safeStorage?.isEncryptionAvailable?.()) {
      try {
        const stored = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (stored?.data && stored?.encrypted) {
          const decrypted = this.safeStorage.decryptString(Buffer.from(stored.data, 'base64'));
          const state = JSON.parse(decrypted);
          if (state?.refreshToken && state?.account?.id && state?.account?.name) {
            this.state = state;
            this.persisted = true;
          }
        }
      } catch {
        this.state = null;
        this.persisted = false;
      }
    }
    try {
      if (fs.existsSync(this.localFile)) {
        const local = JSON.parse(fs.readFileSync(this.localFile, 'utf8'));
        this.mode = local?.mode === 'offline' ? 'offline' : 'online';
        if (local?.username) {
          this.localAccount = {
            username: String(local.username),
            skinPath: local.skinPath && fs.existsSync(local.skinPath) ? String(local.skinPath) : '',
          };
        }
      }
    } catch {
      this.localAccount = null;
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
          username: this.localAccount?.username || '',
          skinPath: this.localAccount?.skinPath || '',
        }),
        'utf8',
      );
    } catch {
      /* the in-memory local account still works if the data folder is read-only */
    }
  }

  save() {
    try {
      if (!this.state) {
        fs.rmSync(this.file, { force: true });
        this.persisted = false;
        return;
      }
      if (!this.safeStorage?.isEncryptionAvailable?.()) {
        this.persisted = false;
        return;
      }
      const data = this.safeStorage.encryptString(JSON.stringify(this.state)).toString('base64');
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

  getLocalAccount() {
    return this.localAccount ? { ...this.localAccount } : null;
  }

  getAccount() {
    if (this.mode === 'offline') {
      const username = this.localAccount?.username;
      return username ? { id: offlineUuid(username), name: username, mode: 'offline' } : null;
    }
    return this.state?.account ? { id: this.state.account.id, name: this.state.account.name, mode: 'online' } : null;
  }

  getState() {
    return { mode: this.mode, account: this.getAccount(), localAccount: this.getLocalAccount() };
  }

  setMode(mode) {
    if (mode !== 'online' && mode !== 'offline') throw new Error('Choose online or offline Minecraft mode.');
    this.mode = mode;
    this.saveLocalConfig();
    return { mode: this.mode, account: this.getAccount() };
  }

  saveLocalAccount({ username, skinPath } = {}) {
    const name = String(username || '').trim();
    if (!name) throw new Error('Enter an offline username first.');
    if (name.length > 16 || /[\s\u0000-\u001f<>:"/\\|?*]/.test(name)) {
      throw new Error('Offline usernames must be 1–16 characters with no spaces or reserved symbols.');
    }
    let nextSkin = this.localAccount?.skinPath || '';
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
    this.localAccount = { username: name, skinPath: nextSkin };
    this.saveLocalConfig();
    return { mode: this.mode, account: this.getAccount(), localAccount: this.getLocalAccount() };
  }

  getOfflineSession() {
    const username = this.localAccount?.username;
    if (!username) throw new Error('Enter a local offline username first.');
    return {
      id: offlineUuid(username),
      name: username,
      accessToken: '0',
      xuid: '',
      userType: 'legacy',
      mode: 'offline',
    };
  }

  getOfflineProfile() {
    const username = this.localAccount?.username;
    if (!username) return null;
    let skinDataUrl = null;
    if (this.localAccount.skinPath && fs.existsSync(this.localAccount.skinPath)) {
      try {
        skinDataUrl = `data:image/png;base64,${fs.readFileSync(this.localAccount.skinPath).toString('base64')}`;
      } catch {
        skinDataUrl = null;
      }
    }
    return { id: offlineUuid(username), name: username, mode: 'offline', skinDataUrl };
  }

  async startLogin() {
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
    this.state = state;
    this.pending = null;
    this.mode = 'online';
    this.saveLocalConfig();
    this.save();
    return { status: 'success', account: this.getAccount() };
  }

  async ensureSession() {
    if (this.mode === 'offline') return this.getOfflineSession();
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
    this.state = null;
    this.pending = null;
    this.save();
    return true;
  }
}
