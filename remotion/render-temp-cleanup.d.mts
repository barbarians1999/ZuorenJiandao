export function activeRenderCount(): number;
export function enterActiveRender(): void;
export function leaveActiveRender(): void;
export function sweepStaleRenderTempDirs(options?: {
  tmpRoot?: string;
  maxAgeMs?: number;
  nowMs?: number;
  ignoreActiveGuard?: boolean;
}): Promise<{ skipped: boolean; removed: number; paths: string[] }>;
