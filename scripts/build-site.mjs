import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import en from './site-i18n/en.mjs';
import zhCN from './site-i18n/zh-CN.mjs';
import zhTW from './site-i18n/zh-TW.mjs';
import ja from './site-i18n/ja.mjs';
import ko from './site-i18n/ko.mjs';
import accountStrings from './site-i18n/account.mjs';
import { messages as appMessages } from '../shared/i18n.js';
import { libraryReplica, overviewReplica } from './site-replica.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'site');
const sourceDir = path.join(root, 'site-src');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = packageJson.version;
const siteOrigin = 'https://runner.sytronichub.com';
const repoUrl = 'https://github.com/sytronichub/sytronicrunner';
const releaseUrl = `${repoUrl}/releases/latest`;
const releaseTagUrl = `${repoUrl}/releases/tag/v${version}`;
const year = '2026';
const updated = '2026-12-25';

const locales = [
  { code: 'en', htmlLang: 'en', native: 'English', ogLocale: 'en_US', content: en },
  { code: 'zh-CN', htmlLang: 'zh-CN', native: '简体中文', ogLocale: 'zh_CN', content: zhCN },
  { code: 'zh-TW', htmlLang: 'zh-TW', native: '繁體中文', ogLocale: 'zh_TW', content: zhTW },
  { code: 'ja', htmlLang: 'ja', native: '日本語', ogLocale: 'ja_JP', content: ja },
  { code: 'ko', htmlLang: 'ko', native: '한국어', ogLocale: 'ko_KR', content: ko },
];

const pagePaths = {
  home: (code) => (code === 'en' ? '/' : `/${code}/`),
  privacy: (code) => (code === 'en' ? '/privacy/' : `/${code}/privacy/`),
  terms: (code) => (code === 'en' ? '/terms/' : `/${code}/terms/`),
  account: (code) => (code === 'en' ? '/account/' : `/${code}/account/`),
};

const skipLabels = {
  en: 'Skip to content',
  'zh-CN': '跳到主要内容',
  'zh-TW': '跳至主要內容',
  ja: '本文へスキップ',
  ko: '본문으로 건너뛰기',
};

const featureIcons = [
  '<path d="m12 3-9 4.5 9 4.5 9-4.5L12 3Z"/><path d="m3 12 9 4.5 9-4.5M3 16.5 12 21l9-4.5"/>',
  '<path d="M4 7.5h16v12.5H4z"/><path d="M3 3.5h18v4H3zM9 11.5h6"/>',
  '<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4V8Z"/>',
  '<path d="m12 2.8 8.5 4.8v8.8L12 21.2l-8.5-4.8V7.6L12 2.8Z"/><path d="M3.5 7.6 12 12.4l8.5-4.8M12 12.4v8.8"/>',
  '<circle cx="12" cy="12" r="9"/><path d="m15.4 8.6-2.1 4.7-4.7 2.1 2.1-4.7 4.7-2.1Z"/>',
  '<path d="m12 3 1.5 4.4L18 9l-4.5 1.6L12 15l-1.5-4.4L6 9l4.5-1.6L12 3Z"/><path d="m18.5 14 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2ZM5.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z"/>',
];

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fill(template, content) {
  return template.replaceAll('{version}', version).replaceAll('{year}', year);
}

function assetUrl(file) {
  return `${siteOrigin}${file}`;
}

function languageMenu(locale, page, label) {
  const links = locales
    .map((item) => {
      const current = item.code === locale.code ? ' aria-current="page"' : '';
      return `<a href="${pagePaths[page](item.code)}" lang="${item.htmlLang}" hreflang="${item.htmlLang}"${current}>${escapeHtml(item.native)}</a>`;
    })
    .join('');
  return `<details class="lang-menu">
  <summary aria-label="${escapeHtml(label)}">${escapeHtml(locale.native)}</summary>
  <div class="lang-menu__panel" role="menu">${links}</div>
</details>`;
}

