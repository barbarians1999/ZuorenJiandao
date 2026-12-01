// ffprobe JSON → the compact media summary the agent and the import routes work with.
// Pure and total (never throws on malformed input) so it can run in the browser tool,
// in the server import route, and in offline verifies alike.

export interface ProbeResult {
  durationSeconds?: number;
  width?: number;
  height?: number;
  fps?: number;
  hasAudioTrack: boolean;
  hasVideoTrack: boolean;
  videoCodec?: string;
  audioCodec?: string;
  /** Explicit planning risks derived from probed metadata; empty means none detected by these checks. */
  qualityRisks: string[];
}

/** Parse an ffprobe rational frame rate such as "30/1" or "30000/1001". */
function parseFrameRate(...candidates: unknown[]): number | undefined {
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !raw.includes('/')) continue;
    const [num, den] = raw.split('/').map(Number);
    if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0 || num <= 0) continue;
    return Math.round((num / den) * 100) / 100;
  }
  return undefined;
}

/** Rotation in degrees [0, 360) from stream metadata or display matrix side-data. */
function rotationOfVideoStream(video: Record<string, unknown> | undefined): number {
  if (!video) return 0;
  const normalize = (value: unknown): number | null => {
    const num = Number(value);
    if (!Number.isFinite(num) || num === 0) return null;
    return ((Math.round(num) % 360) + 360) % 360;
  };
  const direct = normalize(video.rotation);
  if (direct !== null && direct !== 0) return direct;
  const tags = video.tags;
  if (tags && typeof tags === 'object' && !Array.isArray(tags)) {
    const tagRot = normalize((tags as Record<string, unknown>).rotate);
    if (tagRot !== null && tagRot !== 0) return tagRot;
  }
  const sideData = video.side_data_list;
  if (Array.isArray(sideData)) {
    for (const entry of sideData) {
      if (!entry || typeof entry !== 'object') continue;
      const sideRot = normalize((entry as Record<string, unknown>).rotation);
      if (sideRot !== null && sideRot !== 0) return sideRot;
    }
  }
  return 0;
}

/** Normalize an `ffprobe -print_format json -show_streams -show_format` object.
 *  Pure + total (never throws on malformed input) so it's unit-testable offline. */
export function parseProbe(json: unknown): ProbeResult {
  const data = (json ?? {}) as { streams?: unknown[]; format?: { duration?: unknown } };
  const streams = Array.isArray(data.streams) ? (data.streams as Record<string, unknown>[]) : [];
  const audio = streams.find((s) => s?.codec_type === 'audio');
  const video = streams.find((s) => s?.codec_type === 'video');
  const durRaw = data.format?.duration ?? video?.duration ?? audio?.duration;
  const duration = Number(durRaw);
  const codedWidth = typeof video?.width === 'number' ? video.width : undefined;
  const codedHeight = typeof video?.height === 'number' ? video.height : undefined;
  const rotation = rotationOfVideoStream(video);
  const swapped = (rotation === 90 || rotation === 270) && codedWidth !== undefined && codedHeight !== undefined;
  const width = swapped ? codedHeight : codedWidth;
  const height = swapped ? codedWidth : codedHeight;
  const averageFps = parseFrameRate(video?.avg_frame_rate);
  const nominalFps = parseFrameRate(video?.r_frame_rate);
  const fps = averageFps ?? nominalFps;
  const qualityRisks: string[] = [];
  if (width !== undefined && height !== undefined && (width < 720 || height < 480)) {
    qualityRisks.push(`low_resolution: ${width}x${height}; enlargement may look soft`);
  }
  if (audio && audio.channels === 1) {
    qualityRisks.push('mono_audio: stereo delivery may need deliberate channel treatment');
  }
  if (Number.isFinite(duration) && duration > 0 && duration < 3) {
    qualityRisks.push('very_short: source is under 3 seconds');
  }
  if (averageFps && nominalFps && Math.abs(averageFps - nominalFps) > 0.01) {
    qualityRisks.push(`variable_frame_rate: nominal ${nominalFps}fps differs from average ${averageFps}fps`);
  }
  if (fps && fps < 20) {
    qualityRisks.push(`low_frame_rate: ${fps}fps may look uneven in motion`);
  }
  return {
    durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : undefined,
    width,
    height,
    fps,
    hasAudioTrack: audio !== undefined,
    hasVideoTrack: video !== undefined,
    videoCodec: typeof video?.codec_name === 'string' ? video.codec_name : undefined,
    audioCodec: typeof audio?.codec_name === 'string' ? audio.codec_name : undefined,
    qualityRisks,
  };
}
