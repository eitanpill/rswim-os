import { describe, expect, it } from 'vitest';
import { decideRoute, hiddenInApp, homePath, surfaceForPath } from './routing';
import type { Session } from './types';

const s = (role: Session['role'], extra: Partial<Session> = {}): Session => ({
  userId: 'u',
  orgId: 'o',
  role,
  permissions: [],
  isPlatformAdmin: false,
  mode: 'dev',
  ...extra,
});

describe('decideRoute', () => {
  it('sends a freediving club to /dive and keeps it out of the swim surfaces', () => {
    const club = (role: Session['role']) => s(role, { vertical: 'freediving' });
    expect(decideRoute('/', club('owner'))).toEqual({ action: 'redirect', to: '/dive' });
    expect(decideRoute('/', club('parent'))).toEqual({ action: 'redirect', to: '/dive' });
    expect(decideRoute('/admin', club('admin'))).toEqual({ action: 'redirect', to: '/dive' });
    expect(decideRoute('/dive/office', club('admin'))).toEqual({ action: 'next' });
    expect(decideRoute('/dive', s('owner', { vertical: 'swim' }))).toEqual({
      action: 'redirect',
      to: '/admin',
    });
  });

  it('lets anyone reach public pages', () => {
    expect(decideRoute('/login', null)).toEqual({ action: 'next' });
    expect(decideRoute('/privacy', null)).toEqual({ action: 'next' });
    expect(decideRoute('/terms', null)).toEqual({ action: 'next' });
    expect(decideRoute('/dpa', null)).toEqual({ action: 'next' });
    expect(decideRoute('/me/account', null)).toEqual({ action: 'next' });
    expect(decideRoute('/me/schools', null)).toMatchObject({ action: 'redirect' });
    expect(decideRoute('/login/phone', null)).toEqual({ action: 'next' });
    expect(decideRoute('/api/health', null)).toEqual({ action: 'next' });
    expect(decideRoute('/api/webhooks/ghl', null)).toEqual({ action: 'next' });
    expect(decideRoute('/join/eilat-deep-blue', null)).toEqual({ action: 'next' });
    expect(decideRoute('/i/AbCdEf0123456789_-xyzAbCd', null)).toEqual({ action: 'next' });
    expect(decideRoute('/joined', null)).toMatchObject({ action: 'redirect' });
    // The landing page and sign-up are for visitors; "/" still sends a signed-in user home.
    expect(decideRoute('/', null)).toEqual({ action: 'next' });
    expect(decideRoute('/.well-known/assetlinks.json', null)).toEqual({ action: 'next' });
    expect(decideRoute('/signup', null)).toEqual({ action: 'next' });
    expect(decideRoute('/call', null)).toEqual({ action: 'next' });
    expect(decideRoute('/signupx', null)).toMatchObject({ action: 'redirect' });
  });

  it('sends anonymous users to login with a return path', () => {
    expect(decideRoute('/admin/families', null)).toEqual({
      action: 'redirect',
      to: '/login?next=%2Fadmin%2Ffamilies',
    });
  });

  it('opens the store app on sign-in, not on the marketing page', () => {
    expect(decideRoute('/', null, { nativeApp: true })).toEqual({
      action: 'redirect',
      to: '/login',
    });
    expect(decideRoute('/', s('parent'), { nativeApp: true })).toEqual({
      action: 'redirect',
      to: '/parent',
    });
  });

  it('sends "/" to the role home', () => {
    expect(decideRoute('/', s('owner'))).toEqual({ action: 'redirect', to: '/admin' });
    expect(decideRoute('/', s('instructor'))).toEqual({ action: 'redirect', to: '/instructor' });
    expect(decideRoute('/', s('parent'))).toEqual({ action: 'redirect', to: '/parent' });
    expect(decideRoute('/', s('escort'))).toEqual({ action: 'redirect', to: '/transport' });
    expect(decideRoute('/', s('accountant'))).toEqual({ action: 'redirect', to: '/accountant' });
  });

  it('keeps each role inside its surfaces', () => {
    expect(decideRoute('/admin', s('parent'))).toEqual({ action: 'redirect', to: '/parent' });
    expect(decideRoute('/admin', s('instructor'))).toEqual({
      action: 'redirect',
      to: '/instructor',
    });
    expect(decideRoute('/parent', s('owner'))).toEqual({ action: 'redirect', to: '/admin' });
    expect(decideRoute('/instructor', s('admin'))).toEqual({ action: 'next' }); // Asaf teaches too
    expect(decideRoute('/accountant', s('admin'))).toEqual({ action: 'redirect', to: '/admin' });
  });

  it('reserves /platform for platform admins', () => {
    expect(decideRoute('/platform', s('owner'))).toEqual({ action: 'redirect', to: '/admin' });
    expect(decideRoute('/platform', s(null, { isPlatformAdmin: true }))).toEqual({
      action: 'next',
    });
    expect(decideRoute('/', s(null, { isPlatformAdmin: true }))).toEqual({
      action: 'redirect',
      to: '/platform',
    });
  });

  it('handles users without a membership and unknown paths', () => {
    expect(homePath(s(null))).toBe('/start');
    expect(homePath(s('institution_contact'))).toBe('/login?error=no_membership');
    expect(decideRoute('/admin', s(null))).toEqual({ action: 'redirect', to: '/start' });
    expect(decideRoute('/start', s(null))).toEqual({ action: 'next' });
    expect(decideRoute('/onboarding', s(null))).toEqual({ action: 'next' });
    expect(decideRoute('/me/schools', s('parent'))).toEqual({ action: 'next' });
    expect(decideRoute('/me/schools', null)).toEqual({
      action: 'redirect',
      to: '/login?next=%2Fme%2Fschools',
    });
    expect(decideRoute('/some/other', s('parent'))).toEqual({ action: 'next' });
  });

  it('does not confuse prefixes', () => {
    expect(surfaceForPath('/administrator')).toBeNull();
    expect(surfaceForPath('/admin/x')).toBe('admin');
  });
});

describe('the store app (stage 8: no subscription sold or shown in the app)', () => {
  const app = { nativeApp: true };
  it('keeps the subscription screens out of the app', () => {
    for (const p of ['/signup', '/onboarding', '/billing/card', '/admin/plan', '/dive/plan'])
      expect(hiddenInApp(p)).toBe(true);
    expect(hiddenInApp('/admin/onboarding')).toBe(false);
    expect(hiddenInApp('/admin/planner')).toBe(false);
    expect(decideRoute('/signup', null, app)).toEqual({ action: 'redirect', to: '/login' });
    expect(decideRoute('/admin/plan', s('owner'), app)).toEqual({
      action: 'redirect',
      to: '/admin',
    });
    expect(decideRoute('/dive/plan', s('owner', { vertical: 'freediving' }), app)).toEqual({
      action: 'redirect',
      to: '/dive',
    });
    expect(decideRoute('/billing/card', s('owner'), app)).toEqual({
      action: 'redirect',
      to: '/admin',
    });
  });
  it('leaves the browser alone', () => {
    expect(decideRoute('/signup', null)).toEqual({ action: 'next' });
    expect(decideRoute('/admin/plan', s('owner'))).toEqual({ action: 'next' });
  });
});
