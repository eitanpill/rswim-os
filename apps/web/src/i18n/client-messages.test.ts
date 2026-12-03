import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import he from '../../messages/he.json';
import { CLIENT_NAMESPACES, clientMessages } from './client-messages';

const ROOTS = [join(__dirname, '..'), join(__dirname, '../../../../packages')];

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) yield p;
  }
}

describe('messages in the browser', () => {
  it('carry every namespace a component reads with useTranslations', () => {
    const used = new Set<string>();
    for (const root of ROOTS) {
      for (const file of sources(root)) {
        for (const m of readFileSync(file, 'utf8').matchAll(/useTranslations\(([^)]*)\)/g)) {
          const arg = m[1]!.trim();
          const ns = /^['"]([^'"]+)['"]$/.exec(arg)?.[1];
          // A namespace the scan cannot read would slip past this check.
          expect(ns, `${file}: useTranslations(${arg})`).toBeTruthy();
          used.add(ns!.split('.')[0]!);
        }
      }
    }
    expect(
      [...used].filter((ns) => !(CLIENT_NAMESPACES as readonly string[]).includes(ns)),
    ).toEqual([]);
  });

  it('leave the rest of the catalogue on the server', () => {
    const picked = clientMessages(he);
    expect(Object.keys(picked).sort()).toEqual([...CLIENT_NAMESPACES].sort());
    expect(JSON.stringify(picked).length).toBeLessThan(JSON.stringify(he).length / 3);
  });
});
