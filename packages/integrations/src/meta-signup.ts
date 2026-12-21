/**
 * Meta's Embedded Signup, the server's half: the page hands over a code that lives 30 seconds, and the platform's Meta
 * app (as a Tech Provider) exchanges it for the business's own token (a business integration system user token,
 * scoped to that business's WhatsApp account). Only the server calls this: it needs the app secret.
 */
import { MetaApiError } from './messaging';

export interface MetaSignup {
  /** The business's token for the code Embedded Signup returned. */
  exchange(code: string): Promise<string>;
  /**
   * Whether the number is one of this WhatsApp business account's, as Meta answers with the business's own token. The
   * page names the number and the account; only Meta's answer ties them to the token the code gave.
   */
  ownsNumber(token: string, businessAccountId: string, phoneNumberId: string): Promise<boolean>;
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

  /** GET /<waba id>/phone_numbers with the business's token: the number must be among them. */
  async ownsNumber(
    token: string,
    businessAccountId: string,
    phoneNumberId: string,
  ): Promise<boolean> {
    if (!/^\d{6,20}$/.test(businessAccountId) || !/^\d{6,20}$/.test(phoneNumberId)) return false;
    let next: string | null = (() => {
      const url = new URL(
        `${this.opts.baseUrl ?? 'https://graph.facebook.com'}/${this.opts.apiVersion ?? 'v23.0'}/${businessAccountId}/phone_numbers`,
      );
      url.searchParams.set('fields', 'id');
      url.searchParams.set('limit', '100');
      return url.toString();
    })();
    for (let page = 0; next && page < 10; page++) {
      const res = await this.fetchImpl(next, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return false;
      const body = (await res.json().catch(() => null)) as {
        data?: { id?: unknown }[];
        paging?: { next?: unknown };
      } | null;
      if (body?.data?.some((n) => String(n.id) === phoneNumberId)) return true;
      const more = body?.paging?.next;
      next =
        typeof more === 'string' && more.startsWith('https://graph.facebook.com/') ? more : null;
    }
    return false;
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

  /** The fake's numbers are every number except those starting with 1 (another business's, for tests). */
  async ownsNumber(
    _token: string,
    _businessAccountId: string,
    phoneNumberId: string,
  ): Promise<boolean> {
    return !phoneNumberId.startsWith('1');
  }
}
