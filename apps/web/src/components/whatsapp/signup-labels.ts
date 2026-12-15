/** The words the button shows, translated on the server (the browser gets no message catalogue for this page). */
export const SIGNUP_LABELS = [
  'button',
  'coexistenceButton',
  'coexistenceHint',
  'opening',
  'cancelled',
  'metaError',
  'noNumber',
  'sdkFailed',
] as const;
export type SignupLabels = Record<(typeof SIGNUP_LABELS)[number], string>;
