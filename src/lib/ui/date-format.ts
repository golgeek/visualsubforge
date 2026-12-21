// Set once before mounting the workspace. Browser-only views use the fixed fallback.
let english: Intl.DateTimeFormat | undefined;
let territory: string | undefined;
const localized = new Map<string, Intl.DateTimeFormat>();

export function setDateRegion(region: string | null) {
  english = undefined;
  territory = undefined;
  localized.clear();
  if (!region || !/^(?:[a-z]{2}|[0-9]{3})$/i.test(region)) return;
  territory = region.toUpperCase();
  const locale = 'en-' + territory;
  const regional = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  if (regional.resolvedOptions().locale !== locale) return;

  // Some English regional patterns (e.g. en-MV) use digits even for a medium month.
  const month = regional.formatToParts(0).find((p) => p.type === 'month');
  english =
    month && /[a-z]/i.test(month.value)
      ? regional
      : new Intl.DateTimeFormat(locale, {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        });
}

// Request the complete pattern, including the clock and punctuation. Intl
// can fall back to the parent language when the region has no specific data.
function localizedFormat(language: string) {
  let formatter = localized.get(language);
  if (!formatter) {
    const locale = territory
      ? new Intl.Locale(language, { region: territory })
      : language;
    formatter = new Intl.DateTimeFormat([locale, language, 'en'], {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    localized.set(language, formatter);
  }
  return formatter;
}

const months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatDateTime(ms: number, language = 'en'): string {
  const date = new Date(ms);
  // A stored timestamp can be a safe integer but exceed the Date range.
  if (Number.isNaN(date.getTime())) return '—';
  if (language !== 'en') return localizedFormat(language).format(date);
  if (english) return english.format(date);
  const month = months[date.getMonth()];
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${date.getDate()} ${month} ${date.getFullYear()}, ${hh}:${mm}`;
}