function header(locale, page) {
  const c = locale.content;
  const home = pagePaths.home(locale.code);
  return `<header class="site-header">
  <div class="header-inner">
    <a class="brand" href="${home}" aria-label="Sytronic Runner">
      <img src="/assets/icon.png" width="25" height="25" alt="">
      <span>Sytronic Runner</span>
    </a>
    <nav class="primary-nav" aria-label="${escapeHtml(c.nav.menu)}">
      <a href="${home}#features">${escapeHtml(c.nav.features)}</a>
      <a href="${home}#privacy">${escapeHtml(c.nav.privacy)}</a>
      <a href="${home}#download">${escapeHtml(c.nav.download)}</a>
      <a href="${pagePaths.account(locale.code)}"${page === 'account' ? ' aria-current="page"' : ''}>${escapeHtml(accountStrings[locale.code]['web.nav'])}</a>
      <a href="${repoUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.nav.github)}</a>
    </nav>
    <div class="header-actions">
      ${languageMenu(locale, page, c.footer.language)}
      <a class="header-download button button--primary button--small" href="${home}#download">${escapeHtml(c.nav.download)}</a>
    </div>
  </div>
</header>`;
}

function footer(locale, page) {
  const c = locale.content;
  const home = pagePaths.home(locale.code);
  const langLinks = locales
    .map((item) => {
      const current = item.code === locale.code ? ' aria-current="page"' : '';
      return `<a href="${pagePaths[page](item.code)}" lang="${item.htmlLang}" hreflang="${item.htmlLang}"${current}>${escapeHtml(item.native)}</a>`;
    })
    .join('<span aria-hidden="true"> · </span>');
  return `<footer class="site-footer">
  <div class="footer-inner">
    <div class="footer-top">
      <div class="footer-brand">
        <a class="brand" href="${home}" aria-label="Sytronic Runner">
          <img src="/assets/icon.png" width="25" height="25" alt="">
          <span>Sytronic Runner</span>
        </a>
        <p>${escapeHtml(c.footer.tagline)}</p>
      </div>
      <div class="footer-col">
        <h2>${escapeHtml(c.footer.product)}</h2>
        <ul class="footer-links">
          <li><a href="${home}#features">${escapeHtml(c.footer.features)}</a></li>
          <li><a href="${home}#download">${escapeHtml(c.footer.download)}</a></li>
          <li><a href="${pagePaths.account(locale.code)}">${escapeHtml(accountStrings[locale.code]['web.nav'])}</a></li>
        </ul>
      </div>
      <div class="footer-col">
        <h2>${escapeHtml(c.footer.resources)}</h2>
        <ul class="footer-links">
          <li><a href="${repoUrl}/releases" target="_blank" rel="noopener noreferrer">${escapeHtml(c.footer.releases)}</a></li>
          <li><a href="${repoUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.footer.source)}</a></li>
          <li><a href="${repoUrl}/issues" target="_blank" rel="noopener noreferrer">${escapeHtml(c.footer.issues)}</a></li>
          <li><a href="${repoUrl}/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">${escapeHtml(c.footer.license)}</a></li>
        </ul>
      </div>
      <div class="footer-col">
        <h2>${escapeHtml(c.footer.legal)}</h2>
        <ul class="footer-links">
          <li><a href="${pagePaths.privacy(locale.code)}">${escapeHtml(c.footer.privacy)}</a></li>
          <li><a href="${pagePaths.terms(locale.code)}">${escapeHtml(c.footer.terms)}</a></li>
        </ul>
      </div>
    </div>
    <div class="footer-bottom">
      <span>${escapeHtml(fill(c.footer.rights, c))}</span>
      <div class="footer-language" aria-label="${escapeHtml(c.footer.language)}">
        <span>${escapeHtml(c.footer.language)}:</span> ${langLinks}
      </div>
    </div>
  </div>
</footer>`;
}

