import {zhMessages} from '../i18n/zh';

export type AppLanguage = 'en' | 'zh';
export const localeFor = (language: AppLanguage) => language === 'zh' ? 'zh-CN' : 'en-US';
export const languageName = (language: AppLanguage) => language === 'zh' ? 'Chinese' : 'English';

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const templates = Object.entries(zhMessages).filter(([key]) => /\{\d+\}/.test(key)).map(([key, value]) => {
  const slots: string[] = [];
  const parts = key.split(/(\{\d+\})/g).map((part) => {
    if (/^\{\d+\}$/.test(part)) { slots.push(part); return '([\\s\\S]*?)'; }
    return escapeRegex(part);
  });
  return {pattern: new RegExp(`^${parts.join('')}$`), value, slots,
    verbatim: key.startsWith('Glasses Wi-Fi: '), specificity: key.replace(/\{\d+\}/g, '').length};
}).sort((a, b) => b.specificity - a.specificity);
const prefixes = Object.entries(zhMessages).filter(([key]) => !key.includes('{') && /[: ]$/.test(key) && key.trim())
  .sort((a, b) => b[0].length - a[0].length);

/** Translate presentation text only. Core status strings and stored records stay
 * stable, so changing language also updates messages from completed operations.
 */
export function translate(text: string, language: AppLanguage, depth = 0): string {
  if (language === 'en' || !text || depth > 8) return text;
  if (Object.prototype.hasOwnProperty.call(zhMessages, text)) return zhMessages[text]!;
  for (const template of templates) {
    const match = template.pattern.exec(text);
    if (!match) continue;
    const values = new Map(template.slots.map((slot, i) => [slot, template.verbatim
      ? match[i + 1] ?? '' : translate(match[i + 1] ?? '', language, depth + 1)]));
    return template.value.replace(/\{\d+\}/g, (slot) => values.get(slot) ?? slot);
  }
  // JSX often combines a translated label with a date, coordinate or model value.
  for (const [prefix, translated] of prefixes) {
    if (text.startsWith(prefix)) return translated + translate(text.slice(prefix.length), language, depth + 1);
  }
  if (text.includes(' · ')) return text.split(' · ').map((part) => translate(part, language, depth + 1)).join(' · ');
  if (/^[a-z -]+(?:, [a-z -]+)+$/i.test(text)) {
    const items = text.split(', '), translated = items.map((item) => translate(item, language, depth + 1));
    if (items.some((item, i) => item !== translated[i])) return translated.join('、');
  }
  return text;
}
