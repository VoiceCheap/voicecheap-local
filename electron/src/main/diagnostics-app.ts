/** Never read installed intake credentials or resolve environment overrides in Local. */
export function diagnosticAppDestination(_env: NodeJS.ProcessEnv, _generated?: unknown): null {
  return null;
}