function structuredData(locale, page, title, description) {
  const canonical = `${siteOrigin}${pagePaths[page](locale.code)}`;
  const homeUrl = `${siteOrigin}${pagePaths.home(locale.code)}`;
  const organizationId = `${siteOrigin}/#organization`;
  const websiteId = `${siteOrigin}/#website`;
  const softwareId = `${siteOrigin}/#software`;
  const imageUrl = assetUrl('/assets/og-image.png');
  const licenseUrl = `${repoUrl}/blob/main/LICENSE`;
  const languages = locales.map((item) => item.htmlLang);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': organizationId,
        name: 'Sytronic Runner contributors',
        url: repoUrl,
        logo: {
          '@type': 'ImageObject',
          url: assetUrl('/assets/icon.png'),
          width: 512,
          height: 512,
        },
        sameAs: [repoUrl, 'https://github.com/sytronichub'],
      },
      {
        '@type': 'WebSite',
        '@id': websiteId,
        name: 'Sytronic Runner',
        url: siteOrigin,
        inLanguage: languages,
        publisher: { '@id': organizationId },
      },
      {
        '@type': 'SoftwareApplication',
        '@id': softwareId,
        name: 'Sytronic Runner',
        description: locale.content.description,
        url: `${siteOrigin}/`,
        downloadUrl: `${repoUrl}/releases/latest`,
        image: imageUrl,
        applicationCategory: 'GameApplication',
        applicationSubCategory: 'Game launcher',
        operatingSystem: 'Windows 10, Windows 11 (x64)',
        softwareVersion: version,
        license: licenseUrl,
        isAccessibleForFree: true,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        publisher: { '@id': organizationId },
      },
      {
        '@type': 'WebPage',
        '@id': `${canonical}#webpage`,
        url: canonical,
        name: title,
        description,
        inLanguage: locale.htmlLang,
        isPartOf: { '@id': websiteId },
        about: { '@id': softwareId },
        primaryImageOfPage: {
          '@type': 'ImageObject',
          url: imageUrl,
          width: 1200,
          height: 630,
        },
        dateModified: updated,
        publisher: { '@id': organizationId },
      },
    ],
  };
}

