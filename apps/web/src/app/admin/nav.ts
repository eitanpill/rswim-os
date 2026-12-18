import { getTranslations } from 'next-intl/server';
import { icons } from '@/components/icons';
import type { NavSpec } from '@/components/nav-bar';

export async function adminNav(): Promise<NavSpec[]> {
  const t = await getTranslations('admin.nav');
  return [
    { href: '/admin', label: t('today'), icon: icons.today, exact: true },
    { href: '/admin/families', label: t('families'), icon: icons.families },
    { href: '/admin/messages', label: t('messages'), icon: icons.chat },
    { href: '/admin/money', label: t('money'), icon: icons.money },
    { href: '/admin/more', label: t('more'), icon: icons.more },
  ];
}
