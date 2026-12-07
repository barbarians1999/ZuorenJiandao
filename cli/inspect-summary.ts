import {
  computeTrackGapsAndOverlaps,
  findCaptionTextIssues,
  fullWidthEquivalentLength,
  roundSeconds,
  type InspectAudioTrackDigest,
  type InspectCaptionIssue,
  type InspectRangeIssue,
  type InspectTimelineBrief,
} from '../src/agent/tools/project-inspect-audit.ts';

export { fullWidthEquivalentLength, findCaptionTextIssues, computeTrackGapsAndOverlaps };
export type { InspectAudioTrackDigest, InspectCaptionIssue, InspectRangeIssue, InspectTimelineBrief };

export interface InspectTrackDigest {
  readonly id: string;
  readonly alias: string | null;
  readonly kind: string;
  readonly name: string | null;
  readonly itemCount: number;
  readonly startFrame: number | null;
  readonly endFrame: number | null;
  readonly hidden: boolean;
  readonly locked: boolean;
  readonly muted?: boolean;
}

export interface SubTimelineInspectDetail {
  readonly id: string;
  readonly name: string;
  readonly fps: number;
  readonly totalFrames: number;
  readonly durationSeconds: number;
  readonly itemCount: number;
  readonly tracks: readonly InspectTrackDigest[];
  readonly audioTracks: readonly InspectAudioTrackDigest[];
  readonly v1Health: {
    readonly clipCount: number;
    readonly gaps: readonly InspectRangeIssue[];
    readonly overlaps: readonly InspectRangeIssue[];
  };
  readonly captions: {
    readonly enabled: boolean;
    readonly cueCount: number;
    readonly overWidthCount: number;
    readonly punctuationIssueCount: number;
    readonly lineBreakCount: number;
  };
}

export interface ProjectInspectSummary {
  readonly ok: true;
  readonly projectId: string;
  readonly projectName: string | null;
  readonly activeTimelineId: string | null;
  readonly timelineName: string | null;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly totalFrames: number;
  readonly durationSeconds: number;
  readonly totalTimelineCount?: number;
  readonly timelines?: readonly InspectTimelineBrief[];
  readonly timelinesTruncated?: boolean;
  readonly mediaPool: {
    readonly assetCount: number;
    readonly offlineAssetCount: number;
  };
  readonly tracks: readonly InspectTrackDigest[];
  readonly audioTracks?: readonly InspectAudioTrackDigest[];
  readonly v1Health: {
    readonly clipCount: number;
    readonly gaps: readonly InspectRangeIssue[];
    readonly overlaps: readonly InspectRangeIssue[];
  };
  readonly captions: {
    readonly enabled: boolean;
    readonly trackId: string | null;
    readonly trackAlias: string | null;
    readonly template: string | null;
    readonly fontSize: number | null;
    readonly fontSizePx: number | null;
    readonly strokeWidth: number | null;
    readonly fontFamily: string | null;
    readonly layout: Record<string, unknown> | null;
    readonly cueCount: number;
    readonly maxWidthThreshold: number;
    readonly overWidthCount: number;
    readonly punctuationIssueCount: number;
    readonly lineBreakCount: number;
    readonly issues: readonly InspectCaptionIssue[];
  };
  readonly subTimelinesDetail?: readonly SubTimelineInspectDetail[];
}

interface RawItem {
  readonly id?: string;
  readonly track?: string;
  readonly trackId?: string;
  readonly startFrame?: number;
  readonly durationInFrames?: number;
}

interface RawTrack {
  readonly id?: string;
  readonly alias?: string | null;
  readonly trackType?: string;
  readonly name?: string | null;
  readonly locked?: boolean;
  readonly hidden?: boolean;
  readonly muted?: boolean;
  readonly clipCount?: number;
  readonly itemCount?: number;
  readonly startFrame?: number | null;
  readonly endFrame?: number | null;
  readonly gaps?: readonly { readonly fromFrame?: number; readonly toFrame?: number }[];
}

