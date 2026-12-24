export type LanguageCode = 'en' | 'zh-CN' | 'zh-TW' | 'ja' | 'ko';
export type LanguageSetting = 'system' | LanguageCode;

export const BASE_LANGUAGE: LanguageCode;
export const SUPPORTED_LANGUAGES: LanguageCode[];
export const LANGUAGE_SETTINGS: LanguageSetting[];
export const LANGUAGE_NATIVE_NAMES: Record<LanguageCode, string>;
export const LOCALES: Record<LanguageCode, string>;
export const messages: Record<LanguageCode, Record<string, string>>;

export function normalizeLanguage(raw: string): LanguageCode;
export function resolveLanguage(locale: string): LanguageCode;
export function effectiveLanguage(setting: string, systemLanguage: string): LanguageCode;
export function translate(language: string, key: string, params?: Record<string, string | number>): string;
