/** Contents of `$VERIGRAPH_DATA_DIR/server.json`, written by the server once it listens. */
export interface ServerFile {
  url: string;
  pid: number;
  instanceId: string;
  startedAt?: string;
}

export const DEFAULT_URLS: readonly string[];

export function dataDir(env?: NodeJS.ProcessEnv): string;

export function serverFilePath(env?: NodeJS.ProcessEnv): string;

export function readServerFile(path: string): ServerFile | null;

export function isPidAlive(pid: number): boolean;

export function fetchInstanceId(base: string, timeoutMs?: number): Promise<string | null>;

export function findRecordedServer(env?: NodeJS.ProcessEnv): Promise<ServerFile | null>;

export function locateServer(options?: { explicitUrl?: string; env?: NodeJS.ProcessEnv }): Promise<string[]>;
