/**
 * The message namespaces the browser receives (fix plan, stage 10). Pages translate on the server with
 * `getTranslations`; only components that call `useTranslations` read messages in the browser, so only their
 * namespaces go into each page instead of the whole catalogue. `client-messages.test.ts` fails when a component
 * starts using a namespace that is missing here.
 */
export const CLIENT_NAMESPACES = [
  'attendance',
  'common',
  'enums',
  'scheduling',
  'security',
] as const;

export function clientMessages(all: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(CLIENT_NAMESPACES.filter((ns) => ns in all).map((ns) => [ns, all[ns]]));
}
