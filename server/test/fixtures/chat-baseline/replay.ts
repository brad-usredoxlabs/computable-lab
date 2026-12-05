/** From the exported splash turn. Reuse the binding only in a disposable store. */
export const runId = 'RUN-2026-11-23-run-8jqo';
export const threadId = 'cl-thread-mx8cz76f-1-ygb8pgfv';
export const originRoute =
  '/splash?ws=gc-review%3ARUN-2026-11-21-run-2tj3%2Csplash%2Cgc-analysis%3ARUN-2026-11-23-run-8jqo%2Csplash&wsa=splash';
export const paperPrompt = 'Take me to paper ingestion!\n';
export const binding = { endpoint: 'event-editor' as const, scope: runId, threadId };
export const splashContext = {
  labwares: [],
  eventSummary: '',
  vocabPackId: 'general',
  availableVerbs: [],
  route: '/splash',
  candidate: '',
  journeyThread: { ...binding, originRoute, messageId: 'msg-1796416042102-k2cj', messageMetadata: {} },
};