export function buildProjectInspectSummary(input: {
  readonly projectId: string;
  readonly projectName?: string | null;
  readonly projectResult?: Record<string, unknown> | null;
  readonly timelineResult?: Record<string, unknown> | null;
  readonly captionsResult?: Record<string, unknown> | null;
  readonly subTimelinesDetail?: readonly Record<string, unknown>[];
  readonly maxCaptionWidth?: number;
}): ProjectInspectSummary {
  const maxCaptionWidth = input.maxCaptionWidth ?? 22;
  const proj = input.projectResult ?? {};

  if (proj.view === 'inspect' && proj.timeline && typeof proj.timeline === 'object') {
    const tl = proj.timeline as Record<string, unknown>;
    const caps = (proj.captions && typeof proj.captions === 'object' ? proj.captions : {}) as Record<string, unknown>;
    const mediaPoolRaw = (proj.mediaPool && typeof proj.mediaPool === 'object' ? proj.mediaPool : {}) as Record<string, unknown>;
    const v1Raw = (tl.v1Health && typeof tl.v1Health === 'object' ? tl.v1Health : {}) as Record<string, unknown>;
    const rawTracks = Array.isArray(tl.tracks) ? (tl.tracks as RawTrack[]) : [];
    const tracks: InspectTrackDigest[] = rawTracks.map((t) => ({
      id: String(t.id ?? ''),
      alias: t.alias ?? null,
      kind: String(t.trackType ?? 'unknown'),
      name: t.name ?? null,
      itemCount: typeof t.itemCount === 'number' ? t.itemCount : 0,
      startFrame: typeof t.startFrame === 'number' ? t.startFrame : null,
      endFrame: typeof t.endFrame === 'number' ? t.endFrame : null,
      hidden: t.hidden === true,
      locked: t.locked === true,
      muted: t.muted === true,
    }));
    const timelines = Array.isArray(proj.timelines) ? (proj.timelines as InspectTimelineBrief[]) : undefined;
    const audioTracks = Array.isArray(tl.audioTracks) ? (tl.audioTracks as InspectAudioTrackDigest[]) : undefined;
    const subDetails: SubTimelineInspectDetail[] | undefined = input.subTimelinesDetail?.map((entry) => {
      const stl = (entry.timeline && typeof entry.timeline === 'object' ? entry.timeline : {}) as Record<string, unknown>;
      const scaps = (entry.captions && typeof entry.captions === 'object' ? entry.captions : {}) as Record<string, unknown>;
      const sv1 = (stl.v1Health && typeof stl.v1Health === 'object' ? stl.v1Health : {}) as Record<string, unknown>;
      const sRawTracks = Array.isArray(stl.tracks) ? (stl.tracks as RawTrack[]) : [];
      return {
        id: String(stl.id ?? ''),
        name: String(stl.name ?? ''),
        fps: typeof stl.fps === 'number' ? stl.fps : 30,
        totalFrames: typeof stl.totalFrames === 'number' ? stl.totalFrames : 0,
        durationSeconds: typeof stl.durationSeconds === 'number' ? stl.durationSeconds : 0,
        itemCount: typeof stl.totalItemCount === 'number' ? stl.totalItemCount : 0,
        tracks: sRawTracks.map((t) => ({
          id: String(t.id ?? ''),
          alias: t.alias ?? null,
          kind: String(t.trackType ?? 'unknown'),
          name: t.name ?? null,
          itemCount: typeof t.itemCount === 'number' ? t.itemCount : 0,
          startFrame: typeof t.startFrame === 'number' ? t.startFrame : null,
          endFrame: typeof t.endFrame === 'number' ? t.endFrame : null,
          hidden: t.hidden === true,
          locked: t.locked === true,
          muted: t.muted === true,
        })),
        audioTracks: Array.isArray(stl.audioTracks) ? (stl.audioTracks as InspectAudioTrackDigest[]) : [],
        v1Health: {
          clipCount: typeof sv1.clipCount === 'number' ? sv1.clipCount : 0,
          gaps: Array.isArray(sv1.gaps) ? (sv1.gaps as InspectRangeIssue[]) : [],
          overlaps: Array.isArray(sv1.overlaps) ? (sv1.overlaps as InspectRangeIssue[]) : [],
        },
        captions: {
          enabled: scaps.enabled === true,
          cueCount: typeof scaps.cueCount === 'number' ? scaps.cueCount : 0,
          overWidthCount: typeof scaps.overWidthCount === 'number' ? scaps.overWidthCount : 0,
          punctuationIssueCount: typeof scaps.punctuationIssueCount === 'number' ? scaps.punctuationIssueCount : 0,
          lineBreakCount: typeof scaps.lineBreakCount === 'number' ? scaps.lineBreakCount : 0,
        },
      };
    });

    return {
      ok: true,
      projectId: input.projectId,
      projectName: input.projectName ?? null,
      activeTimelineId: typeof tl.id === 'string' ? tl.id : (typeof proj.activeTimelineId === 'string' ? proj.activeTimelineId : null),
      timelineName: typeof tl.name === 'string' ? tl.name : null,
      width: typeof tl.width === 'number' ? tl.width : 1920,
      height: typeof tl.height === 'number' ? tl.height : 1080,
      fps: typeof tl.fps === 'number' && tl.fps > 0 ? tl.fps : 30,
      totalFrames: typeof tl.totalFrames === 'number' ? tl.totalFrames : 0,
      durationSeconds: typeof tl.durationSeconds === 'number' ? tl.durationSeconds : 0,
      ...(typeof proj.totalTimelineCount === 'number' ? { totalTimelineCount: proj.totalTimelineCount } : {}),
      ...(timelines ? { timelines } : {}),
      ...(proj.timelinesTruncated === true ? { timelinesTruncated: true } : {}),
      mediaPool: {
        assetCount: typeof mediaPoolRaw.assetCount === 'number' ? mediaPoolRaw.assetCount : 0,
        offlineAssetCount: typeof mediaPoolRaw.offlineAssetCount === 'number' ? mediaPoolRaw.offlineAssetCount : 0,
      },
      tracks,
      ...(audioTracks ? { audioTracks } : {}),
      v1Health: {
        clipCount: typeof v1Raw.clipCount === 'number' ? v1Raw.clipCount : 0,
        gaps: Array.isArray(v1Raw.gaps) ? (v1Raw.gaps as InspectRangeIssue[]) : [],
        overlaps: Array.isArray(v1Raw.overlaps) ? (v1Raw.overlaps as InspectRangeIssue[]) : [],
      },
      captions: {
        enabled: caps.enabled === true,
        trackId: typeof caps.trackId === 'string' ? caps.trackId : null,
        trackAlias: typeof caps.trackAlias === 'string' ? caps.trackAlias : null,
        template: typeof caps.template === 'string' ? caps.template : null,
        fontSize: typeof caps.fontSize === 'number' ? caps.fontSize : null,
        fontSizePx: typeof caps.fontSizePx === 'number' ? caps.fontSizePx : null,
        strokeWidth: typeof caps.strokeWidth === 'number' ? caps.strokeWidth : null,
        fontFamily: typeof caps.fontFamily === 'string' ? caps.fontFamily : null,
        layout: (caps.layout && typeof caps.layout === 'object' ? caps.layout : null) as Record<string, unknown> | null,
        cueCount: typeof caps.cueCount === 'number' ? caps.cueCount : 0,
        maxWidthThreshold: typeof caps.maxWidthThreshold === 'number' ? caps.maxWidthThreshold : maxCaptionWidth,
        overWidthCount: typeof caps.overWidthCount === 'number' ? caps.overWidthCount : 0,
        punctuationIssueCount: typeof caps.punctuationIssueCount === 'number' ? caps.punctuationIssueCount : 0,
        lineBreakCount: typeof caps.lineBreakCount === 'number' ? caps.lineBreakCount : 0,
        issues: Array.isArray(caps.issues) ? (caps.issues as InspectCaptionIssue[]) : [],
      },
      ...(subDetails ? { subTimelinesDetail: subDetails } : {}),
    };
  }

  const tl = input.timelineResult ?? (proj.timeline as Record<string, unknown> | undefined) ?? {};
  const caps = input.captionsResult ?? {};

  const fps = typeof tl.fps === 'number' && tl.fps > 0 ? tl.fps : 30;
  const width = typeof tl.width === 'number' ? tl.width : 1920;
  const height = typeof tl.height === 'number' ? tl.height : 1080;

  const rawTracks = Array.isArray(tl.tracks) ? (tl.tracks as RawTrack[]) : [];
  const rawItems = Array.isArray(tl.items) ? (tl.items as RawItem[]) : [];

  const tracks: InspectTrackDigest[] = rawTracks.map((track) => {
    const id = String(track.id ?? '');
    const alias = track.alias ?? null;
    const trackItems = rawItems.filter((it) => it.trackId === id || it.track === id || (alias && it.track === alias));
    const starts = trackItems
      .map((it) => it.startFrame)
      .filter((v): v is number => typeof v === 'number');
    const ends = trackItems
      .map((it) => (typeof it.startFrame === 'number' && typeof it.durationInFrames === 'number' ? it.startFrame + it.durationInFrames : null))
      .filter((v): v is number => typeof v === 'number');
    return {
      id,
      alias,
      kind: String(track.trackType ?? 'unknown'),
      name: track.name ?? null,
      itemCount: typeof track.clipCount === 'number' ? track.clipCount : trackItems.length,
      startFrame: starts.length ? Math.min(...starts) : null,
      endFrame: ends.length ? Math.max(...ends) : null,
      hidden: track.hidden === true,
      locked: track.locked === true,
    };
  });

  const maxTrackEnd = tracks.reduce((acc, t) => Math.max(acc, t.endFrame ?? 0), 0);
  const totalFrames = typeof tl.totalFrames === 'number' ? tl.totalFrames : maxTrackEnd;
  const durationSeconds = typeof tl.durationSeconds === 'number'
    ? tl.durationSeconds
    : roundSeconds(totalFrames, fps);

  const v1Track = tracks.find((t) => t.alias === 'V1' || t.id === 'track_v1') ?? tracks.find((t) => t.kind === 'video');
  const v1Items = v1Track
    ? rawItems.filter((it) => it.trackId === v1Track.id || it.track === v1Track.id || (v1Track.alias && it.track === v1Track.alias))
    : [];
  const v1Stats = computeTrackGapsAndOverlaps(v1Items, fps);
  const rawV1FromProject = Array.isArray((proj.timeline as Record<string, unknown> | undefined)?.tracks)
    ? ((proj.timeline as Record<string, unknown>).tracks as RawTrack[]).find((t) => t.id === v1Track?.id || t.alias === 'V1')
    : undefined;
  const gaps = v1Stats.gaps.length
    ? v1Stats.gaps
    : Array.isArray(rawV1FromProject?.gaps)
      ? rawV1FromProject.gaps.map((g) => {
          const fromFrame = g.fromFrame ?? 0;
          const toFrame = g.toFrame ?? 0;
          return {
            startFrame: fromFrame,
            endFrame: toFrame,
            startSeconds: roundSeconds(fromFrame, fps),
            endSeconds: roundSeconds(toFrame, fps),
            durationSeconds: roundSeconds(Math.max(0, toFrame - fromFrame), fps),
          };
        })
      : [];

  const mediaPoolRaw = (proj.mediaPool as Record<string, unknown> | undefined) ?? {};
  const assetCount = typeof mediaPoolRaw.assetCount === 'number'
    ? mediaPoolRaw.assetCount
    : Array.isArray(mediaPoolRaw.assets) ? mediaPoolRaw.assets.length : 0;
  const offlineAssetCount = typeof mediaPoolRaw.offlineAssetCount === 'number' ? mediaPoolRaw.offlineAssetCount : 0;

  const timelines = Array.isArray(proj.timelines) ? (proj.timelines as Array<Record<string, unknown>>) : [];
  const activeTimelineId = typeof tl.timelineId === 'string'
    ? tl.timelineId
    : typeof tl.id === 'string'
      ? tl.id
      : typeof proj.activeTimelineId === 'string'
        ? proj.activeTimelineId
        : null;
  const activeTimelineMeta = timelines.find((entry) => entry.id === activeTimelineId);
  const timelineName = typeof tl.name === 'string'
    ? tl.name
    : typeof activeTimelineMeta?.name === 'string'
      ? activeTimelineMeta.name
      : null;

  const capStyle = (caps.style && typeof caps.style === 'object' ? caps.style : null) as Record<string, unknown> | null;
  const capLayout = (caps.layout && typeof caps.layout === 'object' ? caps.layout : null) as Record<string, unknown> | null;

  const rawManualCues = Array.isArray(caps.manualCues) ? (caps.manualCues as Array<Record<string, unknown>>) : [];
  const rawPages = Array.isArray(caps.pages) ? (caps.pages as Array<Record<string, unknown>>) : [];
  const cues: Array<{ index: number; text: string; startMs: number | null; endMs: number | null }> = rawManualCues.length
    ? rawManualCues.map((cue, idx) => ({
        index: typeof cue.index === 'number' ? cue.index : idx,
        text: String(cue.text ?? ''),
        startMs: typeof cue.startMs === 'number' ? cue.startMs : null,
        endMs: typeof cue.endMs === 'number' ? cue.endMs : null,
      }))
    : rawPages.map((page, idx) => {
        const words = Array.isArray(page.words) ? (page.words as Array<Record<string, unknown>>) : [];
        return {
          index: idx,
          text: words.map((w) => String(w.text ?? '')).join(''),
          startMs: typeof page.start === 'number' ? page.start : null,
          endMs: typeof page.end === 'number' ? page.end : null,
        };
      });

  const issues: InspectCaptionIssue[] = [];
  let overWidthCount = 0;
  let punctuationIssueCount = 0;
  let lineBreakCount = 0;
  for (const cue of cues) {
    const check = findCaptionTextIssues(cue.text, maxCaptionWidth);
    if (!check.reasons.length) continue;
    if (check.reasons.some((r) => r.startsWith('over-width'))) overWidthCount += 1;
    if (check.reasons.includes('edge-punctuation')) punctuationIssueCount += 1;
    if (check.reasons.includes('contains-newline')) lineBreakCount += 1;
    issues.push({
      index: cue.index,
      text: cue.text,
      startSeconds: cue.startMs !== null ? Math.round((cue.startMs / 1000) * 1000) / 1000 : null,
      endSeconds: cue.endMs !== null ? Math.round((cue.endMs / 1000) * 1000) / 1000 : null,
      reasons: check.reasons,
      widthEquivalent: check.widthEquivalent,
    });
  }

  return {
    ok: true,
    projectId: input.projectId,
    projectName: input.projectName ?? null,
    activeTimelineId,
    timelineName,
    width,
    height,
    fps,
    totalFrames,
    durationSeconds,
    mediaPool: {
      assetCount,
      offlineAssetCount,
    },
    tracks,
    v1Health: {
      clipCount: v1Track?.itemCount ?? v1Items.length,
      gaps,
      overlaps: v1Stats.overlaps,
    },
    captions: {
      enabled: caps.enabled === true,
      trackId: typeof caps.captionTrackId === 'string' ? caps.captionTrackId : null,
      trackAlias: typeof caps.captionTrackAlias === 'string' ? caps.captionTrackAlias : null,
      template: typeof caps.template === 'string' ? caps.template : null,
      fontSize: typeof capStyle?.fontSize === 'number' ? capStyle.fontSize : null,
      fontSizePx: typeof capStyle?.fontSizePx === 'number' ? capStyle.fontSizePx : null,
      strokeWidth: typeof capStyle?.strokeWidth === 'number' ? capStyle.strokeWidth : null,
      fontFamily: typeof capStyle?.fontFamily === 'string' ? capStyle.fontFamily : null,
      layout: capLayout,
      cueCount: cues.length,
      maxWidthThreshold: maxCaptionWidth,
      overWidthCount,
      punctuationIssueCount,
      lineBreakCount,
      issues: issues.slice(0, 40),
    },
  };
}

