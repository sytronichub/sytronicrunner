import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useApp } from '../app-context';
import { PageHead } from '../components/PageHead';
import { MinecraftAccountPanel } from '../components/MinecraftAccountPanel';
import { Spinner } from '../components/ui';
import type { MinecraftProfileInfo } from '../types';

function formatUuid(id: string) {
  const hex = String(id || '').replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(hex)) return id;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function drawSkin(face: HTMLCanvasElement, body: HTMLCanvasElement, source: HTMLImageElement) {
  const faceContext = face.getContext('2d');
  const bodyContext = body.getContext('2d');
  if (!faceContext || !bodyContext) return;
  for (const context of [faceContext, bodyContext]) {
    context.imageSmoothingEnabled = false;
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
  }
  const modern = source.width >= 64 && source.height >= 64;
  const legacy = source.width >= 64 && source.height <= 32;
  if (!modern && !legacy) {
    faceContext.drawImage(source, 0, 0, Math.min(source.width, face.width), Math.min(source.height, face.height));
    return;
  }
  faceContext.drawImage(source, 8, 8, 8, 8, 0, 0, 64, 64);
  if (modern) faceContext.drawImage(source, 40, 8, 8, 8, 0, 0, 64, 64);

  const scale = 8;
  const part = (sx: number, sy: number, sw: number, sh: number, dx: number, dy: number) => {
    if (sy + sh > source.height) return;
    bodyContext.drawImage(source, sx, sy, sw, sh, dx * scale, dy * scale, sw * scale, sh * scale);
  };
  if (modern) {
    part(4, 20, 4, 12, 4, 20); // right leg
    part(20, 52, 4, 12, 8, 20); // left leg
    part(20, 20, 8, 12, 4, 8); // body
    part(44, 20, 4, 12, 0, 8); // right arm
    part(36, 52, 4, 12, 12, 8); // left arm
    part(8, 8, 8, 8, 4, 0); // head
    // Outer layers
    part(4, 36, 4, 12, 4, 20);
    part(4, 52, 4, 12, 8, 20);
    part(20, 36, 8, 12, 4, 8);
    part(44, 36, 4, 12, 0, 8);
    part(52, 52, 4, 12, 12, 8);
    part(40, 8, 8, 8, 4, 0);
  } else {
    part(4, 20, 4, 12, 4, 20);
    part(4, 20, 4, 12, 8, 20);
    part(20, 20, 8, 12, 4, 8);
    part(44, 20, 4, 12, 0, 8);
    part(44, 20, 4, 12, 12, 8);
    part(8, 8, 8, 8, 4, 0);
  }
}

function MinecraftSkinPreview({ dataUrl, label }: { dataUrl: string; label: string }) {
  const faceRef = useRef<HTMLCanvasElement>(null);
  const bodyRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false;
    const image = new Image();
    image.onload = () => {
      if (cancelled || !faceRef.current || !bodyRef.current) return;
      drawSkin(faceRef.current, bodyRef.current, image);
    };
    image.src = dataUrl;
    return () => {
      cancelled = true;
    };
  }, [dataUrl]);
  return (
    <div className="minecraft-skin-preview">
      <canvas ref={bodyRef} width={128} height={256} className="minecraft-skin-body" aria-label={label} />
      <canvas ref={faceRef} width={64} height={64} className="minecraft-skin-face" aria-hidden="true" />
    </div>
  );
}

export function MinecraftProfilePage() {
  const app = useApp();
  const { t } = app;
  const profile = app.activeProfile;
  const account = app.data.runtime.minecraftAccount;
  const localSkinPath = app.data.runtime.minecraftLocalAccount?.skinPath || '';
  const [info, setInfo] = useState<MinecraftProfileInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    if (!account) {
      setInfo(null);
      setError(null);
      return;
    }
    setLoading(true);
    try {
      setInfo(await window.sytronic.getMinecraftProfile());
      setError(null);
    } catch (caught) {
      setError(app.cleanError(caught));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // Reload profile details when the signed-in Minecraft account changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id, account?.mode, localSkinPath]);

  if (!profile) return null;
  const skin = info?.skin?.dataUrl || null;
  const accountMode = info?.mode || account?.mode || 'online';

  return (
    <div className="page page--minecraft-profile">
      <PageHead title={t('minecraft.profileTitle')} subtitle={profile.name} />
      <MinecraftAccountPanel profile={profile} />

      {account ? (
        <section className="panel minecraft-profile-card">
          <div className="minecraft-profile-skin">
            {skin ? (
              <MinecraftSkinPreview dataUrl={skin} label={t('minecraft.skinPreview')} />
            ) : (
              <div className="minecraft-skin-empty">
                {loading ? <Spinner size={18} /> : <span>{t('minecraft.noSkin')}</span>}
              </div>
            )}
          </div>
          <div className="minecraft-profile-info">
            <div className="eyebrow">
              {t(
                accountMode === 'offline'
                  ? 'minecraft.profileEyebrowOffline'
                  : accountMode === 'authlib'
                    ? 'minecraft.profileEyebrowAuthlib'
                    : 'minecraft.profileEyebrow',
              )}
            </div>
            <h2>{info?.name || account.name}</h2>
            <dl className="minecraft-profile-facts">
              <div>
                <dt>{t('minecraft.playerName')}</dt>
                <dd>{info?.name || account.name}</dd>
              </div>
              <div>
                <dt>{t('minecraft.uuid')}</dt>
                <dd>
                  <code>{formatUuid(info?.id || account.id)}</code>
                </dd>
              </div>
              <div>
                <dt>{t('minecraft.editionLabel')}</dt>
                <dd>{t('minecraft.editionJava')}</dd>
              </div>
              <div>
                <dt>{t('minecraft.accountType')}</dt>
                <dd>
                  {t(
                    accountMode === 'offline'
                      ? 'minecraft.offlineAccount'
                      : accountMode === 'authlib'
                        ? 'minecraft.authlibAccount'
                        : 'minecraft.microsoftAccount',
                  )}
                </dd>
              </div>
              <div>
                <dt>{t('minecraft.launchMode')}</dt>
                <dd>
                  {t(
                    accountMode === 'offline'
                      ? 'minecraft.modeOfflineLabel'
                      : accountMode === 'authlib'
                        ? 'minecraft.modeAuthlibLabel'
                        : 'minecraft.modeOnlineLabel',
                  )}
                </dd>
              </div>
            </dl>
            {info?.skin ? (
              <p className="minecraft-skin-caption">
                {accountMode === 'offline'
                  ? t('minecraft.offlineSkinLoaded')
                  : t('minecraft.skinActive', { state: info.skin.state === 'ACTIVE' ? t('minecraft.skinActiveState') : info.skin.state || '—' })}
              </p>
            ) : null}
            {error ? (
              <div className="minecraft-profile-error" role="alert">
                <span>{error}</span>
                <button type="button" className="btn btn-secondary btn-compact" onClick={() => void load()}>
                  <RefreshCw size={13} />
                  <span>{t('minecraft.retryProfile')}</span>
                </button>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
