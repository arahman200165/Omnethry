import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { appConfig } from './app/app.config';

// Layout check for right-to-left languages before any ships: append ?dir=rtl to any address.
if (new URLSearchParams(location.search).get('dir') === 'rtl') {
  document.documentElement.dir = 'rtl';
}

bootstrapApplication(App, appConfig).catch((error: unknown) => console.error(error));