export function formatInspectSummary(summary: ProjectInspectSummary): string {
  const lines: string[] = [];
  const title = summary.projectName ? `${summary.projectName} (${summary.projectId})` : summary.projectId;
  lines.push(`工程体检：${title}`);
  lines.push(
    `画布：${summary.width}x${summary.height} @ ${summary.fps}fps | 时长：${summary.durationSeconds}s (${summary.totalFrames} 帧) | 媒体池：${summary.mediaPool.assetCount} 个素材`
      + (summary.mediaPool.offlineAssetCount > 0 ? `（离线 ${summary.mediaPool.offlineAssetCount}）` : ''),
  );
  if (summary.timelineName || summary.activeTimelineId) {
    lines.push(`当前序列：${summary.timelineName ?? '-'} (${summary.activeTimelineId ?? '-'})`);
  }

  lines.push('');
  lines.push('轨道分布：');
  if (!summary.tracks.length) {
    lines.push('  （无轨道）');
  } else {
    for (const t of summary.tracks) {
      const label = [t.alias ?? t.id, t.name].filter(Boolean).join(' ');
      const range = t.startFrame !== null && t.endFrame !== null ? `${t.startFrame}..${t.endFrame}f` : '空';
      const flags = [t.locked ? '锁定' : null, t.hidden ? '隐藏' : null].filter(Boolean).join(',');
      lines.push(`  - ${label} [${t.kind}]: ${t.itemCount} 项 (${range})${flags ? ` [${flags}]` : ''}`);
    }
  }

  lines.push('');
  lines.push(
    `V1 连续性：${summary.v1Health.clipCount} 段 | 空隙 ${summary.v1Health.gaps.length} 处 | 重叠 ${summary.v1Health.overlaps.length} 处`,
  );
  for (const gap of summary.v1Health.gaps.slice(0, 10)) {
    lines.push(`  ! 空隙 ${gap.startSeconds}s ~ ${gap.endSeconds}s (${gap.startFrame}..${gap.endFrame}f, ${gap.durationSeconds}s)`);
  }
  for (const ov of summary.v1Health.overlaps.slice(0, 10)) {
    lines.push(`  ! 重叠 ${ov.startSeconds}s ~ ${ov.endSeconds}s (${ov.startFrame}..${ov.endFrame}f, ${ov.durationSeconds}s)`);
  }

  lines.push('');
  const c = summary.captions;
  const styleDesc = c.enabled
    ? `字号=${c.fontSizePx ?? c.fontSize ?? '-'} 描边=${c.strokeWidth ?? '-'} 字体=${c.fontFamily ?? '-'}`
    : '未开启';
  lines.push(
    `字幕检查 (${c.trackAlias ?? c.trackId ?? '无'})：${c.cueCount} 条 | 样式：${styleDesc}`,
  );
  if (c.enabled) {
    lines.push(
      `  超宽(>${c.maxWidthThreshold})=${c.overWidthCount} | 换行=${c.lineBreakCount} | 首尾常规标点=${c.punctuationIssueCount}`,
    );
    for (const issue of c.issues.slice(0, 15)) {
      const timeTag = issue.startSeconds !== null ? `@${issue.startSeconds}s ` : '';
      lines.push(`  ! #${issue.index + 1} ${timeTag}[${issue.reasons.join(', ')}] "${issue.text}"`);
    }
    if (c.issues.length > 15) {
      lines.push(`  ... 其余 ${c.issues.length - 15} 条异常已省略，请加 --json 查看完整列表`);
    }
  }

  const subTimelines = (summary.timelines ?? []).filter((t) => t.id !== summary.activeTimelineId);
  if (subTimelines.length > 0) {
    lines.push('');
    lines.push(`子时间轴摘要（共 ${summary.totalTimelineCount ? summary.totalTimelineCount - 1 : subTimelines.length} 幕）：`);
    for (const st of subTimelines.slice(0, 20)) {
      lines.push(`  - ${st.name} (${st.id}): ${st.durationSeconds}s | ${st.itemCount} 项`);
    }
    if (subTimelines.length > 20 || summary.timelinesTruncated) {
      lines.push(`  ... 其余子时间轴摘要已省略，请加 --json 查看完整列表`);
    }
    if (!summary.subTimelinesDetail) {
      lines.push('提示：默认仅详查激活主时间轴，加 --full 可按需展开全部子时间轴明细');
    }
  }

  if (summary.subTimelinesDetail?.length) {
    lines.push('');
    lines.push(`子时间轴明细（--full，共 ${summary.subTimelinesDetail.length} 幕）：`);
    for (const st of summary.subTimelinesDetail) {
      lines.push(
        `  * ${st.name} (${st.id}): ${st.durationSeconds}s (${st.totalFrames}f) | ${st.itemCount} 项 | V1 空隙 ${st.v1Health.gaps.length} / 重叠 ${st.v1Health.overlaps.length} | 字幕 ${st.captions.cueCount} 条`,
      );
    }
  }
  return lines.join('\n');
}
