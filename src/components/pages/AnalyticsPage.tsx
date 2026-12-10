import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Heart,
  Info,
  Lightbulb,
  LogOut,
  MessageSquare,
  MoreVertical,
  Paperclip,
  Play,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  ThumbsUp,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import type {
  AudienceRetentionReport,
  ChatMessage,
  YouTubeAnalyticsReport,
  YouTubeChannelOverview,
  YouTubeTrafficSource,
  YouTubeVideoSummary,
} from '../../types/studio.ts';
import {
  createId,
  formatCompactNumber,
  formatDurationSeconds,
  formatIsoDuration,
  formatShortDate,
  isSafeHttpUrl,
  isSafeImageSrc,
} from '../../utils/studioUtils.ts';
import { AssistantBotEmblem, ChannelBrainProfileMark } from '../artwork/MonochromeHeroArt.tsx';
import { AiLiveProgress } from '../ui/AiLiveProgress.tsx';
import { AiMarkdownRenderer } from '../ui/AiMarkdownRenderer.tsx';
import { StudioModal } from '../ui/StudioPrimitives.tsx';
import { getOAuthSessionHeaders } from '../../utils/authSessionClient.ts';
import { copyAiText } from '../../utils/smartCopy.ts';

type DateRangeOption = '7d' | '28d' | '90d' | '365d';
type ChartMetricTab = 'views' | 'watchTime' | 'subscribers';
type VideoWorkspaceTab = 'overview' | 'audience' | 'engagement' | 'similar';
type VideoSortOption = 'newest' | 'oldest' | 'views' | 'likes' | 'comments';

const DATE_RANGE_LABELS: Record<DateRangeOption, string> = {
  '7d': 'Last 7 days',
  '28d': 'Last 28 days',
  '90d': 'Last 90 days',
  '365d': 'Last 365 days',
};

const DONUT_SHADES = ['#FFFFFF', '#C6C6CE', '#8E8E98', '#5E5E68', '#3E3E46', '#2B2B32'];

function getDateWindow(range: DateRangeOption): { startDate: string; endDate: string } {
  const days = range === '7d' ? 7 : range === '28d' ? 28 : range === '90d' ? 90 : 365;
  const end = new Date();
  const start = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

function formatAxisTickDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function computeHalfPeriodDelta(values: number[]): number | null {
  if (values.length < 4) return null;
  const mid = Math.floor(values.length / 2);
  const firstHalf = values.slice(0, mid).reduce((acc, v) => acc + v, 0);
  const secondHalf = values.slice(mid).reduce((acc, v) => acc + v, 0);
  if (firstHalf <= 0) return secondHalf > 0 ? 100 : null;
  const pct = ((secondHalf - firstHalf) / firstHalf) * 100;
  if (!Number.isFinite(pct)) return null;
  return pct;
}

function formatHoursCompact(minutes: number | null | undefined): string {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes)) return '—';
  const hours = minutes / 60;
  if (hours >= 1000) return formatCompactNumber(hours);
  if (hours >= 10) return hours.toFixed(1);
  return hours.toFixed(1);
}

function formatVisibility(status?: string): string {
  if (!status) return 'Public';
  return status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();
}

/* Monochrome custom icons matching the target designs */
const YouTubeWhiteBadge: React.FC<{ className?: string }> = ({
  className = 'w-11 h-8 rounded-[10px]',
}) => (
  <div className={`${className} bg-white text-black flex items-center justify-center shrink-0`}>
    <svg viewBox="0 0 24 24" className="w-[46%] h-[46%] fill-black ml-0.5" aria-hidden="true">
      <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.8-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" />
    </svg>
  </div>
);

const MiniBarsIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
    <rect x="2.5" y="10" width="3.6" height="7.5" rx="1" />
    <rect x="8.2" y="3.5" width="3.6" height="14" rx="1" />
    <rect x="13.9" y="6.8" width="3.6" height="10.7" rx="1" />
  </svg>
);

const SquarePlayOutlineIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <rect x="2" y="3.2" width="16" height="13.6" rx="3" stroke="currentColor" strokeWidth="1.6" />
    <path d="M8.3 7.2L13.1 10L8.3 12.8V7.2Z" fill="currentColor" />
  </svg>
);

const RisingTrendBarsIcon: React.FC<{ className?: string }> = ({ className = 'w-8 h-8' }) => (
  <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
    <path
      d="M7 16.5L14.5 11.5L20 13.5L28.5 6.5M28.5 6.5H23.5M28.5 6.5V11.2"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <rect x="6.5" y="23" width="5" height="7.5" rx="1.2" fill="currentColor" opacity="0.82" />
    <rect x="15.5" y="18.5" width="5" height="12" rx="1.2" fill="currentColor" opacity="0.9" />
    <rect x="24.5" y="14" width="5" height="16.5" rx="1.2" fill="currentColor" />
  </svg>
);

const DeltaBadge: React.FC<{ value: number | null }> = ({ value }) => {
  if (value === null || !Number.isFinite(value)) return null;
  const positive = value >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[11px] sm:text-xs font-semibold tabular-nums ${
        positive ? 'text-[#4ade80]' : 'text-red-400'
      }`}
    >
      <span aria-hidden="true">{positive ? '↑' : '↓'}</span>
      <span>
        {positive ? '+' : ''}
        {value.toFixed(1)}%
      </span>
    </span>
  );
};

interface DateRangeSelectProps {
  value: DateRangeOption;
  onChange: (next: DateRangeOption) => void;
  compact?: boolean;
}

const DateRangeSelect: React.FC<DateRangeSelectProps> = ({ value, onChange, compact = false }) => (
  <div className="relative inline-flex items-center shrink-0">
    <select
      aria-label="Select date range"
      value={value}
      onChange={(e) => onChange(e.target.value as DateRangeOption)}
      className={`appearance-none rounded-full bg-[#0d0d10] border border-white/[0.16] text-white font-medium cursor-pointer focus:outline-none focus:border-white/40 transition-colors ${
        compact
          ? 'text-[11px] pl-3 pr-7 py-1.5 min-h-[30px]'
          : 'text-xs sm:text-[13px] pl-3.5 pr-8 py-2 min-h-[36px]'
      }`}
    >
      {(Object.keys(DATE_RANGE_LABELS) as DateRangeOption[]).map((key) => (
        <option key={key} value={key} className="bg-[#0a0a0c] text-white">
          {DATE_RANGE_LABELS[key]}
        </option>
      ))}
    </select>
    <ChevronDown
      className={`pointer-events-none text-zinc-300 absolute ${
        compact ? 'w-3.5 h-3.5 right-2' : 'w-3.5 h-3.5 right-2.5'
      }`}
    />
  </div>
);

interface AreaChartPoint {
  label: string;
  value: number;
}

interface MonochromeAreaChartProps {
  points: AreaChartPoint[];
  formatValue: (v: number) => string;
  height?: number;
  loading?: boolean;
  emptyTitle?: string;
  emptyAction?: React.ReactNode;
  showNodes?: boolean;
  gradientId: string;
}

const MonochromeAreaChart: React.FC<MonochromeAreaChartProps> = ({
  points,
  formatValue,
  height = 195,
  loading = false,
  emptyTitle = 'Connect YouTube OAuth to view daily performance.',
  emptyAction,
  showNodes = false,
  gradientId,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const width = 560;
  const padLeft = 44;
  const padRight = 14;
  const padTop = 26;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const hasData = points.length >= 2;
  const maxVal = useMemo(() => {
    if (!hasData) return 100;
    const rawMax = Math.max(...points.map((p) => p.value), 1);
    return rawMax * 1.15;
  }, [hasData, points]);

  const peakIdx = useMemo(() => {
    if (!hasData) return 0;
    let best = 0;
    for (let i = 1; i < points.length; i++) {
      if (points[i].value >= points[best].value) best = i;
    }
    return best;
  }, [hasData, points]);

  const coords = useMemo(() => {
    if (!hasData) return [];
    return points.map((p, idx) => {
      const x = padLeft + (idx / Math.max(points.length - 1, 1)) * plotW;
      const y = padTop + plotH - (Math.max(p.value, 0) / maxVal) * plotH;
      return { x, y, ...p };
    });
  }, [hasData, points, maxVal, plotW, plotH]);

  const linePath = useMemo(() => {
    if (coords.length < 2) return '';
    return coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  }, [coords]);

  const areaPath = useMemo(() => {
    if (coords.length < 2) return '';
    const baseY = (padTop + plotH).toFixed(1);
    return `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${baseY} L ${coords[0].x.toFixed(1)} ${baseY} Z`;
  }, [coords, linePath, plotH]);

  const yTicks = [0, 0.333, 0.666, 1];
  const xTickIndices = useMemo(() => {
    if (!hasData) return [];
    const count = Math.min(5, points.length);
    if (count <= 1) return [0];
    const indices: number[] = [];
    for (let i = 0; i < count; i++) {
      indices.push(Math.round((i / (count - 1)) * (points.length - 1)));
    }
    return Array.from(new Set(indices));
  }, [hasData, points.length]);

  const activeIdx = hoveredIdx !== null && coords[hoveredIdx] ? hoveredIdx : peakIdx;
  const activeCoord = coords[activeIdx];

  if (loading) {
    return (
      <div
        className="w-full rounded-xl bg-white/[0.02] border border-white/[0.06] flex items-center justify-center"
        style={{ height }}
      >
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          <span>Loading chart data...</span>
        </div>
      </div>
    );
  }

  if (!hasData) {
    return (
      <div
        className="w-full rounded-xl bg-[#070709] border border-white/[0.06] relative flex flex-col items-center justify-center gap-2.5 px-4 text-center overflow-hidden"
        style={{ height }}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="absolute inset-0 w-full h-full opacity-25 pointer-events-none"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {yTicks.map((t, i) => {
            const y = padTop + plotH - t * plotH;
            return (
              <line
                key={i}
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="rgba(255,255,255,0.14)"
                strokeWidth="1"
              />
            );
          })}
        </svg>
        <p className="relative text-xs text-zinc-400 max-w-xs leading-relaxed">{emptyTitle}</p>
        {emptyAction && <div className="relative">{emptyAction}</div>}
      </div>
    );
  }

  const badgeText = formatValue(activeCoord.value);
  const badgeW = Math.max(54, badgeText.length * 8 + 18);
  const badgeX = Math.min(Math.max(activeCoord.x - badgeW / 2, padLeft), width - padRight - badgeW);
  const badgeY = Math.max(2, activeCoord.y - 30);

  return (
    <div className="w-full select-none">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto overflow-visible"
        onMouseLeave={() => setHoveredIdx(null)}
        role="img"
        aria-label="Performance trend chart"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.26" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Horizontal gridlines & Y ticks */}
        {yTicks.map((t, i) => {
          const y = padTop + plotH - t * plotH;
          const val = t === 0 ? 0 : maxVal * t;
          return (
            <g key={i}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke={i === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.06)'}
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={y + 3.5}
                textAnchor="end"
                fill="#9ca3af"
                fontSize="10.5"
                className="tabular-nums"
              >
                {t === 0 ? '0' : formatValue(val)}
              </text>
            </g>
          );
        })}

        {/* Vertical gridlines & X ticks */}
        {xTickIndices.map((idx) => {
          const c = coords[idx];
          if (!c) return null;
          return (
            <g key={idx}>
              <line
                x1={c.x}
                y1={padTop}
                x2={c.x}
                y2={padTop + plotH}
                stroke="rgba(255,255,255,0.05)"
                strokeWidth="1"
              />
              <text
                x={c.x}
                y={height - 6}
                textAnchor={idx === 0 ? 'start' : idx === coords.length - 1 ? 'end' : 'middle'}
                fill="#a1a1aa"
                fontSize="10.5"
              >
                {c.label}
              </text>
            </g>
          );
        })}

        {/* Area & stroke */}
        <path d={areaPath} fill={`url(#${gradientId})`} />
        <path
          d={linePath}
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2.3"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Optional subtle nodes */}
        {showNodes &&
          coords.map((c, idx) =>
            idx % Math.max(1, Math.floor(coords.length / 10)) === 0 ? (
              <circle key={idx} cx={c.x} cy={c.y} r="3" fill="#FFFFFF" />
            ) : null
          )}

        {/* Active highlight vertical line + dot + floating dark badge */}
        {activeCoord && (
          <g>
            <line
              x1={activeCoord.x}
              y1={activeCoord.y}
              x2={activeCoord.x}
              y2={padTop + plotH}
              stroke="rgba(255,255,255,0.18)"
              strokeDasharray="2 3"
              strokeWidth="1"
            />
            <circle cx={activeCoord.x} cy={activeCoord.y} r="6.5" fill="rgba(255,255,255,0.18)" />
            <circle cx={activeCoord.x} cy={activeCoord.y} r="3.8" fill="#FFFFFF" />
            <rect
              x={badgeX}
              y={badgeY}
              width={badgeW}
              height={22}
              rx={6}
              fill="#1b1b20"
              stroke="rgba(255,255,255,0.18)"
              strokeWidth="1"
            />
            <text
              x={badgeX + badgeW / 2}
              y={badgeY + 14.5}
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="11"
              fontWeight="600"
              className="tabular-nums"
            >
              {badgeText}
            </text>
          </g>
        )}

        {/* Invisible hit targets for hover/tap inspection */}
        {coords.map((c, idx) => {
          const stepW = plotW / Math.max(coords.length - 1, 1);
          return (
            <rect
              key={idx}
              x={c.x - stepW / 2}
              y={padTop}
              width={Math.max(stepW, 8)}
              height={plotH}
              fill="transparent"
              className="cursor-pointer"
              onMouseEnter={() => setHoveredIdx(idx)}
              onClick={() => setHoveredIdx(idx)}
            />
          );
        })}
      </svg>
    </div>
  );
};

