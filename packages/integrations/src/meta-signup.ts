/**
 * Meta's Embedded Signup, the server's half: the page hands over a code that lives 30 seconds, and the platform's Meta
 * app (as a Tech Provider) exchanges it for the business's own token (a business integration system user token,
 * scoped to that business's WhatsApp account). Only the server calls this: it needs the app secret.
 */
import { MetaApiError } from './messaging';

export interface MetaSignup {
  /** The business's token for the code Embedded Signup returned. */
  exchange(code: string): Promise<string>;
}

export interface MetaSignupOptions {
  appId: string;
  appSecret: string;
  apiVersion?: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}

/** GET /oauth/access_token with the app's id and secret and the code (Meta's docs, 2026-12). */
export class MetaGraphSignup implements MetaSignup {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: MetaSignupOptions) {
    this.fetchImpl = opts.fetch ?? fetch;
  }

  async exchange(code: string): Promise<string> {
    const url = new URL(
      `${this.opts.baseUrl ?? 'https://graph.facebook.com'}/${this.opts.apiVersion ?? 'v23.0'}/oauth/access_token`,
    );
    url.searchParams.set('client_id', this.opts.appId);
    url.searchParams.set('client_secret', this.opts.appSecret);
    url.searchParams.set('code', code);
    const res = await this.fetchImpl(url, { method: 'GET' });
    const text = await res.text();
    if (!res.ok) throw new MetaApiError(res.status, text);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new MetaApiError(res.status, text);
    }
    const token = (body as { access_token?: unknown }).access_token;
    if (typeof token !== 'string' || token.length < 20) throw new MetaApiError(200, text);
    return token;
  }
}

/** For demos and tests: any code is a token, a code containing "fail" is refused the way Meta refuses an old one. */
export class FakeMetaSignup implements MetaSignup {
  readonly exchanged: string[] = [];

  async exchange(code: string): Promise<string> {
    if (code.includes('fail'))
      throw new MetaApiError(
        400,
        '{"error":{"message":"This authorization code has expired.","code":100}}',
      );
    this.exchanged.push(code);
    return `fake-business-token-${code}`.padEnd(24, '0');
  }
}
