export const JITPACK_ONLY_GROUPS: string[];
export const INIT_SCRIPT_NAME: string;
export function jitpackOnlyInitScript(groups?: string[]): string;
export function routeJitpackLibraries(options?: {
  env?: Record<string, string | undefined>;
  home?: string;
  log?: (message: string) => void;
}): { written: boolean; reason?: string; file?: string };
