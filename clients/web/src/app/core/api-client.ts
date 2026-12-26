import { InjectionToken } from '@angular/core';
import { ApiClient, createApiClient } from '@omnethry/contracts';

/** Same origin as the page, so no base address is configured. */
export const API_CLIENT = new InjectionToken<ApiClient>('API_CLIENT', {
  providedIn: 'root',
  factory: () => createApiClient(),
});
