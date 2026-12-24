import type { AppModel } from '../app-context';

const CATEGORY_KEYS: Record<string, string> = {
  Outfits: 'category.outfits',
  Cosmetics: 'category.cosmetics',
  Interface: 'category.interface',
  Accessories: 'category.accessories',
  Uncategorised: 'category.uncategorised',
  Minecraft: 'category.minecraft',
  'Resource packs': 'category.resourcePacks',
  'Shader packs': 'category.shaderPacks',
};

export function categoryLabel(t: AppModel['t'], category: string): string {
  const key = CATEGORY_KEYS[category];
  return key ? t(key) : category || t('category.uncategorised');
}

export function editionLabel(t: AppModel['t'], edition: string | null | undefined): string {
  if (edition === 'cn') return t('edition.cn');
  if (edition === 'global') return t('edition.global');
  if (edition === 'unspecified') return t('edition.unspecified');
  return '';
}

export function sourceLabel(t: AppModel['t'], source: string): string {
  return source === 'sample' ? t('detail.sourceSample') : t('detail.sourceLocal');
}
