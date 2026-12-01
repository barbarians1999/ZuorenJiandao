export interface DesktopHeadlessFrameRequest {
  projectId?: string;
  projectFile?: string;
  latest?: boolean;
  timelineId?: string;
  frames?: number[];
  seconds?: number[];
  fromSeconds?: number;
  toSeconds?: number;
  count?: number;
  format?: 'png' | 'jpg' | 'jpeg';
  fullResolution?: boolean;
  grid?: boolean;
  outputDir?: string;
}

export type DesktopHeadlessCliMode =
  | { mode: 'none' }
  | { mode: 'background' }
  | { mode: 'render-frames'; request: DesktopHeadlessFrameRequest };

function parseNumList(raw: string): number[] {
  return raw
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n));
}

export function parseDesktopHeadlessCli(argv: readonly string[]): DesktopHeadlessCliMode {
  const renderFrames = argv.includes('--render-frames');
  const background = argv.includes('--background') || argv.includes('--headless-server');
  if (!renderFrames) {
    return background ? { mode: 'background' } : { mode: 'none' };
  }
  const req: DesktopHeadlessFrameRequest = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = (): string | undefined => {
      const val = argv[i + 1];
      if (!val || val.startsWith('--')) return undefined;
      i += 1;
      return val;
    };
    if (arg === '--project') req.projectId = next();
    else if (arg === '--file') req.projectFile = next();
    else if (arg === '--timeline') req.timelineId = next();
    else if (arg === '--latest') req.latest = true;
    else if (arg === '--seconds') {
      const v = next();
      if (v) req.seconds = parseNumList(v);
    } else if (arg === '--frames') {
      const v = next();
      if (v) req.frames = parseNumList(v);
    } else if (arg === '--from') {
      const v = Number(next());
      if (Number.isFinite(v)) req.fromSeconds = v;
    } else if (arg === '--to') {
      const v = Number(next());
      if (Number.isFinite(v)) req.toSeconds = v;
    } else if (arg === '--count') {
      const v = Number(next());
      if (Number.isFinite(v)) req.count = v;
    } else if (arg === '--format') {
      const v = next();
      if (v === 'png' || v === 'jpg' || v === 'jpeg') req.format = v;
    } else if (arg === '--out') {
      req.outputDir = next();
    } else if (arg === '--thumb') {
      req.fullResolution = false;
    } else if (arg === '--grid') {
      req.grid = true;
    }
  }
  return { mode: 'render-frames', request: req };
}
