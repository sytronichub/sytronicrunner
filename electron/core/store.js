import path from 'node:path';
import { ensureDir, readJson, writeJsonAtomic, clone } from './util.js';
import { createSeedWorkspace } from './seeds.js';
import { LANGUAGE_SETTINGS, SUPPORTED_LANGUAGES } from '../../shared/i18n.js';

/**
 * Bring any existing workspace forward to the local-only format.
 *
 * Version 1 had a Workshop, feeds, and download receipts. Those are removed in
 * version 2; profiles and locally stored mods stay exactly where they are.
 * Old mods that were installed from a download are still local copies, so they
 * become ordinary local library entries. The legacy cached files, if present,
 * are left on disk rather than silently deleted.
 * Version 4 added the game edition to profiles and dropped placeholder author
 * and version values from older local imports. Version 5 makes "not
 * edition-specific" the default edition.
 */
export function normalizeWorkspace(input) {
  const now = new Date().toISOString();
  const sourceVersion = Number(input?.version) || 0;
  const beforeLanguage = sourceVersion < 3;
  const beforeEditions = sourceVersion < 4;
  const rawMods = Array.isArray(input?.mods) ? input.mods : [];
  const mods = rawMods.map((raw) => {
    const { resourceKey, art, accent, ...mod } = raw || {};
    const source = mod.source === 'sample' ? 'sample' : 'local';
    const normalized = {
      ...mod,
      source,
    };
    if (beforeEditions && source === 'local') {
      // Older builds filled missing metadata with visible placeholders. The
      // UI now omits absent fields, so clear those placeholders on migration.
      if (!normalized.author || normalized.author === 'Unknown author') normalized.author = '';
      if (!normalized.version || normalized.version === '1.0.0') normalized.version = '';
    }
    return normalized;
  });
  const rawActivity = Array.isArray(input?.activity) ? input.activity : [];
  let activity = rawActivity
    .filter((entry) => entry && !['download', 'catalog'].includes(entry.kind))
    .slice(0, 100);
  const rawProfiles = Array.isArray(input?.profiles) ? input.profiles : [];
  const profiles = rawProfiles.map((raw) => {
    const isSample = Boolean(raw?.isSample || raw?.presetId === 'sample');
    const edition = raw?.edition === 'cn' || raw?.edition === 'global' || raw?.edition === 'unspecified'
      ? raw.edition
      : 'unspecified';
    return { ...raw, edition: isSample ? null : edition };
  });
  activity = activity.map((entry) => {
    if (entry.profileId) return entry;
    const text = `${entry.title || ''} ${entry.detail || ''}`;
    const match = [...profiles]
      .sort((left, right) => String(right.name || '').length - String(left.name || '').length)
      .find((profile) => profile.name && text.includes(profile.name));
    return { ...entry, profileId: match?.id || null };
  });
  const language = LANGUAGE_SETTINGS.includes(input?.settings?.language) ? input.settings.language : null;
  // Version 3 is the first release with a language option. Older workspaces
  // always stored "en" only because there was no choice yet, so let the next
  // launch follow the system language.
  const normalizedLanguage = beforeLanguage
    ? language && SUPPORTED_LANGUAGES.includes(language) && language !== 'en'
      ? language
      : 'system'
    : language || 'system';
  let closeBehavior = 'ask';
  if (beforeLanguage) {
    closeBehavior = input?.settings?.closeBehavior === 'exit' ? 'exit' : 'ask';
  } else if (['ask', 'tray', 'exit'].includes(input?.settings?.closeBehavior)) {
    closeBehavior = input.settings.closeBehavior;
  }
  const gameLaunchBehavior = ['hide', 'minimize', 'keep'].includes(input?.settings?.gameLaunchBehavior)
    ? input.settings.gameLaunchBehavior
    : 'hide';

  return {
    version: 5,
    createdAt: input?.createdAt || now,
    activeProfileId:
      profiles.some((profile) => profile.id === input?.activeProfileId)
        ? input.activeProfileId
        : profiles[0]?.id || null,
    profiles,
    mods,
    activity,
    settings: {
      language: normalizedLanguage,
      autoConfigureD3dx: input?.settings?.autoConfigureD3dx !== false,
      closeBehavior,
      gameLaunchBehavior,
    },
  };
}

export class WorkspaceStore {
  constructor({ dataDir, resourcesDir }) {
    this.dataDir = path.resolve(dataDir);
    this.resourcesDir = path.resolve(resourcesDir);
    this.workspaceFile = path.join(this.dataDir, 'workspace.json');
    this.state = null;
  }

  init() {
    ensureDir(this.dataDir);
    ensureDir(path.join(this.dataDir, 'library'));
    ensureDir(path.join(this.dataDir, 'deploy'));
    const existing = readJson(this.workspaceFile, null);
    if (existing && typeof existing === 'object') {
      this.state = normalizeWorkspace(existing);
      // Persist the migration once so removed download/feed state cannot
      // reappear when the workspace is next read.
      if (
        existing.version !== 5 ||
        'downloads' in existing ||
        'sources' in existing ||
        !['ask', 'tray', 'exit'].includes(existing?.settings?.closeBehavior) ||
        !['hide', 'minimize', 'keep'].includes(existing?.settings?.gameLaunchBehavior) ||
        !LANGUAGE_SETTINGS.includes(existing?.settings?.language)
      ) {
        this.save();
      }
    } else {
      this.state = createSeedWorkspace({
        dataDir: this.dataDir,
        resourcesDir: this.resourcesDir,
      });
      this.save();
    }
    return this;
  }

  save() {
    writeJsonAtomic(this.workspaceFile, this.state);
  }

  log(kind, title, detail = '', profileId = null, at = new Date().toISOString()) {
    if (!profileId) {
      const text = `${title || ''} ${detail || ''}`;
      const match = [...this.state.profiles]
        .sort((left, right) => String(right.name || '').length - String(left.name || '').length)
        .find((profile) => profile.name && text.includes(profile.name));
      profileId = match?.id || null;
    }
    this.state.activity.unshift({
      id: `act_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      kind,
      title,
      detail,
      at,
      profileId,
    });
    if (this.state.activity.length > 100) this.state.activity.length = 100;
  }

  publicState() {
    return clone(this.state);
  }
}
