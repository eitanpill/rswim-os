import { describe, expect, it } from 'vitest';
import { UPLOAD_MAX_BYTES } from '@rswim/contracts';
import en from '../../messages/en.json';
import he from '../../messages/he.json';

const keys = (o: object, prefix = ''): string[] =>
  Object.entries(o)
    .flatMap(([k, v]) =>
      v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
    )
    .sort();

describe('message catalogs', () => {
  it('has the same keys in Hebrew and English', () => {
    expect(keys(en)).toEqual(keys(he));
  });
  it('has no empty Hebrew strings', () => {
    const flat = (o: object): string[] =>
      Object.values(o).flatMap((v) => (typeof v === 'string' ? [v] : flat(v)));
    expect(flat(he).filter((s) => s.trim() === '')).toEqual([]);
  });
  it('states the real upload limit wherever a text names one', () => {
    const limit = `${UPLOAD_MAX_BYTES / (1024 * 1024)}MB`;
    for (const catalog of [he, en]) {
      const texts = [
        catalog.dive.errors.uploadTooBig,
        catalog.dive.forms.uploadHint,
        catalog.dive.certs.photoHint,
        catalog.imports.errors.tooLarge,
        catalog.imports.upload.fileHint,
      ];
      for (const text of texts) expect(text).toContain(limit);
      // And nowhere else a size that the limit does not back.
      const flat = (o: object): string[] =>
        Object.values(o).flatMap((v) => (typeof v === 'string' ? [v] : flat(v)));
      expect(flat(catalog).filter((s) => /\d ?MB/.test(s) && !s.includes(limit))).toEqual([]);
    }
  });
});
