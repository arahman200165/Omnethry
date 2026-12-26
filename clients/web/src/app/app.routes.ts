import { Routes } from '@angular/router';
import { MorePage } from './pages/more-page';
import { PlaceholderPage } from './pages/placeholder-page';
import { PreferencesPage } from './pages/preferences-page';
import { SecurityPage } from './pages/security-page';
import { ListName } from './core/records';
import { PageData } from './core/page-data';

const page = (path: string, data: PageData) => ({ path, component: PlaceholderPage, data });

const records = (path: string, titleKey: PageData['titleKey'], list: ListName) => ({
  path,
  // Loaded when first opened, so that signing in does not wait for it.
  loadComponent: () => import('./pages/records-page').then((module) => module.RecordsPage),
  data: { titleKey, inspector: true, list } satisfies PageData & { list: ListName },
});

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'today' },
  page('today', { titleKey: 'nav.today', messageKey: 'today.empty', noticeKey: 'today.noBackup', inspector: true }),
  records('inbox', 'nav.inbox', 'inbox'),
  records('inbox/deferred', 'nav.inbox', 'deferred'),
  records('library', 'nav.library', 'active'),
  records('library/archived', 'nav.library', 'archived'),
  records('library/trash', 'nav.library', 'trash'),
  // The note editor and its Markdown reader load only when a note is opened.
  {
    path: 'notes/new',
    loadComponent: () => import('./pages/note-page').then((module) => module.NotePage),
    data: { titleKey: 'record.kind.note' } satisfies PageData,
  },
  {
    path: 'notes/:id',
    loadComponent: () => import('./pages/note-page').then((module) => module.NotePage),
    data: { titleKey: 'record.kind.note' } satisfies PageData,
  },
  {
    path: 'more/tags',
    loadComponent: () => import('./pages/tags-page').then((module) => module.TagsPage),
    data: { titleKey: 'nav.tags' } satisfies PageData,
  },
  { path: 'more', component: MorePage, data: { titleKey: 'nav.more' } satisfies PageData },
  { path: 'more/preferences', component: PreferencesPage, data: { titleKey: 'nav.preferences' } satisfies PageData },
  { path: 'more/security', component: SecurityPage, data: { titleKey: 'nav.security' } satisfies PageData },
  {
    path: 'more/devices',
    loadComponent: () => import('./pages/devices-page').then((module) => module.DevicesPage),
    data: { titleKey: 'nav.devices' } satisfies PageData,
  },
  page('more/review', { titleKey: 'nav.review', messageKey: 'review.empty' }),
  page('more/system', { titleKey: 'nav.system', messageKey: 'system.empty' }),
  page('**', { titleKey: 'notFound.title', messageKey: 'notFound.body' }),
];