interface MonochromeDonutChartProps {
  sources: YouTubeTrafficSource[];
}

const MonochromeDonutChart: React.FC<MonochromeDonutChartProps> = ({ sources }) => {
  const topSources = useMemo(() => {
    if (!sources.length) return [];
    const sorted = [...sources].sort((a, b) => b.percentage - a.percentage);
    if (sorted.length <= 4) return sorted;
    const head = sorted.slice(0, 3);
    const restPct = sorted.slice(3).reduce((s, r) => s + r.percentage, 0);
    const restViews = sorted.slice(3).reduce((s, r) => s + r.views, 0);
    const restMin = sorted.slice(3).reduce((s, r) => s + r.estimatedMinutesWatched, 0);
    return [
      ...head,
      {
        sourceType: 'OTHER',
        label: 'Other',
        views: restViews,
        estimatedMinutesWatched: restMin,
        percentage: Number(restPct.toFixed(1)),
      },
    ];
  }, [sources]);

  const size = 96;
  const strokeWidth = 21;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const gap = topSources.length > 1 ? 2.6 : 0;

  let offset = 0;

  return (
    <div className="flex items-center gap-4 sm:gap-5">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="shrink-0 -rotate-90"
        role="img"
        aria-label="Traffic sources distribution"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={strokeWidth}
        />
        {topSources.map((src, idx) => {
          const segLen = Math.max((src.percentage / 100) * circumference - gap, 0);
          const dashArray = `${segLen} ${circumference - segLen}`;
          const dashOffset = -offset;
          offset += (src.percentage / 100) * circumference;
          return (
            <circle
              key={src.sourceType + idx}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={DONUT_SHADES[idx % DONUT_SHADES.length]}
              strokeWidth={strokeWidth}
              strokeDasharray={dashArray}
              strokeDashoffset={dashOffset}
            />
          );
        })}
      </svg>

      <div className="flex-1 min-w-0 space-y-2">
        {topSources.map((src, idx) => (
          <div key={src.sourceType + idx} className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: DONUT_SHADES[idx % DONUT_SHADES.length] }}
              />
              <span className="text-zinc-200 truncate">{src.label}</span>
            </div>
            <span className="text-zinc-100 font-medium tabular-nums shrink-0">
              {src.percentage.toFixed(1)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

interface RetentionCurveCardProps {
  retention?: AudienceRetentionReport;
  isOAuthConnected: boolean;
  oauthConnecting: boolean;
  onConnectOAuth: () => void;
}

const RetentionCurveCard: React.FC<RetentionCurveCardProps> = ({
  retention,
  isOAuthConnected,
  oauthConnecting,
  onConnectOAuth,
}) => {
  const points = useMemo<AreaChartPoint[]>(() => {
    if (!retention?.available || !retention.points.length) return [];
    return retention.points.map((p) => ({
      label: `${Math.round(p.elapsedPercent)}%`,
      value: Number(p.audienceWatchPercent.toFixed(1)),
    }));
  }, [retention]);

  return (
    <div className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-white" />
          <h3 className="text-sm font-semibold text-white">Audience Retention</h3>
        </div>
        <span className="text-[11px] text-zinc-400">Elapsed video %</span>
      </div>
      <MonochromeAreaChart
        points={points}
        formatValue={(v) => `${v.toFixed(0)}%`}
        height={185}
        gradientId="yt-retention-grad"
        emptyTitle={
          retention?.unavailableReason ||
          'Connect YouTube OAuth to view real audience retention points and drop-offs.'
        }
        emptyAction={
          !isOAuthConnected ? (
            <button
              type="button"
              onClick={onConnectOAuth}
              disabled={oauthConnecting}
              className="px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors disabled:opacity-50"
            >
              {oauthConnecting ? 'Connecting...' : 'Connect OAuth'}
            </button>
          ) : undefined
        }
      />
      {retention?.available && retention.highlights.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
          {retention.highlights.slice(0, 4).map((h, i) => (
            <div
              key={i}
              className="rounded-xl bg-[#0f0f12] border border-white/[0.08] px-3 py-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-white truncate">{h.title}</span>
                <span className="text-zinc-400 tabular-nums shrink-0">{Math.round(h.elapsedPercent)}%</span>
              </div>
              <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug">{h.detail}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const AnalyticsPage: React.FC = () => {
  const {
    store,
    updateSettings,
    apiStatus,
    oauthConnecting,
    oauthError,
    connectYouTubeOAuth,
    switchYouTubeOAuthAccount,
    disconnectYouTubeOAuth,
    selectedAnalyticsVideoId,
    setSelectedAnalyticsVideoId,
    analyticsDateRange,
    setAnalyticsDateRange,
    assistantDrafts,
    setAssistantDraft,
    getActiveTaskForModule,
    getTaskById,
    cancelTask,
    cancellingTaskIds,
    registerTaskAbortController,
    unregisterTaskAbortController,
    syncLatestStoreFromServer,
    createNote,
    createConversation,
    appendConversationMessages,
    toggleReferenceAiSelection,
  } = useStudio();

  const isOAuthConnected = Boolean(
    apiStatus.youtubeSessionAuthenticated || apiStatus.youtubeAnalyticsOAuthReady
  );

  const dateRange = analyticsDateRange;
  const setDateRange = setAnalyticsDateRange;
  const selectedVideoId = selectedAnalyticsVideoId;
  const setSelectedVideoId = setSelectedAnalyticsVideoId;

  const [chartTab, setChartTab] = useState<ChartMetricTab>('views');
  const [videoSubTab, setVideoSubTab] = useState<VideoWorkspaceTab>('overview');

  const [channelHandleInput, setChannelHandleInput] = useState(
    store.settings.youtubeChannelHandle || '@CuriousPsychty'
  );
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [videoMenuOpen, setVideoMenuOpen] = useState(false);
  const [handleModalOpen, setHandleModalOpen] = useState(false);

  const [channelLoading, setChannelLoading] = useState(false);
  const [loadingMoreVideos, setLoadingMoreVideos] = useState(false);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  const [channelData, setChannelData] = useState<YouTubeChannelOverview | null>(null);
  const [channelAnalytics, setChannelAnalytics] = useState<YouTubeAnalyticsReport | null>(null);
  const [videoAnalytics, setVideoAnalytics] = useState<YouTubeAnalyticsReport | null>(null);

  const [showAllVideos, setShowAllVideos] = useState(false);
  const [videoSearch, setVideoSearch] = useState('');
  const [videoSort, setVideoSort] = useState<VideoSortOption>('newest');

  // Channel Quick Insight
  const [quickInsightLoading, setQuickInsightLoading] = useState(false);
  const [quickInsightText, setQuickInsightText] = useState('');

  // Video AI Assistant
  const [localVideoAiLoading, setLocalVideoAiLoading] = useState(false);
  const [videoAiTaskId, setVideoAiTaskId] = useState<string | null>(null);
  const [videoAiError, setVideoAiError] = useState('');
  const [copiedVideoMsgId, setCopiedVideoMsgId] = useState<string | null>(null);
  const [refsModalOpen, setRefsModalOpen] = useState(false);
  const [compareModalOpen, setCompareModalOpen] = useState(false);
  const [compareVideoId, setCompareVideoId] = useState('');
  const [insightsModalOpen, setInsightsModalOpen] = useState(false);

  // Save This Analysis modal
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [saveProjectId, setSaveProjectId] = useState('');
  const [saveNotice, setSaveNotice] = useState('');

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const draftKey = selectedVideoId ? `analytics-video-${selectedVideoId}` : 'analytics-video';
  const videoPromptInput = assistantDrafts[draftKey] || '';
  const setVideoPromptInput = useCallback(
    (val: string) => setAssistantDraft(draftKey, val),
    [draftKey, setAssistantDraft]
  );

  const activeReferenceIds = useMemo(
    () => store.references.filter((r) => r.selectedForAi).map((r) => r.id),
    [store.references]
  );

  const activeVideoTask = useMemo(() => {
    if (videoAiTaskId) return getTaskById(videoAiTaskId);
    return getActiveTaskForModule('analytics') ?? null;
  }, [videoAiTaskId, getTaskById, getActiveTaskForModule]);

  const videoAiLoading =
    localVideoAiLoading || Boolean(activeVideoTask && activeVideoTask.status === 'running');

  const safeReadJson = async <T,>(res: Response, label: string): Promise<T> => {
    const raw = await res.text();
    const trimmed = raw.trim();
    if (!trimmed || /^<!doctype\s+html|^<html[\s>]/i.test(trimmed)) {
      throw new Error(`${label} returned an unexpected HTML response (HTTP ${res.status}). Refresh to retry.`);
    }
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      throw new Error(`${label} returned an unreadable response (HTTP ${res.status}).`);
    }
  };

  // Fetch Channel Overview + published videos
  const fetchChannelData = useCallback(
    async (pageToken?: string, append = false) => {
      if (append) {
        setLoadingMoreVideos(true);
      } else {
        setChannelLoading(true);
      }
      try {
        const params = new URLSearchParams({ maxResults: '24' });
        if (store.settings.youtubeChannelId) {
          params.set('channelId', store.settings.youtubeChannelId);
        } else if (channelHandleInput.trim()) {
          params.set('handle', channelHandleInput.trim());
        }
        if (pageToken) {
          params.set('pageToken', pageToken);
        }

        const res = await fetch(`/api/youtube/channel?${params.toString()}`, {
          credentials: 'same-origin',
          cache: 'no-store',
          headers: getOAuthSessionHeaders(),
        });
        const json = await safeReadJson<YouTubeChannelOverview>(res, 'YouTube channel data');

        if (append && json.connected) {
          setChannelData((prev) => {
            if (!prev) return json;
            const existingIds = new Set(prev.videos.map((v) => v.id));
            return {
              ...json,
              videos: [...prev.videos, ...json.videos.filter((v) => !existingIds.has(v.id))],
            };
          });
        } else {
          setChannelData(json);
        }
      } catch (err) {
        if (!append) {
          setChannelData({
            connected: false,
            source: 'Unavailable',
            videos: [],
            unavailableReason: (err as Error).message,
          });
        }
      } finally {
        setChannelLoading(false);
        setLoadingMoreVideos(false);
      }
    },
    [channelHandleInput, store.settings.youtubeChannelId, isOAuthConnected]
  );

  // Fetch scoped YouTube Analytics API v2 report
  const fetchScopedAnalytics = useCallback(async () => {
    setAnalyticsLoading(true);
    const { startDate, endDate } = getDateWindow(dateRange);
    try {
      const params = new URLSearchParams({ startDate, endDate });
      if (selectedVideoId) {
        params.set('videoId', selectedVideoId);
      }
      const res = await fetch(`/api/youtube/analytics?${params.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: getOAuthSessionHeaders(),
      });
      const json = await safeReadJson<YouTubeAnalyticsReport>(res, 'YouTube Analytics');
      if (selectedVideoId) {
        setVideoAnalytics(json);
      } else {
        setChannelAnalytics(json);
      }
    } catch (err) {
      const fallback: YouTubeAnalyticsReport = {
        connected: false,
        source: 'Unavailable',
        videoId: selectedVideoId,
        dateRange: { startDate, endDate },
        totals: {
          views: null,
          estimatedMinutesWatched: null,
          averageViewDuration: null,
          averageViewPercentage: null,
          subscribersGained: null,
          subscribersLost: null,
          likes: null,
          comments: null,
          shares: null,
          impressions: null,
          clickThroughRate: null,
        },
        dailyRows: [],
        unavailableMetrics: [],
        unavailableReason: (err as Error).message,
      };
      if (selectedVideoId) {
        setVideoAnalytics(fallback);
      } else {
        setChannelAnalytics(fallback);
      }
    } finally {
      setAnalyticsLoading(false);
    }
  }, [dateRange, selectedVideoId, isOAuthConnected]);

  useEffect(() => {
    void fetchChannelData();
  }, [fetchChannelData]);

  useEffect(() => {
    void fetchScopedAnalytics();
  }, [fetchScopedAnalytics]);

  useEffect(() => {
    setVideoSubTab('overview');
    setVideoMenuOpen(false);
    setVideoAiError('');
  }, [selectedVideoId]);

  const selectedVideo = useMemo<YouTubeVideoSummary | null>(() => {
    if (!selectedVideoId || !channelData?.videos) return null;
    return channelData.videos.find((v) => v.id === selectedVideoId) ?? null;
  }, [selectedVideoId, channelData?.videos]);

  const filteredVideos = useMemo(() => {
    const list = [...(channelData?.videos ?? [])];
    const q = videoSearch.trim().toLowerCase();
    const matched = q ? list.filter((v) => v.title.toLowerCase().includes(q)) : list;
    matched.sort((a, b) => {
      switch (videoSort) {
        case 'oldest':
          return new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime();
        case 'views':
          return (b.viewCount ?? -1) - (a.viewCount ?? -1);
        case 'likes':
          return (b.likeCount ?? -1) - (a.likeCount ?? -1);
        case 'comments':
          return (b.commentCount ?? -1) - (a.commentCount ?? -1);
        default:
          return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
      }
    });
    return matched;
  }, [channelData?.videos, videoSearch, videoSort]);

  const visibleVideos = showAllVideos ? filteredVideos : filteredVideos.slice(0, 3);

  // Real half-period deltas from dailyRows
  const channelDeltas = useMemo(() => {
    const rows = channelAnalytics?.connected ? channelAnalytics.dailyRows : [];
    const viewsDelta = computeHalfPeriodDelta(rows.map((r) => r.views));
    const watchDelta = computeHalfPeriodDelta(rows.map((r) => r.estimatedMinutesWatched));
    let subDelta: number | null = null;
    if (
      channelAnalytics?.connected &&
      typeof channelData?.subscriberCount === 'number' &&
      channelData.subscriberCount > 0 &&
      typeof channelAnalytics.totals.subscribersGained === 'number'
    ) {
      const net =
        channelAnalytics.totals.subscribersGained - (channelAnalytics.totals.subscribersLost ?? 0);
      subDelta = (net / channelData.subscriberCount) * 100;
    } else {
      subDelta = computeHalfPeriodDelta(rows.map((r) => r.subscribersGained));
    }
    return { viewsDelta, watchDelta, subDelta };
  }, [channelAnalytics, channelData?.subscriberCount]);

  const videoDeltas = useMemo(() => {
    const rows = videoAnalytics?.connected ? videoAnalytics.dailyRows : [];
    return {
      viewsDelta: computeHalfPeriodDelta(rows.map((r) => r.views)),
      watchDelta: computeHalfPeriodDelta(rows.map((r) => r.estimatedMinutesWatched)),
    };
  }, [videoAnalytics]);

  // Channel Performance Chart Points
  const channelChartPoints = useMemo<AreaChartPoint[]>(() => {
    if (!channelAnalytics?.connected || !channelAnalytics.dailyRows.length) return [];
    return channelAnalytics.dailyRows.map((row) => ({
      label: formatAxisTickDate(row.date),
      value:
        chartTab === 'views'
          ? row.views
          : chartTab === 'watchTime'
            ? Number((row.estimatedMinutesWatched / 60).toFixed(1))
            : row.subscribersGained,
    }));
  }, [channelAnalytics, chartTab]);

  // Video Performance Chart Points
  const videoViewsChartPoints = useMemo<AreaChartPoint[]>(() => {
    if (!videoAnalytics?.connected || !videoAnalytics.dailyRows.length) return [];
    return videoAnalytics.dailyRows.map((row) => ({
      label: formatAxisTickDate(row.date),
      value: row.views,
    }));
  }, [videoAnalytics]);

  const videoWatchChartPoints = useMemo<AreaChartPoint[]>(() => {
    if (!videoAnalytics?.connected || !videoAnalytics.dailyRows.length) return [];
    return videoAnalytics.dailyRows.map((row) => ({
      label: formatAxisTickDate(row.date),
      value: Number((row.estimatedMinutesWatched / 60).toFixed(1)),
    }));
  }, [videoAnalytics]);

  // Grounded Quick Insight (channel view)
  const computedQuickInsight = useMemo(() => {
    if (quickInsightText.trim()) return { text: quickInsightText.trim(), highlight: '' };
    if (channelDeltas.watchDelta !== null) {
      const sign = channelDeltas.watchDelta >= 0 ? '+' : '';
      const pct = `${sign}${channelDeltas.watchDelta.toFixed(1)}%`;
      return {
        text:
          channelDeltas.watchDelta >= 0
            ? `Your channel gained ${pct} watch time this period. Keep up the great content!`
            : `Watch time shifted ${pct} compared to the start of this period. Review your recent top videos.`,
        highlight: pct,
      };
    }
    if (channelData?.connected && channelData.videos.length > 0) {
      const top = [...channelData.videos].sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0))[0];
      if (top && typeof top.viewCount === 'number') {
        const viewsStr = formatCompactNumber(top.viewCount);
        return {
          text: `"${top.title.slice(0, 46)}${top.title.length > 46 ? '…' : ''}" leads your recent uploads with ${viewsStr} views.`,
          highlight: viewsStr,
        };
      }
    }
    return {
      text: isOAuthConnected
        ? 'Tap to generate a real-time Gemini insight from your YouTube channel metrics.'
        : 'Connect YouTube OAuth to unlock watch time growth and automated period insights.',
      highlight: '',
    };
  }, [quickInsightText, channelDeltas.watchDelta, channelData, isOAuthConnected]);

  // Grounded Video Key Insights (video detail view)
  const groundedVideoInsights = useMemo(() => {
    if (!selectedVideo) return [];
    const items: Array<{ text: string; emphasis?: string }> = [];
    const allViews = (channelData?.videos ?? [])
      .map((v) => v.viewCount)
      .filter((v): v is number => typeof v === 'number');
    const avgViews = allViews.length > 0 ? allViews.reduce((s, v) => s + v, 0) / allViews.length : null;

    if (typeof selectedVideo.viewCount === 'number' && avgViews && avgViews > 0) {
      const diffPct = ((selectedVideo.viewCount - avgViews) / avgViews) * 100;
      const pctLabel = `${Math.abs(diffPct).toFixed(1)}%`;
      items.push({
        text: `This video got ${pctLabel} ${diffPct >= 0 ? 'more' : 'fewer'} views compared to your previous videos.`,
        emphasis: pctLabel,
      });
    } else if (typeof selectedVideo.viewCount === 'number') {
      items.push({
        text: `This video has reached ${formatCompactNumber(selectedVideo.viewCount)} total public views.`,
      });
    }

    if (videoAnalytics?.connected && typeof videoAnalytics.totals.averageViewPercentage === 'number') {
      const pct = `${videoAnalytics.totals.averageViewPercentage.toFixed(1)}%`;
      items.push({
        text: `Audience retention is ${pct}${
          videoAnalytics.totals.averageViewPercentage >= 45 ? ', which is above average.' : '.'
        }`,
        emphasis: pct,
      });
    } else if (
      typeof selectedVideo.viewCount === 'number' &&
      selectedVideo.viewCount > 0 &&
      typeof selectedVideo.likeCount === 'number'
    ) {
      const likeRate = ((selectedVideo.likeCount / selectedVideo.viewCount) * 100).toFixed(1) + '%';
      items.push({
        text: `Engagement rate is ${likeRate} like-to-view across ${formatCompactNumber(selectedVideo.likeCount)} likes.`,
        emphasis: likeRate,
      });
    }

    const topSource = videoAnalytics?.connected
      ? [...(videoAnalytics.trafficSources ?? [])].sort((a, b) => b.percentage - a.percentage)[0]
      : null;
    if (topSource) {
      items.push({
        text: `Most viewers found this video through ${topSource.label} (${topSource.percentage.toFixed(1)}%).`,
      });
    } else if (typeof selectedVideo.commentCount === 'number') {
      items.push({
        text: `Audience discussion includes ${formatCompactNumber(selectedVideo.commentCount)} comments on YouTube.`,
      });
    }

    return items;
  }, [selectedVideo, channelData?.videos, videoAnalytics]);

  const activeVideoConversation = useMemo(() => {
    if (!selectedVideo) return null;
    return store.conversations.find((c) => c.youtubeVideoId === selectedVideo.id) ?? null;
  }, [store.conversations, selectedVideo]);

  useEffect(() => {
    if (activeVideoConversation?.messages.length) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeVideoConversation?.messages.length]);

  const handleChannelQuickInsight = async () => {
    if ((!channelData?.connected && !channelAnalytics?.connected) || quickInsightLoading) return;
    const taskId = createId('tsk');
    const controller = new AbortController();
    registerTaskAbortController(taskId, controller);
    setQuickInsightLoading(true);
    try {
      const res = await fetch('/api/gemini/analytics-insight', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          taskId,
          channelOverview: channelData?.connected ? channelData : undefined,
          analyticsReport: channelAnalytics?.connected ? channelAnalytics : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { insight?: string };
      if (res.ok && data.insight) {
        setQuickInsightText(data.insight);
      }
    } catch {
      // Ignore abort / transient failure quietly
    } finally {
      unregisterTaskAbortController(taskId);
      setQuickInsightLoading(false);
    }
  };

  const sendVideoAssistantPrompt = async (promptText: string, overrideCompareId?: string) => {
    if (!selectedVideo || !promptText.trim() || videoAiLoading) return;
    const trimmed = promptText.trim();
    const taskId = createId('tsk');
    const controller = new AbortController();
    registerTaskAbortController(taskId, controller);
    setVideoAiTaskId(taskId);
    setLocalVideoAiLoading(true);
    setVideoAiError('');

    let targetConv = activeVideoConversation;
    if (!targetConv) {
      targetConv = createConversation({
        title: `Video: ${selectedVideo.title.slice(0, 34)}`,
        contextType: 'Project Context',
        projectId: saveProjectId || undefined,
        youtubeVideoId: selectedVideo.id,
        skipSelect: true,
      });
    }

    const clientUserMsgId = createId('msg');
    const assistantMsgId = createId('msg');
    const userMsg: ChatMessage = {
      id: clientUserMsgId,
      role: 'user',
      content: trimmed,
      createdAt: new Date().toISOString(),
    };
    const nextHistory = [...targetConv.messages, userMsg];
    appendConversationMessages(targetConv.id, [userMsg], `Video: ${selectedVideo.title.slice(0, 34)}`);
    if (promptText === videoPromptInput) {
      setVideoPromptInput('');
    }

    const chosenCompareId = overrideCompareId ?? compareVideoId;
    const compareVideo = chosenCompareId
      ? channelData?.videos.find((v) => v.id === chosenCompareId) ?? null
      : null;

    try {
      const res = await fetch('/api/gemini/video-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          taskId,
          conversationId: targetConv.id,
          clientUserMsgId,
          assistantMsgId,
          video: selectedVideo,
          videoAnalytics: videoAnalytics?.connected ? videoAnalytics : undefined,
          channelOverview: channelData?.connected
            ? {
                title: channelData.title,
                subscriberCount: channelData.subscriberCount,
                viewCount: channelData.viewCount,
                videoCount: channelData.videoCount,
                recentVideosSample: channelData.videos.slice(0, 10).map((v) => ({
                  id: v.id,
                  title: v.title,
                  viewCount: v.viewCount,
                  likeCount: v.likeCount,
                  commentCount: v.commentCount,
                  publishedAt: v.publishedAt,
                })),
              }
            : undefined,
          compareVideo,
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
          selectedReferenceIds: activeReferenceIds,
          projectId: saveProjectId || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        text?: string;
        usage?: ChatMessage['usage'];
        referencedIds?: string[];
        revision?: number;
        cancelled?: boolean;
        error?: string;
      };
      if (res.status === 499 || data.cancelled) return;
      if (!res.ok || data.error) {
        const errMsg = data.error || `Request failed (${res.status})`;
        setVideoAiError(errMsg);
        appendConversationMessages(targetConv.id, [
          {
            id: assistantMsgId,
            role: 'assistant',
            content: errMsg,
            createdAt: new Date().toISOString(),
            isError: true,
          },
        ]);
      } else {
        appendConversationMessages(targetConv.id, [
          {
            id: assistantMsgId,
            role: 'assistant',
            content: data.text || 'No analysis returned.',
            usage: data.usage,
            referencedIds: data.referencedIds,
            createdAt: new Date().toISOString(),
          },
        ]);
        if (typeof data.revision === 'number') {
          void syncLatestStoreFromServer();
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const errMsg = (err as Error).message;
        setVideoAiError(errMsg);
        appendConversationMessages(targetConv.id, [
          {
            id: assistantMsgId,
            role: 'assistant',
            content: `Network error: ${errMsg}`,
            createdAt: new Date().toISOString(),
            isError: true,
          },
        ]);
      }
    } finally {
      unregisterTaskAbortController(taskId);
      setLocalVideoAiLoading(false);
    }
  };

  const handleSaveVideoAnalysis = () => {
    if (!selectedVideo) return;
    const latestAi = [...(activeVideoConversation?.messages ?? [])]
      .reverse()
      .find((m) => m.role === 'assistant' && !m.isError);

    const lines: string[] = [
      `# ${selectedVideo.title}`,
      `Published: ${formatShortDate(selectedVideo.publishedAt)} · Duration: ${formatIsoDuration(selectedVideo.duration)}`,
      `Views: ${typeof selectedVideo.viewCount === 'number' ? selectedVideo.viewCount.toLocaleString() : '—'} · Likes: ${typeof selectedVideo.likeCount === 'number' ? selectedVideo.likeCount.toLocaleString() : '—'} · Comments: ${typeof selectedVideo.commentCount === 'number' ? selectedVideo.commentCount.toLocaleString() : '—'}`,
      '',
    ];

    if (videoAnalytics?.connected) {
      lines.push(
        `## ${DATE_RANGE_LABELS[dateRange]} Metrics`,
        `- Watch Time: ${formatHoursCompact(videoAnalytics.totals.estimatedMinutesWatched)} hrs`,
        `- Avg View Duration: ${formatDurationSeconds(videoAnalytics.totals.averageViewDuration)}`,
        `- Avg Viewed: ${typeof videoAnalytics.totals.averageViewPercentage === 'number' ? `${videoAnalytics.totals.averageViewPercentage.toFixed(1)}%` : '—'}`,
        ''
      );
    }

    if (groundedVideoInsights.length) {
      lines.push('## Key Insights', ...groundedVideoInsights.map((b) => `- ${b.text}`), '');
    }

    if (latestAi) {
      lines.push('## AI Assistant Summary', latestAi.content, '');
    }

    createNote({
      title: `Analysis: ${selectedVideo.title.slice(0, 48)}`,
      content: lines.join('\n'),
      projectId: saveProjectId || undefined,
      youtubeVideoId: selectedVideo.id,
      pinned: false,
    });

    setSaveModalOpen(false);
    setSaveNotice('Saved to your studio notes.');
    window.setTimeout(() => setSaveNotice(''), 3000);
  };

  const handleSaveChannelHandle = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = channelHandleInput.trim() || '@CuriousPsychty';
    const normalized = cleaned.startsWith('@') || cleaned.startsWith('UC') ? cleaned : `@${cleaned}`;
    setChannelHandleInput(normalized);
    updateSettings({
      youtubeChannelHandle: normalized.startsWith('@') ? normalized : store.settings.youtubeChannelHandle,
      youtubeChannelId: normalized.startsWith('UC') ? normalized : '',
    });
    setHandleModalOpen(false);
  };

  const similarVideos = useMemo(() => {
    if (!selectedVideo || !channelData?.videos) return [];
    return channelData.videos
      .filter((v) => v.id !== selectedVideo.id)
      .sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0))
      .slice(0, 6);
  }, [selectedVideo, channelData?.videos]);

  const watchUrl =
    selectedVideo?.watchUrl && isSafeHttpUrl(selectedVideo.watchUrl)
      ? selectedVideo.watchUrl
      : selectedVideo
        ? `https://www.youtube.com/watch?v=${encodeURIComponent(selectedVideo.id)}`
        : '#';

  /* ============================================================================
   * VIEW 2: VIDEO DETAIL ANALYTICS (Matches Screenshot 1)
   * ========================================================================== */
  if (selectedVideo) {
    const videoViewsDisplay =
      videoAnalytics?.connected && typeof videoAnalytics.totals.views === 'number'
        ? formatCompactNumber(videoAnalytics.totals.views)
        : typeof selectedVideo.viewCount === 'number'
          ? formatCompactNumber(selectedVideo.viewCount)
          : '—';

    const videoWatchHoursDisplay =
      videoAnalytics?.connected && typeof videoAnalytics.totals.estimatedMinutesWatched === 'number'
        ? formatHoursCompact(videoAnalytics.totals.estimatedMinutesWatched)
        : '—';

    const videoAvgDurDisplay =
      videoAnalytics?.connected && typeof videoAnalytics.totals.averageViewDuration === 'number'
        ? formatDurationSeconds(videoAnalytics.totals.averageViewDuration)
        : '—';

    const videoAvgPctDisplay =
      videoAnalytics?.connected && typeof videoAnalytics.totals.averageViewPercentage === 'number'
        ? `${videoAnalytics.totals.averageViewPercentage.toFixed(1)}%`
        : '—';

    const videoMessages = activeVideoConversation?.messages ?? [];
    const durationText = formatIsoDuration(selectedVideo.duration);
    const publishedText = formatShortDate(selectedVideo.publishedAt);
    const thumbSrc =
      selectedVideo.thumbnailUrl && isSafeImageSrc(selectedVideo.thumbnailUrl)
        ? selectedVideo.thumbnailUrl
        : null;

    const likeRate =
      typeof selectedVideo.viewCount === 'number' &&
      selectedVideo.viewCount > 0 &&
      typeof selectedVideo.likeCount === 'number'
        ? `${((selectedVideo.likeCount / selectedVideo.viewCount) * 100).toFixed(2)}%`
        : '—';

    const commentRate =
      typeof selectedVideo.viewCount === 'number' &&
      selectedVideo.viewCount > 0 &&
      typeof selectedVideo.commentCount === 'number'
        ? `${((selectedVideo.commentCount / selectedVideo.viewCount) * 100).toFixed(2)}%`
        : '—';

    const QUICK_PROMPTS = [
      { label: 'Why is this video performing well?', action: 'prompt' as const },
      { label: 'What can I improve in this video?', action: 'prompt' as const },
      { label: "What's the best next topic for my channel?", action: 'prompt' as const },
      { label: 'Compare this video with another one.', action: 'compare' as const },
    ];

    return (
      <div className="w-full max-w-5xl mx-auto px-3 sm:px-5 pt-2 pb-10 space-y-3.5 text-white">
        {/* Back to Analytics */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSelectedVideoId(null)}
            className="inline-flex items-center gap-2 text-xs sm:text-[13px] font-medium text-zinc-200 hover:text-white transition-colors py-1"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Analytics</span>
          </button>

          {!isOAuthConnected && (
            <button
              type="button"
              onClick={connectYouTubeOAuth}
              disabled={oauthConnecting}
              className="px-3 py-1 rounded-full border border-white/15 bg-[#121215] text-[11px] font-medium text-zinc-200 hover:bg-white hover:text-black transition-colors disabled:opacity-50"
            >
              {oauthConnecting ? 'Connecting...' : 'Connect OAuth'}
            </button>
          )}
        </div>

        {/* Video Hero Header Row */}
        <div className="flex items-start gap-3 sm:gap-4">
          <div className="relative w-[132px] sm:w-[196px] aspect-video rounded-xl overflow-hidden bg-zinc-900 border border-white/10 shrink-0">
            {thumbSrc ? (
              <img
                src={thumbSrc}
                alt={selectedVideo.title}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-[#121215]">
                <Play className="w-6 h-6 text-zinc-600" />
              </div>
            )}
            {durationText && durationText !== '—' && (
              <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] sm:text-[11px] font-semibold text-white tabular-nums">
                <Play className="w-2.5 h-2.5 fill-white" />
                {durationText}
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1 pt-0.5">
            <h1 className="text-[15px] sm:text-xl font-bold text-white leading-snug line-clamp-2 tracking-tight">
              {selectedVideo.title}
            </h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs text-zinc-300 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-zinc-400" />
                {publishedText}
              </span>
              <span className="text-zinc-600">•</span>
              <span>{durationText}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] sm:text-xs text-zinc-300 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Eye className="w-3.5 h-3.5 text-zinc-400" />
                {typeof selectedVideo.viewCount === 'number'
                  ? `${formatCompactNumber(selectedVideo.viewCount)} views`
                  : '—'}
              </span>
              <span className="text-zinc-600">•</span>
              <span className="inline-flex items-center gap-1">
                <ThumbsUp className="w-3.5 h-3.5 text-zinc-400" />
                {typeof selectedVideo.likeCount === 'number'
                  ? formatCompactNumber(selectedVideo.likeCount)
                  : '—'}
              </span>
              <span className="text-zinc-600">•</span>
              <span className="inline-flex items-center gap-1">
                <MessageSquare className="w-3.5 h-3.5 text-zinc-400" />
                {typeof selectedVideo.commentCount === 'number'
                  ? formatCompactNumber(selectedVideo.commentCount)
                  : '—'}
              </span>
            </div>
          </div>

          <div className="relative shrink-0">
            <button
              type="button"
              aria-label="Video actions"
              onClick={() => setVideoMenuOpen((v) => !v)}
              className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/10 transition-colors"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            {videoMenuOpen && (
              <div className="absolute right-0 mt-1 w-44 rounded-xl bg-[#141418] border border-white/15 shadow-2xl py-1 z-30 text-xs">
                <a
                  href={watchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setVideoMenuOpen(false)}
                  className="flex items-center gap-2 px-3 py-2 text-zinc-200 hover:bg-white/10"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>View on YouTube</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setVideoMenuOpen(false);
                    setSaveModalOpen(true);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-zinc-200 hover:bg-white/10 text-left"
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  <span>Save This Analysis</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVideoMenuOpen(false);
                    void switchYouTubeOAuthAccount();
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-zinc-200 hover:bg-white/10 text-left"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Switch Account</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVideoMenuOpen(false);
                    void fetchScopedAnalytics();
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-zinc-200 hover:bg-white/10 text-left"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Refresh Metrics</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {oauthError && (
          <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-400/20 rounded-xl px-3 py-2">
            {oauthError}
          </p>
        )}

        {/* Segmented Tab Bar */}
        <div className="rounded-full bg-[#0a0a0c] border border-white/[0.12] p-1 flex items-center overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'overview', label: 'Overview', icon: MiniBarsIcon },
              { id: 'audience', label: 'Audience', icon: Users },
              { id: 'engagement', label: 'Engagement', icon: Heart },
              { id: 'similar', label: 'Similar Videos', icon: SquarePlayOutlineIcon },
            ] as const
          ).map((tab, idx) => {
            const Icon = tab.icon;
            const active = videoSubTab === tab.id;
            return (
              <React.Fragment key={tab.id}>
                {idx > 0 && !active && videoSubTab !== (['overview', 'audience', 'engagement', 'similar'][idx - 1]) && (
                  <span className="w-px h-4 bg-white/10 shrink-0" aria-hidden="true" />
                )}
                <button
                  type="button"
                  onClick={() => setVideoSubTab(tab.id)}
                  className={`flex-1 min-w-fit inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 rounded-full text-[11px] sm:text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-white text-black font-semibold'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              </React.Fragment>
            );
          })}
        </div>

        {/* 2-Column Main Workspace (exact Image 1 structure; stacks cleanly on small phones) */}
        <div className="grid grid-cols-1 md:grid-cols-[1.6fr_1fr] gap-3 items-start">
          {/* LEFT COLUMN */}
          <div className="space-y-3 min-w-0">
            {videoSubTab === 'overview' && (
              <>
                {/* Performance Overview Card */}
                <section className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-3.5 sm:p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <MiniBarsIcon className="w-4 h-4 text-white shrink-0" />
                      <h2 className="text-sm sm:text-[15px] font-semibold text-white truncate">
                        Performance Overview
                      </h2>
                    </div>
                    <DateRangeSelect value={dateRange} onChange={setDateRange} compact />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl bg-[#0f0f12] border border-white/[0.08] p-3 sm:p-3.5">
                      <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-zinc-300">
                        <Eye className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                        <span className="truncate">Views</span>
                      </div>
                      <p className="mt-1.5 text-xl sm:text-2xl font-bold text-white tabular-nums tracking-tight">
                        {videoViewsDisplay}
                      </p>
                      <div className="mt-1 min-h-[16px]">
                        <DeltaBadge value={videoDeltas.viewsDelta} />
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#0f0f12] border border-white/[0.08] p-3 sm:p-3.5">
                      <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-zinc-300">
                        <Clock className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                        <span className="truncate">Watch Time (Hours)</span>
                      </div>
                      <p className="mt-1.5 text-xl sm:text-2xl font-bold text-white tabular-nums tracking-tight">
                        {videoWatchHoursDisplay}
                      </p>
                      <div className="mt-1 min-h-[16px]">
                        <DeltaBadge value={videoDeltas.watchDelta} />
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#0f0f12] border border-white/[0.08] p-3 sm:p-3.5">
                      <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-zinc-300">
                        <Play className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                        <span className="truncate">Average View Duration</span>
                      </div>
                      <p className="mt-1.5 text-xl sm:text-2xl font-bold text-white tabular-nums tracking-tight">
                        {videoAvgDurDisplay}
                      </p>
                      <div className="mt-1 min-h-[16px]" />
                    </div>

                    <div className="rounded-xl bg-[#0f0f12] border border-white/[0.08] p-3 sm:p-3.5">
                      <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-zinc-300">
                        <span className="text-xs font-bold text-zinc-300 leading-none">%</span>
                        <span className="truncate">Avg. Viewed</span>
                      </div>
                      <p className="mt-1.5 text-xl sm:text-2xl font-bold text-white tabular-nums tracking-tight">
                        {videoAvgPctDisplay}
                      </p>
                      <div className="mt-1 min-h-[16px]" />
                    </div>
                  </div>
                </section>

                {/* Views Over Time Card */}
                <section className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-3.5 sm:p-4 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-white" />
                    <h2 className="text-sm sm:text-[15px] font-semibold text-white">Views Over Time</h2>
                  </div>
                  <MonochromeAreaChart
                    points={videoViewsChartPoints}
                    formatValue={(v) => formatCompactNumber(v)}
                    height={190}
                    loading={analyticsLoading}
                    gradientId="video-views-grad"
                    emptyTitle={`Connect OAuth to view daily performance (${DATE_RANGE_LABELS[dateRange]}).`}
                    emptyAction={
                      !isOAuthConnected ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={connectYouTubeOAuth}
                            disabled={oauthConnecting}
                            className="px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors disabled:opacity-50"
                          >
                            {oauthConnecting ? 'Connecting...' : 'Connect OAuth'}
                          </button>
                          <button
                            type="button"
                            onClick={switchYouTubeOAuthAccount}
                            disabled={oauthConnecting}
                            className="px-3 py-1.5 rounded-full border border-white/15 text-xs text-zinc-200 hover:bg-white/10 transition-colors disabled:opacity-50"
                          >
                            Switch Account
                          </button>
                        </div>
                      ) : undefined
                    }
                  />
                </section>

                {/* Key Insights Card */}
                <section className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-3.5 sm:p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Lightbulb className="w-4 h-4 text-white" />
                      <h2 className="text-sm sm:text-[15px] font-semibold text-white">Key Insights</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setInsightsModalOpen(true)}
                      className="inline-flex items-center gap-1 text-[11px] sm:text-xs font-medium text-zinc-200 hover:text-white transition-colors"
                    >
                      <span>View More</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <ul className="space-y-2 pl-4 list-disc marker:text-zinc-300 text-xs sm:text-[13px] text-zinc-200 leading-relaxed">
                    {groundedVideoInsights.length > 0 ? (
                      groundedVideoInsights.map((item, idx) => (
                        <li key={idx}>
                          {item.emphasis && item.text.includes(item.emphasis) ? (
                            <>
                              {item.text.split(item.emphasis)[0]}
                              <span className="underline decoration-zinc-400 underline-offset-2 text-white font-medium">
                                {item.emphasis}
                              </span>
                              {item.text.split(item.emphasis).slice(1).join(item.emphasis)}
                            </>
                          ) : (
                            item.text
                          )}
                        </li>
                      ))
                    ) : (
                      <li className="text-zinc-400">
                        Connect YouTube OAuth to calculate retention and traffic insights for this video.
                      </li>
                    )}
                  </ul>
                </section>

                {/* Traffic Sources Card */}
                <section className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-3.5 sm:p-4 space-y-3">
                  <h2 className="text-sm sm:text-[15px] font-semibold text-white">Traffic Sources</h2>
                  {videoAnalytics?.connected &&
                  videoAnalytics.trafficSources &&
                  videoAnalytics.trafficSources.length > 0 ? (
                    <MonochromeDonutChart sources={videoAnalytics.trafficSources} />
                  ) : (
                    <div className="flex items-center justify-between gap-3 py-2 text-xs text-zinc-400">
                      <span>
                        {isOAuthConnected
                          ? 'No traffic source breakdown returned for this date range.'
                          : 'Connect OAuth to reveal top traffic sources (YouTube Search, Suggested Videos, Browse Features).'}
                      </span>
                      {!isOAuthConnected && (
                        <button
                          type="button"
                          onClick={connectYouTubeOAuth}
                          disabled={oauthConnecting}
                          className="shrink-0 px-3 py-1.5 rounded-full border border-white/15 bg-[#121215] text-[11px] font-medium text-white hover:bg-white hover:text-black transition-colors"
                        >
                          Connect
                        </button>
                      )}
                    </div>
                  )}
                </section>
              </>
            )}

            {videoSubTab === 'audience' && (
              <>
                <RetentionCurveCard
                  retention={videoAnalytics?.audienceRetention}
                  isOAuthConnected={isOAuthConnected}
                  oauthConnecting={oauthConnecting}
                  onConnectOAuth={connectYouTubeOAuth}
                />
                <section className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-4 grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div className="rounded-xl bg-[#0f0f12] border border-white/[0.08] p-3">
                    <p className="text-[11px] text-zinc-400">Subscribers Gained</p>
                    <p className="mt-1 text-lg font-bold text-white tabular-nums">
                      {videoAnalytics?.connected && typeof videoAnalytics.totals.subscribersGained === 'number'
                        ? `+${formatCompactNumber(videoAnalytics.totals.subscribersGained)}`
                        : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#0f0f12] border border-white/[0.08] p-3">
                    <p className="text-[11px] text-zinc-400">Subscribers Lost</p>
                    <p className="mt-1 text-lg font-bold text-white tabular-nums">
                      {videoAnalytics?.connected && typeof videoAnalytics.totals.subscribersLost === 'number'
                        ? formatCompactNumber(videoAnalytics.totals.subscribersLost)
                        : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#0f0f12] border border-white/[0.08] p-3 col-span-2 sm:col-span-1">
                    <p className="text-[11px] text-zinc-400">Avg. % Viewed</p>
                    <p className="mt-1 text-lg font-bold text-white tabular-nums">{videoAvgPctDisplay}</p>
                  </div>
                </section>
              </>
            )}

            {videoSubTab === 'engagement' && (
              <>
                <section className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-4 grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div className="rounded-xl bg-[#0f0f12] border border-white/[0.08] p-3">
                    <p className="text-[11px] text-zinc-400">Likes</p>
                    <p className="mt-1 text-lg font-bold text-white tabular-nums">
                      {typeof selectedVideo.likeCount === 'number'
                        ? formatCompactNumber(selectedVideo.likeCount)
                        : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#0f0f12] border border-white/[0.08] p-3">
                    <p className="text-[11px] text-zinc-400">Comments</p>
                    <p className="mt-1 text-lg font-bold text-white tabular-nums">
                      {typeof selectedVideo.commentCount === 'number'
                        ? formatCompactNumber(selectedVideo.commentCount)
                        : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#0f0f12] border border-white/[0.08] p-3">
                    <p className="text-[11px] text-zinc-400">Shares</p>
                    <p className="mt-1 text-lg font-bold text-white tabular-nums">
                      {videoAnalytics?.connected && typeof videoAnalytics.totals.shares === 'number'
                        ? formatCompactNumber(videoAnalytics.totals.shares)
                        : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#0f0f12] border border-white/[0.08] p-3">
                    <p className="text-[11px] text-zinc-400">Like / View Rate</p>
                    <p className="mt-1 text-lg font-bold text-white tabular-nums">{likeRate}</p>
                  </div>
                  <div className="rounded-xl bg-[#0f0f12] border border-white/[0.08] p-3 col-span-2 sm:col-span-2">
                    <p className="text-[11px] text-zinc-400">Comment / View Rate</p>
                    <p className="mt-1 text-lg font-bold text-white tabular-nums">{commentRate}</p>
                  </div>
                </section>
                <section className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-4 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-white" />
                    <h3 className="text-sm font-semibold text-white">Watch Time (Hours) Over Time</h3>
                  </div>
                  <MonochromeAreaChart
                    points={videoWatchChartPoints}
                    formatValue={(v) => `${v >= 1000 ? formatCompactNumber(v) : v.toFixed(1)}h`}
                    height={185}
                    loading={analyticsLoading}
                    gradientId="video-watch-grad"
                    emptyTitle="Connect YouTube OAuth to view daily watch time hours."
                  />
                </section>
              </>
            )}

            {videoSubTab === 'similar' && (
              <section className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-4 space-y-3">
                <h2 className="text-sm sm:text-[15px] font-semibold text-white">
                  Compare With Channel Videos
                </h2>
                {similarVideos.length > 0 ? (
                  <div className="divide-y divide-white/[0.08]">
                    {similarVideos.map((v) => {
                      const vThumb = v.thumbnailUrl && isSafeImageSrc(v.thumbnailUrl) ? v.thumbnailUrl : null;
                      return (
                        <div
                          key={v.id}
                          className="py-2.5 first:pt-0 last:pb-0 flex items-center gap-3"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedVideoId(v.id)}
                            className="flex items-center gap-3 min-w-0 flex-1 text-left group"
                          >
                            <div className="w-24 aspect-video rounded-lg overflow-hidden bg-zinc-900 shrink-0">
                              {vThumb && (
                                <img src={vThumb} alt={v.title} className="w-full h-full object-cover" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs sm:text-[13px] font-semibold text-white line-clamp-2 group-hover:underline">
                                {v.title}
                              </p>
                              <p className="text-[11px] text-zinc-400 mt-1 tabular-nums">
                                {typeof v.viewCount === 'number'
                                  ? `${formatCompactNumber(v.viewCount)} views`
                                  : '—'}{' '}
                                · {formatShortDate(v.publishedAt)}
                              </p>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCompareVideoId(v.id);
                              void sendVideoAssistantPrompt(
                                `Compare "${selectedVideo.title}" against "${v.title}" using their real performance metrics.`,
                                v.id
                              );
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-white/15 bg-[#121215] text-[11px] font-medium text-zinc-200 hover:bg-white hover:text-black transition-colors shrink-0"
                          >
                            Compare
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-zinc-400">No other channel videos loaded yet.</p>
                )}
              </section>
            )}
          </div>

          {/* RIGHT COLUMN: Video Details + AI Assistant */}
          <div className="space-y-3 min-w-0">
            {/* Video Details Card */}
            <section className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-3.5 sm:p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm sm:text-[15px] font-semibold text-white">Video Details</h2>
                <Info className="w-4 h-4 text-zinc-400 shrink-0" />
              </div>

              <div className="flex items-start gap-2.5">
                <div className="w-14 h-14 rounded-xl overflow-hidden bg-zinc-900 border border-white/10 shrink-0">
                  {thumbSrc ? (
                    <img
                      src={thumbSrc}
                      alt={selectedVideo.title}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Play className="w-4 h-4 text-zinc-600" />
                    </div>
                  )}
                </div>
                <p className="text-xs font-medium text-zinc-100 leading-snug line-clamp-3 min-w-0">
                  {selectedVideo.title}
                </p>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-start gap-2.5">
                  <Calendar className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[11px] text-zinc-400">Published</p>
                    <p className="text-zinc-100 font-medium tabular-nums">{publishedText}</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Clock className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[11px] text-zinc-400">Duration</p>
                    <p className="text-zinc-100 font-medium tabular-nums">{durationText}</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Eye className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[11px] text-zinc-400">Visibility</p>
                    <p className="text-zinc-100 font-medium">
                      {formatVisibility(selectedVideo.privacyStatus)}
                    </p>
                  </div>
                </div>
              </div>

              <a
                href={watchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.18] bg-[#121215] text-xs font-medium text-white hover:bg-white hover:text-black transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>View on YouTube</span>
              </a>
            </section>

            {/* AI Assistant Card */}
            <section className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-3.5 sm:p-4 space-y-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-[#121215] border border-white/15 flex items-center justify-center shrink-0">
                  <AssistantBotEmblem className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-white leading-tight">AI Assistant</h2>
                  <p className="mt-0.5 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#4ade80]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#4ade80]" />
                    <span>{apiStatus.geminiConfigured ? 'Online' : 'Offline'}</span>
                  </p>
                </div>
              </div>

              <p className="text-xs text-zinc-300 leading-relaxed">
                Ask me anything about this video&apos;s performance, strategy, or how to improve it.
              </p>

              {/* Stacked quick prompt buttons */}
              <div className="space-y-2">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    disabled={videoAiLoading}
                    onClick={() => {
                      if (q.action === 'compare') {
                        setCompareModalOpen(true);
                      } else {
                        void sendVideoAssistantPrompt(q.label);
                      }
                    }}
                    className="w-full flex items-start gap-2.5 text-left px-3 py-2.5 rounded-xl bg-[#121215] border border-white/[0.09] hover:border-white/25 hover:bg-[#17171c] text-xs text-zinc-100 leading-snug transition-colors disabled:opacity-50"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5 text-zinc-300 shrink-0 mt-0.5" />
                    <span>{q.label}</span>
                  </button>
                ))}
              </div>

              {/* Conversation Thread when messages exist */}
              {videoMessages.length > 0 && (
                <div className="max-h-64 overflow-y-auto space-y-2.5 pt-2 border-t border-white/[0.08] pr-0.5">
                  {videoMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`rounded-xl px-3 py-2 text-xs leading-relaxed ${
                        msg.role === 'user'
                          ? 'bg-white text-black font-medium ml-4'
                          : 'bg-[#121215] border border-white/[0.08] text-zinc-200'
                      }`}
                    >
                      {msg.role === 'assistant' ? (
                        <div className="space-y-1.5">
                          <AiMarkdownRenderer content={msg.content} />
                          <button
                            type="button"
                            onClick={async () => {
                              await copyAiText(msg.content);
                              setCopiedVideoMsgId(msg.id);
                              window.setTimeout(() => setCopiedVideoMsgId(null), 1600);
                            }}
                            className="inline-flex items-center gap-1 text-[10px] text-zinc-400 hover:text-white"
                          >
                            {copiedVideoMsgId === msg.id ? (
                              <>
                                <Check className="w-3 h-3 text-[#4ade80]" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                      ) : (
                        <p>{msg.content}</p>
                      )}
                    </div>
                  ))}
                  {videoAiLoading && activeVideoTask && (
                    <AiLiveProgress
                      task={activeVideoTask}
                      compact
                      cancelling={Boolean(cancellingTaskIds[activeVideoTask.id])}
                      onCancel={() => void cancelTask(activeVideoTask.id)}
                    />
                  )}
                  <div ref={chatEndRef} />
                </div>
              )}

              {videoAiError && (
                <p className="text-[11px] text-red-400 leading-snug">{videoAiError}</p>
              )}

              {/* Bottom input bar */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendVideoAssistantPrompt(videoPromptInput);
                }}
                className="flex items-center gap-1.5 rounded-full bg-[#121215] border border-white/[0.12] pl-2.5 pr-1.5 py-1.5 focus-within:border-white/30 transition-colors"
              >
                <button
                  type="button"
                  aria-label="Attach references"
                  onClick={() => setRefsModalOpen(true)}
                  className={`p-1 rounded-full transition-colors shrink-0 ${
                    activeReferenceIds.length > 0
                      ? 'text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Paperclip className="w-3.5 h-3.5" />
                </button>
                <input
                  type="text"
                  value={videoPromptInput}
                  onChange={(e) => setVideoPromptInput(e.target.value)}
                  placeholder="Ask a question..."
                  className="flex-1 min-w-0 bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
                />
                <button
                  type="submit"
                  aria-label="Send question"
                  disabled={videoAiLoading || !videoPromptInput.trim()}
                  className="w-7 h-7 rounded-full bg-[#1f1f25] border border-white/15 flex items-center justify-center text-white hover:bg-white hover:text-black transition-colors disabled:opacity-40 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </section>
          </div>
        </div>

        {/* Bottom Save This Analysis Bar */}
        <section className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Bookmark className="w-5 h-5 text-white shrink-0" />
            <div className="min-w-0">
              <p className="text-xs sm:text-[13px] font-semibold text-white">Save This Analysis</p>
              <p className="text-[11px] text-zinc-400 truncate">
                {saveNotice || 'Save this analysis to your project or notes.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSaveModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-white/[0.18] bg-[#121215] text-xs font-medium text-white hover:bg-white hover:text-black transition-colors shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>
        </section>

        {/* Save Analysis Modal */}
        <StudioModal
          open={saveModalOpen}
          onClose={() => setSaveModalOpen(false)}
          title="Save This Analysis"
          subtitle="Store metrics, insights, and the latest AI response in your notes."
          maxWidth="max-w-sm"
        >
          <div className="space-y-3 text-xs">
            <label className="block space-y-1.5">
              <span className="text-zinc-300 font-medium">Link to Project (optional)</span>
              <select
                value={saveProjectId}
                onChange={(e) => setSaveProjectId(e.target.value)}
                className="w-full rounded-xl bg-[#111114] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-white/35"
              >
                <option value="">General Studio Notes</option>
                {store.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setSaveModalOpen(false)}
                className="px-3 py-2 rounded-xl text-zinc-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveVideoAnalysis}
                className="px-4 py-2 rounded-xl bg-white text-black font-semibold hover:bg-zinc-200 transition-colors"
              >
                Save Note
              </button>
            </div>
          </div>
        </StudioModal>

        {/* Compare Video Modal */}
        <StudioModal
          open={compareModalOpen}
          onClose={() => setCompareModalOpen(false)}
          title="Compare Video"
          subtitle="Pick another uploaded video to benchmark against this one."
          maxWidth="max-w-md"
        >
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {similarVideos.length > 0 ? (
              similarVideos.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    setCompareVideoId(v.id);
                    setCompareModalOpen(false);
                    void sendVideoAssistantPrompt(
                      `Compare "${selectedVideo.title}" with "${v.title}" and explain what drives the performance difference.`,
                      v.id
                    );
                  }}
                  className="w-full flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#111114] border border-white/10 hover:border-white/30 text-left text-xs transition-colors"
                >
                  <span className="text-white font-medium line-clamp-1">{v.title}</span>
                  <span className="text-zinc-400 tabular-nums shrink-0">
                    {typeof v.viewCount === 'number' ? formatCompactNumber(v.viewCount) : '—'}
                  </span>
                </button>
              ))
            ) : (
              <p className="text-xs text-zinc-400">No additional channel videos available yet.</p>
            )}
          </div>
        </StudioModal>

        {/* Reference Picker Modal */}
        <StudioModal
          open={refsModalOpen}
          onClose={() => setRefsModalOpen(false)}
          title="Attach Reference Context"
          subtitle="Selected references are included in AI Assistant video analysis."
          maxWidth="max-w-md"
        >
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {store.references.length > 0 ? (
              store.references.map((ref) => (
                <button
                  key={ref.id}
                  type="button"
                  onClick={() => toggleReferenceAiSelection(ref.id)}
                  className={`w-full flex items-center justify-between gap-2 p-2.5 rounded-xl border text-left text-xs transition-colors ${
                    ref.selectedForAi
                      ? 'bg-white/10 border-white/40 text-white'
                      : 'bg-[#111114] border-white/10 text-zinc-300 hover:border-white/25'
                  }`}
                >
                  <span className="truncate">{ref.title}</span>
                  {ref.selectedForAi && <Check className="w-3.5 h-3.5 text-white shrink-0" />}
                </button>
              ))
            ) : (
              <p className="text-xs text-zinc-400">No references saved in your library yet.</p>
            )}
          </div>
        </StudioModal>

        {/* Expanded Insights Modal */}
        <StudioModal
          open={insightsModalOpen}
          onClose={() => setInsightsModalOpen(false)}
          title="Key Insights"
          subtitle={selectedVideo.title}
          maxWidth="max-w-md"
        >
          <div className="space-y-3 text-xs text-zinc-200 leading-relaxed">
            <ul className="space-y-2 pl-4 list-disc">
              {groundedVideoInsights.map((b, i) => (
                <li key={i}>{b.text}</li>
              ))}
              <li>
                Like-to-view rate: <span className="text-white font-semibold">{likeRate}</span>
              </li>
              <li>
                Comment-to-view rate: <span className="text-white font-semibold">{commentRate}</span>
              </li>
            </ul>
            <button
              type="button"
              onClick={() => {
                setInsightsModalOpen(false);
                void sendVideoAssistantPrompt(
                  'Give me a deeper breakdown of the top 3 strengths and top 3 improvements for this video based on its real metrics.'
                );
              }}
              className="w-full py-2.5 rounded-xl bg-white text-black font-semibold hover:bg-zinc-200 transition-colors inline-flex items-center justify-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Ask AI for Deep Breakdown</span>
            </button>
          </div>
        </StudioModal>
      </div>
    );
  }

  /* ============================================================================
   * VIEW 1: MAIN YOUTUBE ANALYTICS OVERVIEW (Matches Screenshots 2 & 3)
   * ========================================================================== */
  const channelTitle =
    channelData?.title || apiStatus.youtubeChannelTitle || 'CuriousPsychty';
  const channelHandle =
    channelData?.handle ||
    apiStatus.youtubeChannelHandle ||
    store.settings.youtubeChannelHandle ||
    '@CuriousPsychty';
  const channelAvatar =
    channelData?.avatarUrl && isSafeImageSrc(channelData.avatarUrl)
      ? channelData.avatarUrl
      : null;

  const totalSubsDisplay =
    typeof channelData?.subscriberCount === 'number'
      ? formatCompactNumber(channelData.subscriberCount)
      : '—';

  const totalViewsDisplay =
    channelAnalytics?.connected && typeof channelAnalytics.totals.views === 'number'
      ? formatCompactNumber(channelAnalytics.totals.views)
      : typeof channelData?.viewCount === 'number'
        ? formatCompactNumber(channelData.viewCount)
        : '—';

  const watchTimeHoursDisplay =
    channelAnalytics?.connected && typeof channelAnalytics.totals.estimatedMinutesWatched === 'number'
      ? formatHoursCompact(channelAnalytics.totals.estimatedMinutesWatched)
      : '—';

  const publishedCountDisplay =
    typeof channelData?.videoCount === 'number'
      ? channelData.videoCount.toLocaleString()
      : channelData?.videos.length
        ? String(channelData.videos.length)
        : '—';

  return (
    <div className="w-full max-w-4xl mx-auto px-3 sm:px-5 pt-2 pb-10 space-y-3.5 text-white">
      {/* Header Row */}
      <header className="flex items-center justify-between gap-3 py-1">
        <div className="flex items-center gap-3 min-w-0">
          <YouTubeWhiteBadge className="w-11 h-8 sm:w-12 sm:h-9 rounded-[10px]" />
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white leading-tight truncate">
              YouTube Analytics
            </h1>
            <p className="text-xs sm:text-[13px] text-zinc-400 leading-snug">
              Track. Understand. Grow.
            </p>
          </div>
        </div>
        <DateRangeSelect value={dateRange} onChange={setDateRange} />
      </header>

      {/* Channel Overview Card */}
      <section className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-4 sm:p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MiniBarsIcon className="w-4 h-4 text-white" />
            <h2 className="text-sm sm:text-[15px] font-semibold text-white">Channel Overview</h2>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Refresh analytics"
              onClick={() => {
                void fetchChannelData();
                void fetchScopedAnalytics();
              }}
              className="p-1.5 rounded-full text-zinc-500 hover:text-white hover:bg-white/10 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${channelLoading || analyticsLoading ? 'animate-spin' : ''}`}
              />
            </button>
            <button
              type="button"
              aria-label="Channel handle settings"
              onClick={() => setHandleModalOpen(true)}
              className="p-1.5 rounded-full text-zinc-500 hover:text-white hover:bg-white/10 transition-colors"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 sm:gap-5">
          {/* Avatar + Identity */}
          <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full border border-white/[0.16] bg-black overflow-hidden shrink-0 flex items-center justify-center">
              {channelAvatar ? (
                <img
                  src={channelAvatar}
                  alt={channelTitle}
                  className="w-full h-full object-cover"
                />
              ) : (
                <ChannelBrainProfileMark className="w-full h-full" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <p className="text-base sm:text-xl font-bold text-white leading-tight truncate">
                {channelTitle}
              </p>
              <p className="text-[11px] sm:text-xs text-zinc-400 truncate mt-0.5">
                {channelHandle}
              </p>
              <p className="text-[11px] sm:text-xs text-zinc-400 truncate">
                Psychology • Self-Understanding
              </p>

              {/* Connected / Connect OAuth + Switch Account controls */}
              <div className="mt-2 flex flex-wrap items-center gap-1.5 relative">
                {isOAuthConnected ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setAccountMenuOpen((o) => !o)}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#121215] border border-white/[0.16] text-[11px] font-medium text-white hover:border-white/35 transition-colors"
                    >
                      <Check className="w-3 h-3 text-white" />
                      <span>Connected</span>
                    </button>
                    <button
                      type="button"
                      onClick={switchYouTubeOAuthAccount}
                      disabled={oauthConnecting}
                      className="px-2.5 py-1 rounded-full text-[11px] font-medium text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors disabled:opacity-50"
                    >
                      {oauthConnecting ? 'Connecting...' : 'Switch Account'}
                    </button>
                    {accountMenuOpen && (
                      <div className="absolute left-0 top-full mt-1.5 w-44 rounded-xl bg-[#141418] border border-white/15 shadow-2xl py-1 z-30 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            void switchYouTubeOAuthAccount();
                          }}
                          className="w-full flex items-center gap-2 px-3 py-2 text-zinc-200 hover:bg-white/10 text-left"
                        >
                          <Users className="w-3.5 h-3.5" />
                          <span>Switch Account</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            setHandleModalOpen(true);
                          }}
                          className="w-full flex items-center gap-2 px-3 py-2 text-zinc-200 hover:bg-white/10 text-left"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>Edit Channel Handle</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            void disconnectYouTubeOAuth();
                          }}
                          className="w-full flex items-center gap-2 px-3 py-2 text-red-400 hover:bg-white/10 text-left"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>Disconnect</span>
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={connectYouTubeOAuth}
                      disabled={oauthConnecting}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#141418] border border-white/[0.2] text-[11px] font-medium text-white hover:bg-white hover:text-black transition-colors disabled:opacity-50"
                    >
                      <span>{oauthConnecting ? 'Connecting...' : 'Connect OAuth'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={switchYouTubeOAuthAccount}
                      disabled={oauthConnecting}
                      className="px-2 py-1 rounded-full text-[11px] font-medium text-zinc-400 hover:text-white transition-colors disabled:opacity-50"
                    >
                      Switch Account
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Thin vertical divider */}
          <div className="w-px self-stretch bg-white/[0.11] shrink-0 my-1" aria-hidden="true" />

          {/* Total Subscribers right cluster */}
          <div className="shrink-0 pl-0.5 sm:pl-2 sm:min-w-[140px]">
            <div className="flex items-center gap-1.5 text-[10px] sm:text-xs text-zinc-300">
              <Users className="w-3.5 h-3.5 text-zinc-200 shrink-0" />
              <span className="whitespace-nowrap">Total Subscribers</span>
            </div>
            <p className="mt-1 text-2xl sm:text-[32px] font-bold text-white tabular-nums tracking-tight leading-none">
              {totalSubsDisplay}
            </p>
            <div className="mt-1.5 min-h-[16px]">
              <DeltaBadge value={channelDeltas.subDelta} />
            </div>
          </div>
        </div>

        {(oauthError ||
          (isOAuthConnected &&
            channelAnalytics &&
            !channelAnalytics.connected &&
            channelAnalytics.unavailableReason)) && (
          <div className="pt-1.5 border-t border-white/[0.08] space-y-2">
            <p className="text-[11px] text-amber-300 leading-relaxed">
              {oauthError || channelAnalytics?.unavailableReason}
            </p>
            {!oauthError && channelAnalytics?.enableApiUrl && isSafeHttpUrl(channelAnalytics.enableApiUrl) && (
              <a
                href={channelAnalytics.enableApiUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white text-black text-[11px] font-semibold hover:bg-zinc-200 transition-colors"
              >
                <span>Enable YouTube Analytics API</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        )}
      </section>

      {/* 3-Column KPI Strip (stays 3-across on mobile just like mockups) */}
      <section className="grid grid-cols-3 gap-2 sm:gap-3">
        <div className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-3 sm:p-4 min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] sm:text-xs text-zinc-300">
            <Eye className="w-3.5 h-3.5 text-white shrink-0" />
            <span className="truncate">Total Views</span>
          </div>
          <p className="mt-1.5 text-lg sm:text-2xl font-bold text-white tabular-nums tracking-tight leading-tight">
            {totalViewsDisplay}
          </p>
          <div className="mt-1 min-h-[16px]">
            <DeltaBadge value={channelDeltas.viewsDelta} />
          </div>
        </div>

        <div className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-3 sm:p-4 min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] sm:text-xs text-zinc-300">
            <Clock className="w-3.5 h-3.5 text-white shrink-0" />
            <span className="truncate">Watch Time (Hours)</span>
          </div>
          <p className="mt-1.5 text-lg sm:text-2xl font-bold text-white tabular-nums tracking-tight leading-tight">
            {watchTimeHoursDisplay}
          </p>
          <div className="mt-1 min-h-[16px]">
            <DeltaBadge value={channelDeltas.watchDelta} />
          </div>
        </div>

        <div className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-3 sm:p-4 min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] sm:text-xs text-zinc-300">
            <SquarePlayOutlineIcon className="w-3.5 h-3.5 text-white shrink-0" />
            <span className="truncate">Published Videos</span>
          </div>
          <p className="mt-1.5 text-lg sm:text-2xl font-bold text-white tabular-nums tracking-tight leading-tight">
            {publishedCountDisplay}
          </p>
          <div className="mt-1 min-h-[16px]" />
        </div>
      </section>

      {/* Channel Performance Chart Card */}
      <section className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-white" />
            <h2 className="text-sm sm:text-[15px] font-semibold text-white">Channel Performance</h2>
          </div>

          <div className="inline-flex items-center rounded-full bg-[#121215] border border-white/[0.1] p-0.5">
            {(
              [
                { id: 'views', label: 'Views' },
                { id: 'watchTime', label: 'Watch Time' },
                { id: 'subscribers', label: 'Subscribers' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setChartTab(t.id)}
                className={`px-2.5 sm:px-3.5 py-1 rounded-full text-[11px] sm:text-xs transition-colors whitespace-nowrap ${
                  chartTab === t.id
                    ? 'bg-white text-black font-semibold'
                    : 'text-zinc-300 hover:text-white font-medium'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <MonochromeAreaChart
          points={channelChartPoints}
          formatValue={(v) =>
            chartTab === 'watchTime'
              ? `${v >= 1000 ? formatCompactNumber(v) : v.toFixed(1)}h`
              : formatCompactNumber(v)
          }
          height={205}
          loading={analyticsLoading}
          showNodes={channelChartPoints.length <= 32}
          gradientId="channel-perf-grad"
          emptyTitle={
            isOAuthConnected
              ? `No daily ${chartTab === 'watchTime' ? 'watch time' : chartTab} rows returned for ${DATE_RANGE_LABELS[dateRange]}.`
              : 'Connect YouTube OAuth to display real daily views, watch time, and subscriber trends.'
          }
          emptyAction={
            !isOAuthConnected ? (
              <button
                type="button"
                onClick={connectYouTubeOAuth}
                disabled={oauthConnecting}
                className="px-4 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors disabled:opacity-50"
              >
                {oauthConnecting ? 'Connecting...' : 'Connect OAuth'}
              </button>
            ) : undefined
          }
        />
      </section>

      {/* Published Videos Card */}
      <section className="rounded-2xl bg-[#0a0a0c] border border-white/[0.11] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <YouTubeWhiteBadge className="w-6 h-[18px] rounded-[5px]" />
            <h2 className="text-sm sm:text-[15px] font-semibold text-white">Published Videos</h2>
          </div>
          <button
            type="button"
            onClick={() => setShowAllVideos((prev) => !prev)}
            className="inline-flex items-center gap-1 text-xs font-medium text-zinc-200 hover:text-white transition-colors"
          >
            <span>{showAllVideos ? 'Show Top 3' : 'See All'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Search & Sort bar only when expanded via See All */}
        {showAllVideos && (
          <div className="flex flex-wrap items-center gap-2 pb-1">
            <div className="relative flex-1 min-w-[160px]">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={videoSearch}
                onChange={(e) => setVideoSearch(e.target.value)}
                placeholder="Search videos..."
                className="w-full rounded-xl bg-[#111114] border border-white/10 pl-8 pr-8 py-1.5 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
              />
              {videoSearch && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setVideoSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <select
              aria-label="Sort videos"
              value={videoSort}
              onChange={(e) => setVideoSort(e.target.value as VideoSortOption)}
              className="rounded-xl bg-[#111114] border border-white/10 px-3 py-1.5 text-xs text-white focus:outline-none focus:border-white/30"
            >
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
              <option value="views">Most Views</option>
              <option value="likes">Most Likes</option>
              <option value="comments">Most Comments</option>
            </select>
          </div>
        )}

        {channelLoading && !channelData?.videos.length ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            <span>Loading published videos...</span>
          </div>
        ) : visibleVideos.length > 0 ? (
          <div className="divide-y divide-white/[0.08]">
            {visibleVideos.map((video, idx) => {
              const vThumb =
                video.thumbnailUrl && isSafeImageSrc(video.thumbnailUrl)
                  ? video.thumbnailUrl
                  : null;
              const vDur = formatIsoDuration(video.duration);
              return (
                <button
                  key={video.id}
                  type="button"
                  onClick={() => setSelectedVideoId(video.id)}
                  className="w-full py-3 first:pt-0.5 last:pb-0.5 flex items-center gap-3 text-left group hover:bg-white/[0.02] -mx-1 px-1 rounded-xl transition-colors"
                >
                  <div className="relative w-[108px] sm:w-[138px] aspect-video rounded-lg overflow-hidden bg-zinc-900 border border-white/10 shrink-0">
                    {vThumb ? (
                      <img
                        src={vThumb}
                        alt={video.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Play className="w-4 h-4 text-zinc-600" />
                      </div>
                    )}
                    {vDur && vDur !== '—' && (
                      <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/85 text-[10px] font-semibold text-white tabular-nums leading-none">
                        {vDur}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] sm:text-sm font-semibold text-white leading-snug line-clamp-2 group-hover:text-zinc-100">
                      {video.title}
                    </p>
                    <div className="mt-1.5 flex items-center gap-2.5 sm:gap-3 text-[11px] text-zinc-300 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        {idx === 0 ? (
                          <Eye className="w-3 h-3 text-zinc-400" />
                        ) : (
                          <Play className="w-3 h-3 text-zinc-400" />
                        )}
                        {typeof video.viewCount === 'number'
                          ? formatCompactNumber(video.viewCount)
                          : '—'}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <ThumbsUp className="w-3 h-3 text-zinc-400" />
                        {typeof video.likeCount === 'number'
                          ? formatCompactNumber(video.likeCount)
                          : '—'}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MessageSquare className="w-3 h-3 text-zinc-400" />
                        {typeof video.commentCount === 'number'
                          ? formatCompactNumber(video.commentCount)
                          : '—'}
                      </span>
                    </div>
                  </div>

                  <div className="shrink-0 flex flex-col items-end justify-between self-stretch py-0.5">
                    <ChevronRight className="w-4 h-4 text-zinc-400 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
                    <span className="text-[10px] sm:text-[11px] text-zinc-400 tabular-nums whitespace-nowrap">
                      {formatShortDate(video.publishedAt)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="py-6 text-center space-y-2">
            <p className="text-xs text-zinc-400">
              {channelData?.unavailableReason || 'No published videos found for this channel.'}
            </p>
            <button
              type="button"
              onClick={() => setHandleModalOpen(true)}
              className="text-xs font-medium text-white underline underline-offset-2"
            >
              Change channel handle
            </button>
          </div>
        )}

        {showAllVideos && channelData?.nextPageToken && (
          <div className="pt-2 flex justify-center">
            <button
              type="button"
              disabled={loadingMoreVideos}
              onClick={() => void fetchChannelData(channelData.nextPageToken || undefined, true)}
              className="px-4 py-1.5 rounded-full border border-white/15 bg-[#121215] text-xs font-medium text-white hover:bg-white hover:text-black transition-colors disabled:opacity-50"
            >
              {loadingMoreVideos ? 'Loading...' : 'Load More Videos'}
            </button>
          </div>
        )}
      </section>

      {/* Quick Insight Footer Card */}
      <button
        type="button"
        onClick={() => void handleChannelQuickInsight()}
        disabled={quickInsightLoading}
        className="w-full text-left rounded-2xl bg-[#0a0a0c] border border-white/[0.11] hover:border-white/25 px-4 py-3.5 flex items-center justify-between gap-3 transition-colors"
      >
        <div className="flex items-start gap-3 min-w-0">
          <Lightbulb className="w-6 h-6 text-zinc-200 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-xs sm:text-[13px] font-semibold text-white">Quick Insight</p>
              {quickInsightLoading && (
                <RefreshCw className="w-3 h-3 text-zinc-400 animate-spin" />
              )}
            </div>
            <p className="mt-0.5 text-xs text-zinc-300 leading-snug line-clamp-2">
              {computedQuickInsight.highlight &&
              computedQuickInsight.text.includes(computedQuickInsight.highlight) ? (
                <>
                  {computedQuickInsight.text.split(computedQuickInsight.highlight)[0]}
                  <span className="font-semibold text-white">
                    {computedQuickInsight.highlight}
                  </span>
                  {computedQuickInsight.text
                    .split(computedQuickInsight.highlight)
                    .slice(1)
                    .join(computedQuickInsight.highlight)}
                </>
              ) : (
                computedQuickInsight.text
              )}
            </p>
          </div>
        </div>
        <RisingTrendBarsIcon className="w-8 h-8 text-zinc-200 shrink-0" />
      </button>

      {/* Channel Handle Modal */}
      <StudioModal
        open={handleModalOpen}
        onClose={() => setHandleModalOpen(false)}
        title="YouTube Channel"
        subtitle="Set the handle or channel ID to load public stats and videos."
        maxWidth="max-w-sm"
      >
        <form onSubmit={handleSaveChannelHandle} className="space-y-3 text-xs">
          <input
            type="text"
            value={channelHandleInput}
            onChange={(e) => setChannelHandleInput(e.target.value)}
            placeholder="@CuriousPsychty or UC..."
            className="w-full rounded-xl bg-[#111114] border border-white/15 px-3 py-2 text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/35"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setHandleModalOpen(false)}
              className="px-3 py-2 rounded-xl text-zinc-400 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-white text-black font-semibold hover:bg-zinc-200 transition-colors"
            >
              Update Channel
            </button>
          </div>
        </form>
      </StudioModal>
    </div>
  );
};
