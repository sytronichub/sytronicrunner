import path from 'node:path';
import { makeId, readJson, writeJsonAtomic } from './util.js';

const MAX_SESSION_SECONDS = 7 * 24 * 60 * 60;

function emptyState() {
  return { version: 1, games: {}, pending: [], active: {} };
}

function clampDuration(seconds) {
  return Math.min(MAX_SESSION_SECONDS, Math.max(1, Math.round(Number(seconds) || 1)));
}

function normalizeSessionInfo(fallbackName, metadata = {}) {
  const fallback = String(fallbackName || 'Game').trim().slice(0, 80) || 'Game';
  return {
    profileName: String(metadata?.profileName ?? fallback).trim().slice(0, 80) || fallback,
    gameName: String(metadata?.gameName ?? fallback).trim().slice(0, 80) || fallback,
    edition: String(metadata?.edition ?? '').trim().slice(0, 20),
    executableName: String(metadata?.executableName ?? '').trim().slice(0, 120),
  };
}

/**
 * Local-first playtime tracking. It never needs a Sytronic account: sessions
 * are recorded on this PC and queued for the optional cloud sync.
 */
export class PlaytimeTracker {
  constructor({ dataDir, deviceName = '' }) {
    this.file = path.join(dataDir, 'playtime.json');
    this.state = emptyState();
    this.deviceName = String(deviceName || '').trim().slice(0, 80);
  }

  load() {
    const stored = readJson(this.file, null);
    if (!stored || typeof stored !== 'object') return this;
    this.state = emptyState();
    if (stored.games && typeof stored.games === 'object') {
      for (const [profileId, game] of Object.entries(stored.games)) {
        const totalSeconds = Number(game?.totalSeconds);
        if (!profileId || !Number.isFinite(totalSeconds) || totalSeconds <= 0) continue;
        this.state.games[profileId] = {
          gameName: String(game.gameName || 'Game').slice(0, 80),
          totalSeconds: Math.round(totalSeconds),
        };
      }
    }
    if (Array.isArray(stored.pending)) {
      this.state.pending = stored.pending
        .filter((item) => item && typeof item.id === 'string' && typeof item.profileId === 'string')
        .map((item) => {
          const info = normalizeSessionInfo(item.gameName || 'Game', item);
          return {
            id: String(item.id),
            profileId: String(item.profileId),
            ...info,
            deviceName: String(item.deviceName || '').trim().slice(0, 80),
            startedAt: String(item.startedAt || new Date().toISOString()),
            endedAt: String(item.endedAt || new Date().toISOString()),
            durationSeconds: clampDuration(item.durationSeconds),
          };
        });
    }
    if (stored.active && typeof stored.active === 'object') {
      // A previous run may have closed or crashed before the game exit event.
      // Only the last heartbeat is known, so finalize there rather than
      // inventing extra hours.
      for (const [profileId, active] of Object.entries(stored.active)) {
        if (!active || typeof active.sessionId !== 'string' || typeof active.startedAt !== 'string') continue;
        const started = Date.parse(active.startedAt);
        const seen = Date.parse(active.lastSeenAt || active.startedAt);
        if (!Number.isFinite(started)) continue;
        const ended = Number.isFinite(seen) && seen >= started ? seen : started;
        const durationSeconds = clampDuration((ended - started) / 1000);
        this.complete(profileId, active.sessionId, active.gameName || 'Game', new Date(started).toISOString(), new Date(ended).toISOString(), durationSeconds, false, active.deviceName || '', active.metadata || {});
      }
      this.state.active = {};
      this.save();
    }
    return this;
  }

  save() {
    writeJsonAtomic(this.file, this.state);
  }

  complete(profileId, sessionId, gameName, startedAt, endedAt, durationSeconds, persist = true, deviceName = '', metadata = {}) {
    const info = normalizeSessionInfo(gameName, metadata);
    const game = this.state.games[profileId] || { gameName: info.profileName, totalSeconds: 0 };
    game.gameName = info.profileName;
    game.totalSeconds += durationSeconds;
    this.state.games[profileId] = game;
    this.state.pending.push({
      id: sessionId, profileId, ...info,
      deviceName: String(deviceName || this.deviceName || '').trim().slice(0, 80),
      startedAt, endedAt, durationSeconds,
    });
    if (persist) this.save();
  }

  start(profile, metadata = null) {
    if (!profile?.id || this.state.active[profile.id]) return;
    const now = new Date().toISOString();
    const info = normalizeSessionInfo(profile.name || 'Game', metadata || {});
    this.state.active[profile.id] = {
      sessionId: makeId('play'),
      profileId: profile.id,
      gameName: info.profileName,
      metadata: info,
      deviceName: this.deviceName,
      startedAt: now,
      lastSeenAt: now,
    };
    if (this.state.games[profile.id]) this.state.games[profile.id].gameName = String(profile.name || 'Game').slice(0, 80);
    this.save();
  }

  finish(profileId, endedAt = Date.now()) {
    const active = this.state.active[profileId];
    if (!active) return null;
    delete this.state.active[profileId];
    const started = Date.parse(active.startedAt);
    const ended = Number.isFinite(started) ? Math.max(started, endedAt) : endedAt;
    const durationSeconds = clampDuration((ended - started) / 1000);
    this.complete(
      profileId,
      active.sessionId,
      active.gameName,
      new Date(started).toISOString(),
      new Date(ended).toISOString(),
      durationSeconds,
      true,
      active.deviceName || this.deviceName,
      active.metadata || {},
    );
    return { id: active.sessionId, profileId, durationSeconds };
  }

  heartbeat() {
    if (!Object.keys(this.state.active).length) return;
    const now = new Date().toISOString();
    for (const active of Object.values(this.state.active)) active.lastSeenAt = now;
    this.save();
  }

  takePending(limit = 50) {
    return this.state.pending.slice(0, Math.max(1, limit)).map((item) => ({
      ...item,
      deviceName: item.deviceName || this.deviceName || '',
    }));
  }

  markSynced(ids) {
    if (!ids.length) return;
    const remove = new Set(ids);
    this.state.pending = this.state.pending.filter((item) => !remove.has(item.id));
    this.save();
  }

  getPublicState() {
    const games = Object.entries(this.state.games).map(([profileId, game]) => ({
      profileId,
      gameName: game.gameName,
      totalSeconds: game.totalSeconds,
    }));
    return {
      totalSeconds: games.reduce((sum, game) => sum + game.totalSeconds, 0),
      games,
      active: Object.values(this.state.active).map(({ profileId, gameName, startedAt, lastSeenAt }) => ({
        profileId,
        gameName,
        startedAt,
        lastSeenAt,
      })),
      pendingCount: this.state.pending.length,
    };
  }
}
