/**
 * One legal page (privacy policy, terms of use, data processing agreement): a title, the date it was last changed,
 * an opening and numbered sections. The texts live next to each page in `content.ts`; this only lays them out.
 */
export interface LegalSection {
  title: string;
  paragraphs?: string[];
  items?: string[];
}

export interface LegalDoc {
  /** The anchor on the page, so a link can open one document of several (`/terms#users`). */
  id: string;
  lang: 'he' | 'en';
  dir: 'rtl' | 'ltr';
  title: string;
  updated: string;
  intro: string[];
  sections: LegalSection[];
}

export function LegalDocView({ doc }: { doc: LegalDoc }) {
  return (
    <article id={doc.id} lang={doc.lang} dir={doc.dir} className="flex scroll-mt-6 flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">{doc.title}</h1>
        <p className="text-sm text-ink-muted">{doc.updated}</p>
      </header>
      {doc.intro.map((p) => (
        <p key={p} className="leading-relaxed">
          {p}
        </p>
      ))}
      {doc.sections.map((s) => (
        <section key={s.title} className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{s.title}</h2>
          {s.paragraphs?.map((p) => (
            <p key={p} className="leading-relaxed">
              {p}
            </p>
          ))}
          {s.items ? (
            <ul className="flex list-disc flex-col gap-1 ps-5 leading-relaxed">
              {s.items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ))}
    </article>
  );
}

/** The links between the legal pages, at the top of each. */
export function LegalNav({ links }: { links: { href: string; label: string }[] }) {
  return (
    <nav className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm">
      {links.map((l) => (
        <a key={l.href} href={l.href} className="font-medium text-brand-ink hover:underline">
          {l.label}
        </a>
      ))}
    </nav>
  );
}

export const LEGAL_LINKS = [
  { href: '/terms#schools', label: 'תנאי שימוש לעסקים' },
  { href: '/terms#users', label: 'תנאי שימוש למשתמשים' },
  { href: '/privacy', label: 'מדיניות פרטיות' },
  { href: '/dpa', label: 'הסכם עיבוד מידע' },
];
