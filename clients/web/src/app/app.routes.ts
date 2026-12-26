import { Routes } from '@angular/router';
import { DevicesPage } from './pages/devices-page';
import { MorePage } from './pages/more-page';
import { PlaceholderPage } from './pages/placeholder-page';
import { PreferencesPage } from './pages/preferences-page';
import { SecurityPage } from './pages/security-page';
import { PageData } from './core/page-data';

const page = (path: string, data: PageData) => ({ path, component: PlaceholderPage, data });

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'today' },
  page('today', { titleKey: 'nav.today', messageKey: 'today.empty', noticeKey: 'today.noBackup', inspector: true }),
  page('inbox', { titleKey: 'nav.inbox', messageKey: 'inbox.empty', inspector: true }),
  page('library', { titleKey: 'nav.library', messageKey: 'library.empty', inspector: true }),
  { path: 'more', component: MorePage, data: { titleKey: 'nav.more' } satisfies PageData },
  { path: 'more/preferences', component: PreferencesPage, data: { titleKey: 'nav.preferences' } satisfies PageData },
  { path: 'more/security', component: SecurityPage, data: { titleKey: 'nav.security' } satisfies PageData },
  { path: 'more/devices', component: DevicesPage, data: { titleKey: 'nav.devices' } satisfies PageData },
  page('more/review', { titleKey: 'nav.review', messageKey: 'review.empty' }),
  page('more/system', { titleKey: 'nav.system', messageKey: 'system.empty' }),
  page('**', { titleKey: 'notFound.title', messageKey: 'notFound.body' }),
];
