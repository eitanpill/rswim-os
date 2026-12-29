import Script from 'next/script';
import { clarityProjectId } from '@/lib/clarity';

/**
 * Microsoft Clarity (Pit 2026-12-28, for the Meta campaign): how visitors move on the public sales page and the
 * sign-up form, where they stop and where they leave. Only on those signed-out pages, never on a signed-in screen
 * (those hold families' and children's data). Clarity masks what is typed in a field. Off until the platform sets
 * `CLARITY_PROJECT_ID`; the content policy opens Clarity's hosts on the same variable (`lib/security-headers.ts`).
 */
export function Clarity() {
  const id = clarityProjectId(process.env);
  if (!id) return null;
  return (
    <Script id="clarity-tag" strategy="afterInteractive">
      {`(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script",${JSON.stringify(id)});`}
    </Script>
  );
}