function documentHtml({ locale, page, title, description, bodyClass = '', body }) {
  const canonical = `${siteOrigin}${pagePaths[page](locale.code)}`;
  const alternates = locales
    .map((item) => `<link rel="alternate" hreflang="${item.htmlLang}" href="${siteOrigin}${pagePaths[page](item.code)}">`)
    .join('\n  ');
  const alternateOgLocales = locales
    .filter((item) => item.code !== locale.code)
    .map((item) => `<meta property="og:locale:alternate" content="${item.ogLocale}">`)
    .join('\n  ');
  const jsonLd = JSON.stringify(structuredData(locale, page, title, description)).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="${locale.htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <script>document.documentElement.classList.add('js');</script>
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">
  <meta name="author" content="Sytronic Runner contributors">
  <meta name="application-name" content="Sytronic Runner">
  <meta name="theme-color" content="${page === 'home' ? '#050506' : '#fbfbfd'}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Sytronic Runner">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${assetUrl('/assets/og-image.png')}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${escapeHtml(title)}">
  <meta property="og:locale" content="${locale.ogLocale}">
  ${alternateOgLocales}
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${assetUrl('/assets/og-image.png')}">
  <meta name="twitter:image:alt" content="${escapeHtml(title)}">
  <link rel="icon" type="image/png" href="/assets/favicon.png">
  <link rel="apple-touch-icon" href="/assets/icon.png">
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="/replica.css">
  ${page === 'account' ? '<link rel="stylesheet" href="/account/account.css">' : ''}
  ${page === 'home' ? '<link rel="preload" href="/assets/fonts/ibm-plex-sans-latin.woff2" as="font" type="font/woff2" crossorigin>' : ''}
  <link rel="canonical" href="${canonical}">
  <link rel="sitemap" type="application/xml" href="/sitemap.xml">
  ${alternates}
  <link rel="alternate" hreflang="x-default" href="${siteOrigin}${pagePaths[page]('en')}">
  <script type="application/ld+json">${jsonLd}</script>
</head>
<body data-page="${page}" data-lang="${locale.code}"${bodyClass ? ` class="${bodyClass}"` : ''}>
  <a class="skip-link" href="#main">${escapeHtml(skipLabels[locale.code])}</a>
  <div class="site-shell">
    ${header(locale, page)}
    <main id="main">
${body}
    </main>
    ${footer(locale, page)}
  </div>
  <script src="/site.js" defer></script>
  ${page === 'account' ? '<script type="module" src="/account/account.js"></script>' : ''}
</body>
</html>
`;
}

function homeBody(locale) {
  const c = locale.content;
  const features = c.features.items
    .map((item, index) => {
      const dark = index === 3 ? ' feature-card--dark' : '';
      return `<article class="feature-card reveal${dark}">
        <span class="feature-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${featureIcons[index]}</svg></span>
        <span class="feature-tag">${escapeHtml(item.tag)}</span>
        <h3>${escapeHtml(item.title)}</h3>
        <p>${escapeHtml(item.body)}</p>
      </article>`;
    })
    .join('\n');
  return `      <section class="hero">
        <div class="hero__inner">
          <p class="eyebrow">${escapeHtml(c.hero.eyebrow)}</p>
          <h1 class="hero__title">
            <span>${escapeHtml(c.hero.titleA)}</span>
            <span class="hero__title-accent">${escapeHtml(c.hero.titleB)}</span>
          </h1>
          <p class="hero__lede">${escapeHtml(c.hero.lede)}</p>
          <div class="hero__actions">
            <a class="button button--primary" href="${releaseUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.hero.primary)}</a>
            <a class="text-link text-link--light text-link--large" href="${repoUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.hero.secondary)} <span aria-hidden="true">→</span></a>
          </div>
          <p class="hero__meta">${escapeHtml(fill(c.hero.meta, c))}</p>
          <div class="hero__stage">
            <div class="hero__glow" aria-hidden="true"></div>
            <figure class="product-frame product-frame--hero">
              ${overviewReplica(locale, c, version)}
            </figure>
          </div>
        </div>
      </section>

      <section class="statement">
        <div class="statement__inner reveal">
          <p class="eyebrow">${escapeHtml(c.statement.eyebrow)}</p>
          <h2>${escapeHtml(c.statement.title)}</h2>
          <p class="statement__body">${escapeHtml(c.statement.body)}</p>
        </div>
      </section>

      <section class="section section--surface" id="features">
        <div class="section-head reveal">
          <p class="eyebrow">${escapeHtml(c.features.eyebrow)}</p>
          <h2>${escapeHtml(c.features.title)}</h2>
        </div>
        <div class="features-grid">
${features}
        </div>
      </section>

      <section class="showcase">
        <div class="showcase__inner">
          <div class="showcase__visual reveal">
            <figure class="product-frame">
              ${libraryReplica(locale, c, version)}
            </figure>
          </div>
          <div class="showcase__copy reveal">
            <p class="eyebrow">${escapeHtml(c.showcase.eyebrow)}</p>
            <h2>${escapeHtml(c.showcase.title)}</h2>
            <p>${escapeHtml(c.showcase.body)}</p>
            <ul class="check-list">
              ${c.showcase.bullets.map((item) => `<li>${escapeHtml(item)}</li>`).join('\n              ')}
            </ul>
          </div>
        </div>
      </section>

      <section class="privacy-band" id="privacy">
        <div class="privacy-band__inner reveal">
          <div>
            <p class="eyebrow">${escapeHtml(c.privacyBlock.eyebrow)}</p>
            <h2>${escapeHtml(c.privacyBlock.title)}</h2>
          </div>
          <div class="privacy-band__body">
            <p>${escapeHtml(c.privacyBlock.body)}</p>
            <ul class="privacy-points">
              ${c.privacyBlock.points.map((item) => `<li>${escapeHtml(item)}</li>`).join('\n              ')}
            </ul>
            <a class="button button--outline-light" href="${pagePaths.privacy(locale.code)}">${escapeHtml(c.privacyBlock.cta)} <span aria-hidden="true">→</span></a>
          </div>
        </div>
      </section>

      <section class="language-band" id="languages">
        <div class="language-band__inner reveal">
          <p class="eyebrow">${escapeHtml(c.languagesSection.eyebrow)}</p>
          <div class="language-words" aria-hidden="true"><span>Hello.</span><span>你好.</span><span>哈囉.</span><span>こんにちは.</span><span>안녕하세요.</span></div>
          <h2>${escapeHtml(c.languagesSection.title)}</h2>
          <p>${escapeHtml(c.languagesSection.body)}</p>
        </div>
      </section>

      <section class="download-band" id="download">
        <div class="download-card reveal">
          <p class="eyebrow">${escapeHtml(c.download.eyebrow)}</p>
          <h2>${escapeHtml(c.download.title)}</h2>
          <p>${escapeHtml(c.download.body)}</p>
          <div class="download-card__actions">
            <a class="button button--primary" href="${releaseUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.download.primary)}</a>
            <a class="text-link text-link--light text-link--large" href="${releaseTagUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.download.secondary)} <span aria-hidden="true">→</span></a>
          </div>
          <p class="download-card__notes">${escapeHtml(fill(c.download.notes, c))}</p>
        </div>
      </section>`;
}

function legalBody(locale, page) {
  const c = locale.content[page];
  const otherPage = page === 'privacy' ? 'terms' : 'privacy';
  const otherLabel = page === 'privacy' ? locale.content.footer.terms : locale.content.footer.privacy;
  const toc = c.sections
    .map((section) => `<li><a href="#${escapeHtml(section.id)}">${escapeHtml(section.title)}</a></li>`)
    .join('\n          ');
  const sections = c.sections
    .map(
      (section) => `<section id="${escapeHtml(section.id)}">
          <h2>${escapeHtml(section.title)}</h2>
          ${section.html}
        </section>`,
    )
    .join('\n        ');
  return `      <header class="legal-hero">
        <div class="legal-hero__inner">
          <p class="eyebrow">${escapeHtml(c.eyebrow)}</p>
          <h1>${escapeHtml(c.title)}</h1>
          <p class="legal-hero__intro">${escapeHtml(c.intro)}</p>
          <p class="legal-updated">${escapeHtml(c.updated)}</p>
        </div>
      </header>

      <div class="legal-summary">
        ${c.summary.map((item) => `<article class="legal-summary__card"><h2>${escapeHtml(item.title)}</h2><p>${escapeHtml(item.body)}</p></article>`).join('\n        ')}
      </div>

      <div class="legal-layout">
        <aside class="legal-toc" aria-label="${escapeHtml(c.title)}">
          <ol>
          ${toc}
          </ol>
        </aside>
        <div class="legal-body">
        ${sections}
          <div class="legal-foot">
            <a class="text-link" href="${pagePaths.home(locale.code)}">← ${escapeHtml(locale.content.footer.home)}</a>
            <a class="text-link" href="${pagePaths[otherPage](locale.code)}">${escapeHtml(otherLabel)} <span aria-hidden="true">→</span></a>
          </div>
        </div>
      </div>`;
}

const ACCOUNT_APP_KEYS = Object.keys(appMessages.en).filter(
  (key) =>
    key.startsWith('cloud.') ||
    key.startsWith('minecraft.') ||
    key === 'common.cancel' ||
    key === 'common.close',
);

function accountDictionary(code) {
  const app = appMessages[code] || appMessages.en;
  const dictionary = {};
  for (const key of ACCOUNT_APP_KEYS) dictionary[key] = app[key] ?? appMessages.en[key] ?? key;
  return { ...dictionary, ...(accountStrings[code] || accountStrings.en) };
}

function accountBody(locale) {
  const dictionary = accountDictionary(locale.code);
  const app = appMessages[locale.code] || appMessages.en;
  const extra = accountStrings[locale.code] || accountStrings.en;
  const embedded = JSON.stringify(dictionary).replaceAll('<', '\\u003c');
  return `      <div class="account-page">
        <header class="account-page-head">
          <p class="xw-kicker">${escapeHtml(extra['web.eyebrow'])}</p>
          <h1>${escapeHtml(app['cloud.title'] || 'Account management')}</h1>
          <p>${escapeHtml(app['cloud.subtitle'] || extra['web.metaDescription'])}</p>
        </header>
        <div id="accountNotice" class="xw-notice" role="status" aria-live="polite" hidden></div>
        <div id="accountRoot">
          <div id="accountContent">
            <section class="xw-card xw-loading"><span class="xw-spinner" aria-hidden="true"></span><p>${escapeHtml(extra['web.loading'])}</p></section>
          </div>
        </div>
        <script id="account-i18n" type="application/json">${embedded}</script>
      </div>`;
}

function write(relative, content) {
  const dest = path.join(outDir, relative);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, content);
}

async function makeOgImage(iconPath) {
  const icon = fs.readFileSync(iconPath).toString('base64');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
    <defs>
      <radialGradient id="glow" cx="50%" cy="7%" r="75%"><stop offset="0" stop-color="#ef5b25" stop-opacity=".38"/><stop offset=".7" stop-color="#ef5b25" stop-opacity="0"/></radialGradient>
      <linearGradient id="warm" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff1e8"/><stop offset="1" stop-color="#ef5b25"/></linearGradient>
    </defs>
    <rect width="1200" height="630" fill="#050506"/>
    <rect width="1200" height="630" fill="url(#glow)"/>
    <g opacity=".3" stroke="#ffffff" stroke-opacity=".12"><path d="M0 120h1200M0 250h1200M0 380h1200M0 510h1200M150 0v630M420 0v630M690 0v630M960 0v630"/></g>
    <image x="78" y="92" width="128" height="128" rx="28" href="data:image/png;base64,${icon}"/>
    <text x="234" y="156" font-family="Segoe UI, Arial, sans-serif" font-size="68" font-weight="700" fill="#f5f5f7">Sytronic Runner</text>
    <text x="234" y="205" font-family="Segoe UI, Arial, sans-serif" font-size="27" fill="#b7b7bd">Your games. Your rules.</text>
    <text x="78" y="360" font-family="Segoe UI, Arial, sans-serif" font-size="88" font-weight="700" letter-spacing="-4" fill="url(#warm)">A quieter way to launch.</text>
    <text x="82" y="434" font-family="Segoe UI, Arial, sans-serif" font-size="31" fill="#b5b5ba">Local-first profiles, mods, Minecraft and modpacks for Windows.</text>
    <text x="82" y="558" font-family="Segoe UI, Arial, sans-serif" font-size="22" fill="#ff9e70">Sytronic Runner · Open source · Windows 10/11 x64</text>
  </svg>`;
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(path.join(outDir, 'assets', 'og-image.png'));
}

