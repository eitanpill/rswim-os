'use client';

import { startTransition, useActionState, useEffect, useRef, useState } from 'react';
import { Button, cn } from '@rswim/ui';
import { initialFormState, type FormState } from '@/lib/form-state';

type Config = { mode: 'meta'; appId: string; configId: string } | { mode: 'fake' };

import type { SignupLabels } from './signup-labels';

interface FbLoginResponse {
  authResponse?: { code?: string } | null;
}
interface Fb {
  init(opts: Record<string, unknown>): void;
  login(cb: (r: FbLoginResponse) => void, opts: Record<string, unknown>): void;
}
declare global {
  interface Window {
    FB?: Fb;
    fbAsyncInit?: () => void;
  }
}

const SDK_ID = 'facebook-jssdk';
const GRAPH_VERSION = 'v23.0';

let sdk: Promise<Fb> | null = null;

/**
 * Loads Meta's JavaScript SDK once and initialises it with the platform's app. Every call shares the one load, so a
 * script the browser refused (a blocker, the page's content policy) fails each later click too instead of leaving the
 * button waiting; a failed load is tried again on the next click.
 */
function loadSdk(appId: string): Promise<Fb> {
  sdk ??= startSdk(appId).catch((e: unknown) => {
    sdk = null;
    document.getElementById(SDK_ID)?.remove();
    throw e;
  });
  return sdk;
}

function startSdk(appId: string): Promise<Fb> {
  return new Promise((resolve, reject) => {
    if (window.FB) return resolve(window.FB);
    window.fbAsyncInit = () => {
      const fb = window.FB;
      if (!fb) return reject(new Error('sdk'));
      fb.init({ appId, autoLogAppEvents: true, xfbml: false, version: GRAPH_VERSION });
      resolve(fb);
    };
    const s = document.createElement('script');
    s.id = SDK_ID;
    s.async = true;
    s.defer = true;
    s.crossOrigin = 'anonymous';
    s.src = 'https://connect.facebook.net/en_US/sdk.js';
    s.onerror = () => reject(new Error('sdk'));
    document.body.appendChild(s);
  });
}

/** A ten-digit id for the fake flow (each number id is unique across the platform). */
const fakeId = (lead: string) => lead + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');

/**
 * The one button: Meta's Embedded Signup opens in a popup, the owner picks or creates the business's WhatsApp account
 * and number there, and the page sends the code and the ids to the server. `coexistence` keeps the number on the
 * WhatsApp Business phone app as well (Meta's business app onboarding).
 */
export function WhatsAppSignupButton({
  config,
  action,
  labels,
}: {
  config: Config;
  action: (state: FormState, fd: FormData) => Promise<FormState>;
  labels: SignupLabels;
}) {
  const t = (key: keyof SignupLabels) => labels[key];
  const [state, formAction, pending] = useActionState(action, initialFormState);
  const [opening, setOpening] = useState<null | boolean>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const ids = useRef<{ phoneNumberId: string; businessAccountId: string } | null>(null);

  useEffect(() => {
    if (config.mode !== 'meta') return;
    loadSdk(config.appId).catch(() => setProblem(t('sdkFailed')));
    const onMessage = (event: MessageEvent) => {
      if (!/(^|\.)facebook\.com$/.test(new URL(event.origin).hostname)) return;
      let data: unknown = event.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      const d = data as {
        type?: string;
        event?: string;
        data?: { phone_number_id?: string; waba_id?: string; error_message?: string };
      };
      if (d?.type !== 'WA_EMBEDDED_SIGNUP') return;
      if (d.event?.startsWith('FINISH') && d.data?.phone_number_id && d.data.waba_id)
        ids.current = { phoneNumberId: d.data.phone_number_id, businessAccountId: d.data.waba_id };
      else if (d.event === 'CANCEL') setProblem(t('cancelled'));
      else if (d.event === 'ERROR') setProblem(t('metaError'));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [config, labels]);

  const send = (code: string, coexistence: boolean) => {
    const found = ids.current;
    if (!found) return setProblem(t('noNumber'));
    const fd = new FormData();
    fd.set('code', code);
    fd.set('phoneNumberId', found.phoneNumberId);
    fd.set('businessAccountId', found.businessAccountId);
    fd.set('coexistence', coexistence ? 'true' : 'false');
    startTransition(() => formAction(fd));
  };

  const open = async (coexistence: boolean) => {
    setProblem(null);
    setOpening(coexistence);
    if (config.mode === 'fake') {
      ids.current = { phoneNumberId: fakeId('9'), businessAccountId: fakeId('8') };
      setOpening(null);
      return send(`fake-${Date.now()}`, coexistence);
    }
    try {
      const fb = await loadSdk(config.appId);
      fb.login(
        (r) => {
          setOpening(null);
          const code = r.authResponse?.code;
          // Meta's message with the ids may arrive just after the code: wait a moment for it.
          if (code) setTimeout(() => send(code, coexistence), ids.current ? 0 : 800);
          else setProblem((p) => p ?? t('cancelled'));
        },
        {
          config_id: config.configId,
          response_type: 'code',
          override_default_response_type: true,
          extras: {
            setup: {},
            sessionInfoVersion: '3',
            ...(coexistence ? { featureType: 'whatsapp_business_app_onboarding' } : {}),
          },
        },
      );
    } catch {
      setOpening(null);
      setProblem(t('sdkFailed'));
    }
  };

  const busy = pending || opening !== null;
  const message = problem ?? state.message;
  return (
    <div className="flex flex-col gap-3" data-testid="whatsapp-signup">
      {message ? (
        <p
          role={!problem && state.ok ? 'status' : 'alert'}
          className={cn(
            'rounded-xl px-3 py-2 text-sm',
            !problem && state.ok ? 'bg-ok/10 text-ok-ink' : 'bg-danger/10 text-danger-ink',
          )}
          data-testid="whatsapp-signup-message"
        >
          {message}
        </p>
      ) : null}
      <Button
        type="button"
        size="lg"
        disabled={busy}
        onClick={() => void open(false)}
        data-testid="whatsapp-signup-button"
      >
        {busy && opening === false ? t('opening') : t('button')}
      </Button>
      <Button
        type="button"
        variant="secondary"
        disabled={busy}
        onClick={() => void open(true)}
        data-testid="whatsapp-signup-coexistence"
      >
        {busy && opening === true ? t('opening') : t('coexistenceButton')}
      </Button>
      <p className="text-xs text-ink-muted">{t('coexistenceHint')}</p>
    </div>
  );
}
