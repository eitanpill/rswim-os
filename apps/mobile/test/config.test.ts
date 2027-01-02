import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import config from '../capacitor.config';

const file = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('the app shell', () => {
  it('loads the live site over https and tells it that it is the app', () => {
    expect(config.server?.url).toMatch(/^https:\/\/[^/]+$/);
    expect(config.appendUserAgent).toMatch(/^AquaSwimApp\//);
    expect(config.appId).toBe('il.co.aquaswim.app');
  });

  it('tells the site it can take push only where it can (iPhone always, Android with Firebase)', () => {
    expect(config.ios?.appendUserAgent).toBe('AquaSwimApp/1 AquaPush/1');
    const android = existsSync(new URL('../android/app/google-services.json', import.meta.url));
    expect(config.android?.appendUserAgent).toBe(
      android ? 'AquaSwimApp/1 AquaPush/1' : 'AquaSwimApp/1',
    );
    expect(file('ios/App/App/App.entitlements')).toContain('<key>aps-environment</key>');
    expect(file('ios/App/App/AppDelegate.swift')).toContain(
      'capacitorDidRegisterForRemoteNotifications',
    );
  });

  it('has its own no-connection screen', () => {
    expect(config.server?.errorPath).toBe('offline.html');
    expect(existsSync(new URL(`../www/${config.server?.errorPath}`, import.meta.url))).toBe(true);
  });

  it('keeps only our own pages inside the app', () => {
    // Any other site, a payment page included, opens in the phone's browser, away from the app's native side.
    expect(config.server?.allowNavigation).toEqual(['aqua-swim.co.il', '*.aqua-swim.co.il']);
  });

  it('opens the same link hosts on iPhone and Android', () => {
    // Only hosts that serve our /.well-known files: a wildcard is checked against the bare aqua-swim.co.il,
    // which is not this site, so Google Play reports it as a failing link.
    const hosts = ['app.aqua-swim.co.il', 'staging.aqua-swim.co.il'];
    const ios = file('ios/App/App/App.entitlements');
    const android = file('android/app/src/main/AndroidManifest.xml');
    for (const h of hosts) {
      expect(ios).toContain(`applinks:${h}`);
      expect(android).toContain(`android:host="${h}"`);
    }
    expect(ios).not.toContain('applinks:*.');
    expect(android).not.toContain('android:host="*.');
  });

  it('explains every phone permission it asks for', () => {
    const plist = file('ios/App/App/Info.plist');
    for (const key of ['NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription']) {
      expect(plist).toContain(key);
    }
  });

  it('targets the Android version Google Play requires of new apps (API 36)', () => {
    expect(file('android/variables.gradle')).toMatch(/targetSdkVersion = 3[6-9]/);
  });
});
