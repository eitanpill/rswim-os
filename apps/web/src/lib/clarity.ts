type Env = Readonly<Record<string, string | undefined>>;

/** The platform's Clarity project id, when it is set and looks like one (letters and digits only). */
export function clarityProjectId(env: Env): string | null {
  const id = env.CLARITY_PROJECT_ID?.trim();
  return id && /^[a-z0-9]{6,20}$/i.test(id) ? id : null;
}

/** Clarity's script, its later scripts and where it sends what it saw. */
export const CLARITY_SOURCES: Record<string, string[]> = {
  'script-src': ['https://www.clarity.ms', 'https://*.clarity.ms'],
  'connect-src': ['https://*.clarity.ms', 'https://c.bing.com'],
  'img-src': ['https://*.clarity.ms', 'https://c.bing.com'],
};
