import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { securityHeaders } from './src/lib/security-headers';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const config: NextConfig = {
  transpilePackages: [
    '@rswim/ui',
    '@rswim/contracts',
    '@rswim/money',
    '@rswim/calendar',
    '@rswim/db',
    '@rswim/domain-attendance',
    '@rswim/domain-core',
    '@rswim/domain-crm',
    '@rswim/domain-dive',
    '@rswim/domain-enrollment',
    '@rswim/domain-imports',
    '@rswim/domain-people',
    '@rswim/domain-scheduling',
    '@rswim/domain-settings',
    '@rswim/domain-staff',
    '@rswim/domain-venues',
    '@rswim/integrations',
  ],
  serverExternalPackages: ['pg'],
  // A form may carry a file of up to 4 MB (UPLOAD_MAX_BYTES in @rswim/contracts); the default limit for a server
  // action is 1 MB. A little above the file limit, so a file just over it still gets the app's own message.
  experimental: { serverActions: { bodySizeLimit: '5mb' } },
  poweredByHeader: false,
  // The floating dev badge sits on top of demo screenshots; dev errors still show.
  devIndicators: false,
  typedRoutes: false,
  // Lint runs as its own CI step with the shared config.
  eslint: { ignoreDuringBuilds: true },
  // On every path, files included. Worked out once, when the app is built.
  headers: async () => [{ source: '/:path*', headers: securityHeaders(process.env) }],
};

export default withNextIntl(config);
