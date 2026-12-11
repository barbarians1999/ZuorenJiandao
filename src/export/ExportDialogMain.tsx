import { useEffect, useMemo, useState } from 'react';
import type { TimelineState } from '../editor/types';
import { collectOverlayMotionGraphicTiming, type OverlayMotionGraphicTimingSummary } from '../editor/overlayMotionProbe';
import { useT } from '../i18n/locale';
import { formatDeclineReason, formatExportDiagnostics } from './exportDiagnostics';
import { analyzeExportRoutePreflight, type ExportRoutePreflight } from './exportPreflight';
import { ExportDestinationBar } from './ExportDestinationBar';
import { ExportFooter, formatProgressPercent } from './ExportDialogFooter';
import { ExportTabContent } from './ExportDialogTabs';
import { EXPORT_TABS, type ExportDialogModel } from './useExportDialogModel';
import type { ExportTab, RenderEngine } from './useExportWorkflow';
import type { ExportAccelMode, ExportEngineInfo, ExportPhase } from './exportWorkflowTypes';

const BACKGROUND_PHASE_LABELS: Record<ExportPhase, string> = {
  queued: '等待中',
  preparing: '准备中',
  rendering: '正在生成画面',
  finalizing: '正在封装',
  verifying: '正在质量检查',
  downloading: '正在保存',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

function RenderBadge({ tab, renderEngine, engine, reason, accelMode, isSlowWarning, slowPct }: {
  tab: ExportTab;
  renderEngine: RenderEngine;
  engine: ExportEngineInfo | null;
  reason: string | null;
  accelMode: ExportAccelMode;
  isSlowWarning: boolean;
  slowPct: number;
}) {
  const t = useT();
  if (tab !== 'video') {
    return <span className="cc-export-local-badge accelerated"><i />{t('本机渲染')}</span>;
  }
  if (accelMode === 'compat') {
    return (
      <span className="cc-export-local-badge" title={t('已开启兼容模式：使用 CPU 稳妥画图、解码与压片')}>
        <i />{t('兼容模式 (CPU)')}
      </span>
    );
  }
  if (isSlowWarning) {
    const label = engine ? t('精细慢渲 · {label}', { label: t(engine.label) }) : t('慢渲占比较高');
    const title = t('当前约 {pct}% 画面需逐帧精细渲染，无法全程走极速通道', { pct: slowPct });
    return <span className="cc-export-local-badge warning" title={title}><i />{label}</span>;
  }
  const label = engine
    ? (engine.hardware ? t('极速通道 · {label}', { label: t(engine.label) }) : t(engine.label))
    : renderEngine === 'checking' ? t('正在检测本机') : t('本机自适应');
  const accelerated = Boolean(engine?.hardware);
  const title = engine?.hardware
    ? (reason ? t(reason) : t('已启用硬件编码加速（各阶段实际硬件/CPU 分工以导出完成后明细为准）'))
    : (reason ? t(reason) : undefined);
  return <span className={`cc-export-local-badge${accelerated ? ' accelerated' : ''}`} title={title}><i />{label}</span>;
}

function ExportMainHeader({ model, isSlowWarning, slowPct }: {
  model: ExportDialogModel;
  isSlowWarning: boolean;
  slowPct: number;
}) {
  const t = useT();
  const activeTab = EXPORT_TABS.find((entry) => entry.key === model.tab) ?? EXPORT_TABS[0];
  return (
    <div className="cc-export-main-header">
      <div><h3>{t(activeTab.label)}</h3><p>{activeTab.summary}</p></div>
      <RenderBadge
        tab={model.tab}
        renderEngine={model.workflow.renderEngine}
        engine={model.workflow.engineInfo}
        reason={model.workflow.engineReason}
        accelMode={model.video.accelMode}
        isSlowWarning={isSlowWarning}
        slowPct={slowPct}
      />
    </div>
  );
}

function BackgroundExportJobs({ model }: { model: ExportDialogModel }) {
  const t = useT();
  const { jobs, selectedJobId, viewJob, cancelJob, clearTerminal } = model.workflow;
  const progress = model.workflow.progress;
  const footerCanCancel = !!model.workflow.busy
    && (progress?.phase === 'queued' || progress?.phase === 'preparing' || progress?.phase === 'rendering'
      || progress?.phase === 'finalizing' || progress?.phase === 'verifying')
    && (model.workflow.renderEngine === 'checking' || model.workflow.renderEngine === 'browser'
      || model.workflow.renderEngine === 'server');
  if (jobs.length === 0) return null;
  const terminalCount = jobs.filter((job) => ['completed', 'failed', 'cancelled'].includes(job.progress.phase)).length;
  return (
    <section className="cc-export-progress" aria-label={t('后台导出任务')}>
      <div className="cc-export-progress-head">
        <div className="cc-export-progress-title">
          <strong>{t('后台导出')}</strong>
          <span>{jobs.length}</span>
        </div>
        {terminalCount > 0 && (
          <button type="button" className="cc-export-clear-terminal" onClick={clearTerminal}>
            {t('清除已结束')}
          </button>
        )}
      </div>
      {jobs.map((job) => {
        const terminal = job.progress.phase === 'completed'
          || job.progress.phase === 'failed'
          || job.progress.phase === 'cancelled';
        return (
          <div className="cc-export-progress-meta" key={job.id}>
            <button type="button" onClick={() => viewJob(job.id)}
              aria-pressed={selectedJobId === job.id}>
              {job.label} · {t(BACKGROUND_PHASE_LABELS[job.progress.phase])} · {formatProgressPercent(job.progress)}
            </button>
            {!terminal && !(job.id === selectedJobId && footerCanCancel) && (
              <button type="button" onClick={() => cancelJob(job.id)}>{t('取消')}</button>
            )}
          </div>
        );
      })}
    </section>
  );
}

function StructuredExportFailure({ model }: { model: ExportDialogModel }) {
  const t = useT();
  const failure = model.workflow.failure;
  if (!failure) return model.workflow.error
    ? <p className="cc-export-error">{model.workflow.error}</p>
    : null;
  return (
    <div className="cc-export-error" role="alert">
      <strong>{failure.message}</strong>
      <p>{failure.retryable ? t('可以重试导出；若再次失败，请展开技术详情。') : t('请根据提示检查素材或设置后再次导出。')}</p>
      <details><summary>{t('技术详情')}</summary>
      <div>{failure.stage} · {failure.code}</div>
      <div>{t('临时文件清理')}：{failure.cleanupStatus}</div>
      </details>
      {failure.targetPath && <div>{failure.targetPath}</div>}
      {failure.mediaIssues?.length ? (
        <ul>
          {failure.mediaIssues.map((issue, index) => (
            <li key={`${issue.code}-${issue.itemId ?? issue.source ?? index}`}>
              {issue.itemId ? `${issue.itemId}: ` : ''}{issue.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function formatCompatClock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const pad = (v: number) => String(v).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

interface PreflightNoticeState {
  preflight: ExportRoutePreflight | null;
  checkingServer: boolean;
  serverHardware: boolean;
  serverEncoderLabel?: string;
  slowPct: number;
  fastPct: number;
  isSlowWarning: boolean;
}

function useExportPreflightNotice(state: TimelineState, model: ExportDialogModel): PreflightNoticeState {
  const frameRange = model.startFrame !== undefined && model.endFrameExclusive !== undefined
    ? [model.startFrame, Math.max(model.startFrame, model.endFrameExclusive - 1)] as [number, number]
    : undefined;
  const [mgTiming, setMgTiming] = useState<OverlayMotionGraphicTimingSummary | null>(null);
  useEffect(() => {
    if (model.tab !== 'video' || !state.items.some((it) => it?.kind === 'motion-graphic')) {
      setMgTiming(null);
      return undefined;
    }
    let cancelled = false;
    const rangeStart = frameRange?.[0] ?? 0;
    const rawEnd = Math.max(
      Math.max(1, state.fps || 30),
      state.items.reduce((max, it) => Math.max(max, (it?.startFrame ?? 0) + (it?.durationInFrames ?? 0)), 0),
    );
    const rangeEnd = frameRange ? (frameRange[1] + 1) : rawEnd;
    void collectOverlayMotionGraphicTiming(state, rangeStart, rangeEnd)
      .then((res) => {
        if (!cancelled) setMgTiming(res);
      })
      .catch(() => {
        if (!cancelled) setMgTiming(null);
      });
    return () => {
      cancelled = true;
    };
  }, [state, model.tab, frameRange?.[0], frameRange?.[1]]);

  const localPreflight = useMemo(
    () => (model.tab === 'video'
      ? analyzeExportRoutePreflight(state, model.video.codec, model.video.fps, frameRange, 1, model.project, model.timelineId, mgTiming ?? undefined)
      : null),
    [state, model.tab, model.video.codec, model.video.fps, frameRange?.[0], frameRange?.[1], model.project, model.timelineId, mgTiming],
  );
  const [probedState, setProbedState] = useState<{
    key: string;
    preflight: ExportRoutePreflight;
    serverHardware: boolean;
    serverEncoderLabel?: string;
  } | null>(null);
  const queryKey = model.tab === 'video'
    ? `${model.video.codec}:${model.video.accelMode}:${model.video.resolution}:${model.video.fps}:${model.startFrame ?? ''}:${model.endFrameExclusive ?? ''}`
    : '';

  useEffect(() => {
    if (model.tab !== 'video' || typeof fetch !== 'function') return undefined;
    const controller = new AbortController();
    const timer = globalThis.setTimeout(async () => {
      try {
        const response = await fetch('/export/capabilities', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            state,
            ...(model.project && model.timelineId ? { project: model.project, timelineId: model.timelineId } : {}),
            format: 'video',
            codec: model.video.codec,
            accelMode: model.video.accelMode,
            resolution: model.video.resolution,
            fps: model.video.fps,
            ...(model.startFrame !== undefined ? { startFrame: model.startFrame } : {}),
            ...(model.endFrameExclusive !== undefined ? { endFrameExclusive: model.endFrameExclusive } : {}),
            videoBitrate: model.video.requestedBitrate,
          }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
        });
        if (!response.ok || controller.signal.aborted) return;
        const payload = await response.json() as { preflight?: ExportRoutePreflight; h264?: ExportEngineInfo };
        if (payload.preflight && !controller.signal.aborted) {
          setProbedState({
            key: queryKey,
            preflight: payload.preflight,
            serverHardware: Boolean(payload.h264?.hardware),
            serverEncoderLabel: payload.h264?.label,
          });
        }
      } catch {
        // Ignore abort / offline unit renders and fall back to shared planner summary.
      }
    }, 60);
    return () => {
      controller.abort();
      globalThis.clearTimeout(timer);
    };
  }, [
    state,
    model.project,
    model.timelineId,
    model.tab,
    model.video.codec,
    model.video.accelMode,
    model.video.resolution,
    model.video.fps,
    model.video.requestedBitrate,
    model.startFrame,
    model.endFrameExclusive,
    queryKey,
  ]);

  if (!localPreflight || model.workflow.progress?.phase === 'completed') {
    return { preflight: null, checkingServer: false, serverHardware: false, slowPct: 0, fastPct: 100, isSlowWarning: false };
  }
  const matchedProbed = probedState?.key === queryKey ? probedState : null;
  const preflight = matchedProbed
    ? {
      ...matchedProbed.preflight,
      heavyOverlayWarnings: matchedProbed.preflight.heavyOverlayWarnings?.length
        ? matchedProbed.preflight.heavyOverlayWarnings
        : localPreflight.heavyOverlayWarnings,
    }
    : localPreflight;
  const serverHardware = matchedProbed?.serverHardware ?? false;
  const serverEncoderLabel = matchedProbed?.serverEncoderLabel;
  const checkingServer = !matchedProbed && model.tab === 'video' && model.video.codec === 'h264';
  const slowRatio = preflight.compatFrames / Math.max(1, preflight.totalFrames);
  const slowPct = Math.max(0, Math.min(100, Math.round(slowRatio * 100)));
  const fastPct = Math.max(0, Math.min(100, 100 - slowPct));
  const isSlowWarning = model.tab === 'video'
    && model.video.codec === 'h264'
    && !checkingServer
    && (preflight.mode === 'compat' || slowRatio > 0.3);
  return { preflight, checkingServer, serverHardware, serverEncoderLabel, slowPct, fastPct, isSlowWarning };
}

function ExportRoutePreflightNotice({ model, notice }: { model: ExportDialogModel; notice: PreflightNoticeState }) {
  const t = useT();
  const { preflight, checkingServer, serverHardware, serverEncoderLabel, slowPct, fastPct, isSlowWarning } = notice;
  if (!preflight) return null;
  const reasonText = preflight.reasons.map((r) => formatDeclineReason(r, t)).filter(Boolean).join('、');
  const message = checkingServer
    ? t('导出预检：正在核对素材与导出计划（待检查）…')
    : model.video.accelMode === 'compat' && model.video.codec === 'h264'
      ? t('导出预检：当前为兼容模式（全程使用 CPU 稳妥画图、解码与压片）')
      : preflight.mode === 'fast'
        ? (serverHardware
          ? t('导出预检：100% 极速通道 · 支持硬件编码（{label}）', { label: serverEncoderLabel || t('显卡') })
          : t('导出预检：100% 极速通道 · 软件编码 (CPU)'))
        : isSlowWarning
          ? t('慢速预警：当前约 {pct}% 画面（约 {sec} 秒）需逐帧精细渲染{reasons}，导出时间会明显变长。', {
            pct: slowPct,
            sec: preflight.compatSeconds,
            reasons: reasonText ? `（${reasonText}）` : '',
          })
          : preflight.mode === 'segmented'
            ? (serverHardware
              ? t('导出预检：{pct}% 极速通道 + 约 {sec} 秒局部精细渲染{reasons} · 支持硬件编码（{label}）', {
                pct: fastPct,
                sec: preflight.compatSeconds,
                reasons: reasonText ? `（${reasonText}）` : '',
                label: serverEncoderLabel || t('显卡'),
              })
              : t('导出预检：{pct}% 极速通道 + 约 {sec} 秒局部精细渲染{reasons} · 软件编码 (CPU)', {
                pct: fastPct,
                sec: preflight.compatSeconds,
                reasons: reasonText ? `（${reasonText}）` : '',
              }))
            : t('导出预检：将走完整逐帧渲染{reasons}', { reasons: reasonText ? `（${reasonText}）` : '' });
  const visibleSpans = preflight.spanDetails.slice(0, 12);
  const extraSpans = preflight.spanDetails.length - visibleSpans.length;
  return (
    <div className={`cc-export-footnote${isSlowWarning ? ' cc-export-preflight-warning' : ''}`} role="status">
      <div>{message}</div>
      {!checkingServer && preflight.probeStatus === 'pending-media' && (
        <div>{t('提示：部分素材信息待落盘确认，开始导出前将自动核实实际参数。')}</div>
      )}
      {preflight.mode !== 'fast' && visibleSpans.length > 0 && (
        <details>
          <summary>{t('查看精细渲染片段明细（{n} 处）', { n: preflight.spanDetails.length })}</summary>
          <ul>
            {visibleSpans.map((sp) => {
              const spanReasons = sp.reasons.map((r) => formatDeclineReason(r, t)).filter(Boolean).join('、');
              const names = sp.itemNames.length ? `${sp.itemNames.join('、')} · ` : '';
              return (
                <li key={`${sp.fromFrame}-${sp.toFrame}`}>
                  {formatCompatClock(sp.fromSeconds)}–{formatCompatClock(sp.toSeconds)} · {names}{spanReasons}
                </li>
              );
            })}
            {extraSpans > 0 && <li>{t('…另有 {n} 处', { n: extraSpans })}</li>}
          </ul>
        </details>
      )}
      {preflight.animatedCaptionWarning && (
        <div>{t('提示：当前开启了动态字幕效果，较长视频需要绘制较多文字透明层，导出时间会适当增加。')}</div>
      )}
      {Boolean(preflight.heavyOverlayWarnings?.length) && (
        <div>
          {t('提示：以下动态组件或文字动画持续变化时间较长，需由浏览器逐帧渲染（{items}）。', {
            items: preflight.heavyOverlayWarnings!
              .map((w) => `${w.name}（${w.animatedSeconds}秒）`)
              .join('、'),
          })}
        </div>
      )}
    </div>
  );
}

function ExportDiagnosticsSummary({ model }: { model: ExportDialogModel }) {
  const t = useT();
  const formatted = model.workflow.progress?.phase === 'completed'
    ? formatExportDiagnostics(model.workflow.diagnostics, model.workflow.engineInfo, t)
    : null;
  if (!formatted) return null;
  return (
    <div className="cc-export-footnote" role="status">
      <div>{formatted.summary}</div>
      {formatted.details.length > 0 && (
        <details>
          <summary>{t('耗时明细')}</summary>
          <div>{formatted.details.join(' · ')}</div>
        </details>
      )}
    </div>
  );
}

export function ExportDialogMain({ state, model }: { state: TimelineState; model: ExportDialogModel }) {
  const { workflow } = model;
  const t = useT();
  const preflightNotice = useExportPreflightNotice(state, model);
  const settingsLocked = !!workflow.busy || workflow.progress?.phase === 'completed';
  const settingsLockMessage = workflow.busy
    ? t('导出中，参数已锁定')
    : t('本次导出已完成');
  return (
    <main className="cc-export-main">
      <ExportMainHeader model={model} isSlowWarning={preflightNotice.isSlowWarning} slowPct={preflightNotice.slowPct} />
      <div className="cc-export-content" role="tabpanel" id={`cc-export-content-${model.tab}`}
        aria-labelledby={`cc-export-tab-${model.tab}`}>
        {settingsLocked && <p className="cc-export-footnote">{settingsLockMessage}</p>}
        <fieldset className="cc-export-settings" aria-label={t('导出设置')} disabled={settingsLocked}>
          <ExportTabContent
            tab={model.tab} state={state} video={model.video} subtitles={model.subtitles}
            busy={!!workflow.busy} enabled={workflow.autoQaEnabled} qa={workflow.qa}
            qualityMode={model.qualityMode} setQualityMode={model.setQualityMode}
            onToggle={workflow.toggleAutoQa} nleFormat={model.nleFormat}
            setNleFormat={model.setNleFormat} includeMg={model.includeMg}
            setIncludeMg={model.setIncludeMg} mgCount={model.mgItems.length} base={model.base}
          />
        </fieldset>
        <ExportRoutePreflightNotice model={model} notice={preflightNotice} />
        <ExportDiagnosticsSummary model={model} />
        <StructuredExportFailure model={model} />
      </div>
      <BackgroundExportJobs model={model} />
      {model.tab !== 'jianying' && (
        <ExportDestinationBar busy={!!workflow.busy} choosing={workflow.choosingDestination}
          destination={workflow.destination} onChoose={workflow.chooseDestination} />
      )}
      <ExportFooter tab={model.tab} outputName={model.outputName} videoSummary={model.videoSummary}
        disabled={model.disabled} workflow={workflow} />
    </main>
  );
}
