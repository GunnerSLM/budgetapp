import type { DownloadFileResult } from '../lib/api';
import { createDemoEngine, type DemoEngine } from './engine';

let singleton: DemoEngine | null = null;

function getDemoEngine(): DemoEngine {
  if (!singleton) {
    singleton = createDemoEngine();
  }
  return singleton;
}

export function demoRequest<T>(apiPath: string, init?: RequestInit): Promise<T> {
  return getDemoEngine().request<T>(apiPath, init);
}

export function demoDownloadFile(
  apiPath: string,
  fallbackFilename: string,
): Promise<DownloadFileResult> {
  return getDemoEngine().downloadFile(apiPath, fallbackFilename);
}

export function resetDemoState(): void {
  getDemoEngine().reset();
}
