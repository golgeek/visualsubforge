// Set once before mounting the workspace. Browser-only views use the fixed fallback.
let formatter: Intl.DateTimeFormat | undefined;

export function setDateRegion(region: string | null) {
  formatter = undefined;
  if (!region || !/^(?:[a-z]{2}|[0-9]{3})$/i.test(region)) return;
  const locale = 'en-' + region.toUpperCase();
  const regional = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  if (regional.resolvedOptions().locale !== locale) return;

  // Some English regional patterns (e.g. en-MV) use digits even for a medium month.
  const month = regional.formatToParts(0).find((p) => p.type === 'month');
  formatter =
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

// Keep the regional field order, punctuation and clock. Only the words come
// from the interface language, which may not have an Intl locale for that region.
const wordFormats = new Map<string, Intl.DateTimeFormat>();
function dateWords(language: string, date: Date) {
  if (language === 'en') return undefined;
  let words = wordFormats.get(language);
  if (!words) {
    words = new Intl.DateTimeFormat(language, {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      hour12: true,
    });
    wordFormats.set(language, words);
  }
  return words.formatToParts(date);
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
  const parts = dateWords(language, date);
  if (formatter && !parts) return formatter.format(date);
  if (formatter) {
    return formatter
      .formatToParts(date)
      .map(({ type, value }) => {
        // macOS may join date and time with the English word "at".
        if (type === 'literal' && /\p{L}/u.test(value)) return ', ';
        if (type !== 'month' && type !== 'dayPeriod') return value;
        return parts?.find((part) => part.type === type)?.value ?? value;
      })
      .join('');
  }
  const month =
    parts?.find((part) => part.type === 'month')?.value ??
    months[date.getMonth()];
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${date.getDate()} ${month} ${date.getFullYear()}, ${hh}:${mm}`;
}
