import { fileURLToPath } from 'node:url';

/** A database of its own, so a run never touches the development one. */
export const database = 'omnethry_e2e';

const connection = (role: string) => `Host=127.0.0.1;Port=54329;Database=${database};Username=${role}`;

export const hostEnvironment = {
  ASPNETCORE_ENVIRONMENT: 'Development',
  ConnectionStrings__Runtime: connection('omnethry_app'),
  ConnectionStrings__Migrator: connection('omnethry_migrator'),
  // Relative to the host project.
  Web__RootPath: '../../clients/web/dist/web/browser',
  // Where the host would keep its key, so a run writes nothing into the user's profile.
  Data__Directory: fileURLToPath(new URL('.state/host-data', import.meta.url)),
};