async function main() {
  for (const locale of locales) {
    const c = locale.content;
    if (!c?.privacy?.sections || !c?.terms?.sections || !c?.features?.items?.length) {
      throw new Error(`Incomplete site translations for ${locale.code}`);
    }
    const home = documentHtml({
      locale,
      page: 'home',
      title: c.htmlTitle,
      description: c.description,
      body: homeBody(locale),
    });
    write(path.join(pagePaths.home(locale.code), 'index.html'), home);
    for (const page of ['privacy', 'terms']) {
      const pageContent = c[page];
      write(
        path.join(pagePaths[page](locale.code), 'index.html'),
        documentHtml({
          locale,
          page,
          title: `${pageContent.title} — Sytronic Runner`,
          description: pageContent.intro,
          body: legalBody(locale, page),
        }),
      );
    }
    const accountCopy = appMessages[locale.code] || appMessages.en;
    const accountExtra = accountStrings[locale.code] || accountStrings.en;
    write(
      path.join(pagePaths.account(locale.code), 'index.html'),
      documentHtml({
        locale,
        page: 'account',
        title: `${accountCopy['cloud.title']} — Sytronic Runner`,
        description: accountExtra['web.metaDescription'],
        bodyClass: 'account-console',
        body: accountBody(locale),
      }),
    );
  }

  fs.mkdirSync(path.join(outDir, 'assets'), { recursive: true });
  fs.copyFileSync(path.join(sourceDir, 'styles.css'), path.join(outDir, 'styles.css'));
  fs.copyFileSync(path.join(sourceDir, 'site.js'), path.join(outDir, 'site.js'));
  fs.copyFileSync(path.join(sourceDir, 'replica.css'), path.join(outDir, 'replica.css'));
  fs.mkdirSync(path.join(outDir, 'account'), { recursive: true });
  fs.copyFileSync(path.join(sourceDir, 'account.css'), path.join(outDir, 'account', 'account.css'));
  fs.copyFileSync(path.join(sourceDir, 'account.js'), path.join(outDir, 'account', 'account.js'));
  fs.copyFileSync(path.join(root, 'src', 'assets', 'sytronic-hub-logo.png'), path.join(outDir, 'assets', 'sytronic-account.png'));
  fs.mkdirSync(path.join(outDir, 'assets', 'fonts'), { recursive: true });
  const fontSource = path.join(root, 'node_modules', '@fontsource-variable', 'ibm-plex-sans', 'files');
  const monoSource = path.join(root, 'node_modules', '@fontsource', 'ibm-plex-mono', 'files');
  fs.copyFileSync(path.join(fontSource, 'ibm-plex-sans-latin-wght-normal.woff2'), path.join(outDir, 'assets', 'fonts', 'ibm-plex-sans-latin.woff2'));
  fs.copyFileSync(path.join(fontSource, 'ibm-plex-sans-latin-ext-wght-normal.woff2'), path.join(outDir, 'assets', 'fonts', 'ibm-plex-sans-latin-ext.woff2'));
  fs.copyFileSync(path.join(monoSource, 'ibm-plex-mono-latin-500-normal.woff2'), path.join(outDir, 'assets', 'fonts', 'ibm-plex-mono-latin-500.woff2'));
  const iconPath = path.join(root, 'resources', 'icon.png');
  fs.copyFileSync(iconPath, path.join(outDir, 'assets', 'icon.png'));
  await sharp(iconPath).resize(240, 240).png().toFile(path.join(outDir, 'assets', 'logo-240.png'));
  await sharp(iconPath).resize(64, 64).png().toFile(path.join(outDir, 'assets', 'favicon.png'));
  await makeOgImage(iconPath);
  write('CNAME', 'runner.sytronichub.com\n');
  write('.nojekyll', '');
  write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${siteOrigin}/sitemap.xml\n`);

  const sitemapEntries = [];
  for (const page of ['home', 'privacy', 'terms', 'account']) {
    const pageLinks = locales
      .map((locale) => `<xhtml:link rel="alternate" hreflang="${locale.htmlLang}" href="${siteOrigin}${pagePaths[page](locale.code)}"/>`)
      .join('') + `<xhtml:link rel="alternate" hreflang="x-default" href="${siteOrigin}${pagePaths[page]('en')}"/>`;
    for (const locale of locales) {
      sitemapEntries.push(
        `<url><loc>${siteOrigin}${pagePaths[page](locale.code)}</loc>${pageLinks}<lastmod>${updated}</lastmod><changefreq>monthly</changefreq><priority>${page === 'home' ? '1.0' : page === 'account' ? '0.5' : '0.6'}</priority></url>`,
      );
    }
  }
  write(
    'sitemap.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${sitemapEntries.join('\n')}\n</urlset>\n`,
  );

  const pages = locales.flatMap((locale) => [
    pagePaths.home(locale.code),
    pagePaths.privacy(locale.code),
    pagePaths.terms(locale.code),
    pagePaths.account(locale.code),
  ]);
  console.log(`Built ${pages.length} localized pages at site/ (${locales.map((locale) => locale.code).join(', ')})`);
}

await main();
