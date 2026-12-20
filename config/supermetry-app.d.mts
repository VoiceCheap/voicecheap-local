export interface SupermetryAppBuildConfig {
  diagnostics: { sessionPings: false };
}
export function generatedSupermetryConfig(env?: Record<string, string | undefined>): SupermetryAppBuildConfig;
export function writeSupermetryConfig(env?: Record<string, string | undefined>, path?: string | URL): SupermetryAppBuildConfig;
