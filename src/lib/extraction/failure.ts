import type { i18n } from 'i18next';
import type { ExtractionReply } from '../client';
import { diagnosticDetail } from '../ui/error-message.ts';

type Failure = NonNullable<ExtractionReply['error']>;
const messages = {
  sourceChanged: 'sourceChanged',
  toolsUnavailable: 'toolsUnavailable',
  readFailed: 'readFailed',
  extractFailed: 'extractFailed',
  documentFailed: 'documentFailed',
  unavailable: 'unavailable',
} as const satisfies Record<Failure['kind'], string>;

/** Both a rejected command and a finished worker can report these failures. */
export class ExtractionError extends Error {
  readonly detail: string;
  constructor(cause: unknown, text: i18n) {
    const kind =
      cause && typeof cause === 'object' && 'kind' in cause ? cause.kind : null;
    const key =
      typeof kind === 'string' && Object.hasOwn(messages, kind)
        ? messages[kind as Failure['kind']]
        : 'unavailable';
    super(text.t(key, { ns: 'extraction' }), { cause });
    this.detail = diagnosticDetail(cause);
  }
}
