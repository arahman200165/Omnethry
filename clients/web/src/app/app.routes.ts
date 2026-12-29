import { Routes } from '@angular/router';
import { PlaceholderPage } from './pages/placeholder-page';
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
  {
    path: 'today',
    loadComponent: () => import('./pages/today-page').then((module) => module.TodayPage),
    data: { titleKey: 'nav.today', inspector: true, paneOnDemand: true } satisfies PageData,
  },
  records('inbox', 'nav.inbox', 'inbox'),
  records('inbox/deferred', 'nav.inbox', 'deferred'),
  records('library', 'nav.library', 'active'),
  {
    path: 'library/tasks',
    loadComponent: () => import('./pages/tasks-page').then((module) => module.TasksPage),
    data: { titleKey: 'library.tasks', inspector: true } satisfies PageData,
  },
  {
    path: 'library/projects',
    loadComponent: () => import('./pages/projects-page').then((module) => module.ProjectsPage),
    data: { titleKey: 'library.projects', inspector: true } satisfies PageData,
  },
  {
    path: 'library/projects/:id',
    loadComponent: () => import('./pages/project-page').then((module) => module.ProjectPage),
    data: { titleKey: 'library.projects', inspector: true } satisfies PageData,
  },
  {
    path: 'library/search',
    loadComponent: () => import('./pages/search-page').then((module) => module.SearchView),
    data: { titleKey: 'nav.library', inspector: true } satisfies PageData,
  },
  {
    path: 'library/views/:id',
    loadComponent: () => import('./pages/search-page').then((module) => module.SearchView),
    data: { titleKey: 'nav.library', inspector: true } satisfies PageData,
  },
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
  {
    path: 'more',
    loadComponent: () => import('./pages/more-page').then((module) => module.MorePage),
    data: { titleKey: 'nav.more' } satisfies PageData,
  },
  {
    path: 'more/preferences',
    loadComponent: () => import('./pages/preferences-page').then((module) => module.PreferencesPage),
    data: { titleKey: 'nav.preferences' } satisfies PageData,
  },
  {
    path: 'more/security',
    loadComponent: () => import('./pages/security-page').then((module) => module.SecurityPage),
    data: { titleKey: 'nav.security' } satisfies PageData,
  },
  {
    path: 'more/devices',
    loadComponent: () => import('./pages/devices-page').then((module) => module.DevicesPage),
    data: { titleKey: 'nav.devices' } satisfies PageData,
  },
  {
    path: 'more/files',
    loadComponent: () => import('./pages/files-page').then((module) => module.FilesPage),
    data: { titleKey: 'files.title', inspector: true } satisfies PageData,
  },
  page('more/review', { titleKey: 'nav.review', messageKey: 'review.empty' }),
  {
    path: 'more/system',
    loadComponent: () => import('./pages/system-page').then((module) => module.SystemPage),
    data: { titleKey: 'nav.system' } satisfies PageData,
  },
  {
    path: 'more/activity',
    loadComponent: () => import('./pages/activity-page').then((module) => module.ActivityPage),
    data: { titleKey: 'nav.activity', inspector: true } satisfies PageData,
  },
  {
    path: 'more/shortcuts',
    loadComponent: () => import('./pages/shortcuts-page').then((module) => module.ShortcutsPage),
    data: { titleKey: 'nav.shortcuts' } satisfies PageData,
  },
  page('**', { titleKey: 'notFound.title', messageKey: 'notFound.body' }),
];
