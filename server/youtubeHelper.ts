import type {
  AudienceRetentionHighlight,
  AudienceRetentionPoint,
  AudienceRetentionReport,
  YouTubeAnalyticsReport,
  YouTubeChannelOverview,
  YouTubeTrafficSource,
  YouTubeVideoSummary,
} from '../src/types/studio.ts';

export function resolveYouTubeApiKey(): { apiKey?: string; envBearer?: string } {
  const candidates = [
    process.env.YOUTUBE_API_KEY,
    process.env.YOUTUBE_DATA_API_KEY,
    process.env.YOUTUBE_ANALYTICS_API_KEY,
    process.env.ANALYSIS_DATA_API_KEY,
  ];
  for (const raw of candidates) {
    const val = raw?.trim();
    if (!val || val === 'MY_YOUTUBE_API_KEY') continue;
    if (val.startsWith('ya29.')) return { envBearer: val };
    return { apiKey: val };
  }
  return {};
}

export async function fetchYouTubeChannelOverviewData(params: {
  handle?: string;
  channelId?: string;
  bearerToken?: string;
  maxResults?: number;
}): Promise<YouTubeChannelOverview> {
  const ytCred = resolveYouTubeApiKey();
  const apiKey = ytCred.apiKey;
  const bearerToken = params.bearerToken || ytCred.envBearer || '';

  if (!apiKey && !bearerToken) {
    return {
      connected: false,
      source: 'Unavailable',
      videos: [],
      unavailableReason:
        'YouTube Data API v3 is not configured on the server and no OAuth session is active.',
    };
  }

  const maxResults = Math.min(50, Math.max(1, params.maxResults ?? 15));
  const q = new URLSearchParams({ part: 'snippet,statistics,contentDetails' });
  if (params.channelId) {
    q.set('id', params.channelId);
  } else if (params.handle) {
    q.set('forHandle', params.handle.startsWith('@') ? params.handle : `@${params.handle}`);
  } else if (bearerToken) {
    q.set('mine', 'true');
  } else {
    return {
      connected: false,
      source: 'Unavailable',
      videos: [],
      unavailableReason: 'Channel handle, channel ID, or YouTube OAuth sign-in is required.',
    };
  }

  if (!bearerToken && apiKey) q.set('key', apiKey);
  const headers: Record<string, string> = bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {};

  const chResp = await fetch(`https://www.googleapis.com/youtube/v3/channels?${q.toString()}`, { headers });
  if (!chResp.ok) {
    const txt = await chResp.text();
    return {
      connected: false,
      source: 'Unavailable',
      videos: [],
      unavailableReason: `YouTube Data API v3 returned HTTP ${chResp.status}: ${txt.slice(0, 180)}`,
    };
  }

  let chData = (await chResp.json()) as {
    items?: Array<{
      id: string;
      snippet?: {
        title?: string;
        customUrl?: string;
        thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } };
      };
      statistics?: {
        viewCount?: string;
        subscriberCount?: string;
        hiddenSubscriberCount?: boolean;
        videoCount?: string;
      };
      contentDetails?: { relatedPlaylists?: { uploads?: string } };
    }>;
  };

  if ((!chData.items || chData.items.length === 0) && bearerToken && !params.channelId) {
    const mineResp = await fetch(
      'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,contentDetails&mine=true',
      { headers }
    );
    if (mineResp.ok) chData = (await mineResp.json()) as typeof chData;
  }

  const item = chData.items?.[0];
  if (!item) {
    return {
      connected: true,
      source: 'YouTube Data API v3',
      videos: [],
      unavailableReason: 'No YouTube channel matched that handle or ID.',
    };
  }

  const uploadsPlaylistId = item.contentDetails?.relatedPlaylists?.uploads;
  let videos: YouTubeVideoSummary[] = [];

  if (uploadsPlaylistId) {
    const plParams = new URLSearchParams({
      part: 'snippet,contentDetails',
      playlistId: uploadsPlaylistId,
      maxResults: String(maxResults),
    });
    if (!bearerToken && apiKey) plParams.set('key', apiKey);

    const plResp = await fetch(
      `https://www.googleapis.com/youtube/v3/playlistItems?${plParams.toString()}`,
      { headers }
    );
    if (plResp.ok) {
      const plData = (await plResp.json()) as {
        items?: Array<{ contentDetails?: { videoId?: string } }>;
      };
      const videoIds = (plData.items ?? [])
        .map((v) => v.contentDetails?.videoId)
        .filter((id): id is string => Boolean(id));

      if (videoIds.length > 0) {
        const vidParams = new URLSearchParams({
          part: 'snippet,statistics,contentDetails,status',
          id: videoIds.join(','),
        });
        if (!bearerToken && apiKey) vidParams.set('key', apiKey);
        const vidResp = await fetch(
          `https://www.googleapis.com/youtube/v3/videos?${vidParams.toString()}`,
          { headers }
        );
        if (vidResp.ok) {
          const vidData = (await vidResp.json()) as {
            items?: Array<{
              id: string;
              snippet?: {
                title?: string;
                description?: string;
                tags?: string[];
                publishedAt?: string;
                thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } };
              };
              statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
              contentDetails?: { duration?: string };
              status?: { privacyStatus?: string };
            }>;
          };
          videos = (vidData.items ?? []).map((v) => ({
            id: v.id,
            title: v.snippet?.title ?? 'Untitled Video',
            publishedAt: v.snippet?.publishedAt ?? '',
            thumbnailUrl:
              v.snippet?.thumbnails?.high?.url ||
              v.snippet?.thumbnails?.medium?.url ||
              v.snippet?.thumbnails?.default?.url,
            description: v.snippet?.description ?? '',
            tags: (v.snippet?.tags ?? []).slice(0, 12),
            privacyStatus: v.status?.privacyStatus ?? 'public',
            watchUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`,
            viewCount: v.statistics?.viewCount !== undefined ? Number(v.statistics.viewCount) : null,
            likeCount: v.statistics?.likeCount !== undefined ? Number(v.statistics.likeCount) : null,
            commentCount: v.statistics?.commentCount !== undefined ? Number(v.statistics.commentCount) : null,
            duration: v.contentDetails?.duration,
          }));
        }
      }
    }
  }

  return {
    connected: true,
    source: 'YouTube Data API v3',
    channelId: item.id,
    title: item.snippet?.title,
    handle: item.snippet?.customUrl,
    avatarUrl:
      item.snippet?.thumbnails?.high?.url ||
      item.snippet?.thumbnails?.medium?.url ||
      item.snippet?.thumbnails?.default?.url,
    subscriberCount: item.statistics?.hiddenSubscriberCount
      ? null
      : item.statistics?.subscriberCount !== undefined
      ? Number(item.statistics.subscriberCount)
      : null,
    hiddenSubscriberCount: Boolean(item.statistics?.hiddenSubscriberCount),
    viewCount: item.statistics?.viewCount !== undefined ? Number(item.statistics.viewCount) : null,
    videoCount: item.statistics?.videoCount !== undefined ? Number(item.statistics.videoCount) : null,
    videos,
  };
}

export async function fetchYouTubeAnalyticsReportData(params: {
  bearerToken?: string;
  videoId?: string;
  days?: number;
}): Promise<YouTubeAnalyticsReport> {
  const days = Math.min(365, Math.max(1, params.days ?? 28));
  const endDate = new Date().toISOString().slice(0, 10);
  const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const bearerToken = params.bearerToken || resolveYouTubeApiKey().envBearer || '';
  const studioOnlyMetrics = [
    'Impressions (Studio / Bulk Export only)',
    'Click-Through Rate / CTR (Studio / Bulk Export only)',
  ];

  const emptyRetention: AudienceRetentionReport | undefined = params.videoId
    ? {
        available: false,
        points: [],
        highlights: [],
        unavailableReason: 'Requires active YouTube Analytics OAuth 2.0 session.',
      }
    : undefined;

  if (!bearerToken) {
    return {
      connected: false,
      source: 'Unavailable',
      videoId: params.videoId || null,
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
      trafficSources: [],
      audienceRetention: emptyRetention,
      unavailableMetrics: ['Private Analytics API v2 metrics (requires user OAuth sign-in)', ...studioOnlyMetrics],
      unavailableReason: 'YouTube Analytics API v2 requires signing in with Google OAuth.',
    };
  }

  const q = new URLSearchParams({
    ids: 'channel==MINE',
    startDate,
    endDate,
    dimensions: 'day',
    sort: 'day',
    metrics:
      'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost,likes,comments,shares',
  });
  const trafficQ = new URLSearchParams({
    ids: 'channel==MINE',
    startDate,
    endDate,
    dimensions: 'insightTrafficSourceType',
    metrics: 'views,estimatedMinutesWatched',
    sort: '-views',
  });
  if (params.videoId) {
    q.set('filters', `video==${params.videoId}`);
    trafficQ.set('filters', `video==${params.videoId}`);
  }
  const retentionQ = params.videoId
    ? new URLSearchParams({
        ids: 'channel==MINE',
        startDate,
        endDate,
        dimensions: 'elapsedVideoTimeRatio',
        metrics: 'audienceWatchRatio,relativeRetentionPerformance',
        filters: `video==${params.videoId}`,
        sort: 'elapsedVideoTimeRatio',
      })
    : null;

  const [aResp, tResp, rResp] = await Promise.all([
    fetch(`https://youtubeanalytics.googleapis.com/v2/reports?${q.toString()}`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    }),
    fetch(`https://youtubeanalytics.googleapis.com/v2/reports?${trafficQ.toString()}`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    }),
    retentionQ
      ? fetch(`https://youtubeanalytics.googleapis.com/v2/reports?${retentionQ.toString()}`, {
          headers: { Authorization: `Bearer ${bearerToken}` },
        })
      : Promise.resolve(null),
  ]);

  if (!aResp.ok) {
    const errText = await aResp.text();
    return {
      connected: false,
      source: 'Unavailable',
      videoId: params.videoId || null,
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
      trafficSources: [],
      audienceRetention: emptyRetention,
      unavailableMetrics: studioOnlyMetrics,
      unavailableReason: `YouTube Analytics API returned HTTP ${aResp.status}: ${errText.slice(0, 180)}`,
    };
  }

  const report = (await aResp.json()) as { rows?: Array<Array<string | number>> };
  const rows = report.rows ?? [];
  let views = 0;
  let estimatedMinutesWatched = 0;
  let durationWeighted = 0;
  let percentageWeighted = 0;
  let subscribersGained = 0;
  let subscribersLost = 0;
  let likes = 0;
  let comments = 0;
  let shares = 0;

  const dailyRows = rows.map((r) => {
    const v = Number(r[1] ?? 0);
    const wm = Number(r[2] ?? 0);
    views += v;
    estimatedMinutesWatched += wm;
    durationWeighted += Number(r[3] ?? 0) * v;
    percentageWeighted += Number(r[4] ?? 0) * v;
    subscribersGained += Number(r[5] ?? 0);
    subscribersLost += Number(r[6] ?? 0);
    likes += Number(r[7] ?? 0);
    comments += Number(r[8] ?? 0);
    shares += Number(r[9] ?? 0);
    return {
      date: String(r[0] ?? ''),
      views: v,
      estimatedMinutesWatched: wm,
      subscribersGained: Number(r[5] ?? 0),
    };
  });

  let trafficSources: YouTubeTrafficSource[] = [];
  if (tResp.ok) {
    const tJson = (await tResp.json()) as { rows?: Array<Array<string | number>> };
    const tRows = tJson.rows ?? [];
    const totalTViews = tRows.reduce((acc, r) => acc + Number(r[1] ?? 0), 0);
    trafficSources = tRows.slice(0, 8).map((r) => {
      const src = String(r[0] ?? 'OTHER');
      const v = Number(r[1] ?? 0);
      return {
        sourceType: src,
        label: src,
        views: v,
        estimatedMinutesWatched: Number(r[2] ?? 0),
        percentage: totalTViews > 0 ? Number(((v / totalTViews) * 100).toFixed(1)) : 0,
      };
    });
  }

  let audienceRetention: AudienceRetentionReport | undefined = emptyRetention;
  if (params.videoId && rResp?.ok) {
    const rJson = (await rResp.json()) as { rows?: Array<Array<string | number>> };
    const points: AudienceRetentionPoint[] = (rJson.rows ?? []).map((r) => {
      const ratio = Number(r[0] ?? 0);
      const watch = Number(r[1] ?? 0);
      const rel = r[2] !== undefined && r[2] !== null ? Number(r[2]) : null;
      return {
        elapsedRatio: ratio,
        elapsedPercent: Math.round(ratio * 100),
        audienceWatchRatio: watch,
        audienceWatchPercent: Number((watch * 100).toFixed(1)),
        relativeRetentionPerformance: rel !== null ? Number(rel.toFixed(2)) : null,
      };
    });
    const highlights: AudienceRetentionHighlight[] = [];
    if (points.length > 0) {
      audienceRetention = { available: true, points, highlights };
    }
  }

  return {
    connected: true,
    source: 'YouTube Analytics API v2',
    videoId: params.videoId || null,
    dateRange: { startDate, endDate },
    totals: {
      views,
      estimatedMinutesWatched,
      averageViewDuration: views > 0 ? Math.round(durationWeighted / views) : 0,
      averageViewPercentage: views > 0 ? Number((percentageWeighted / views).toFixed(1)) : 0,
      subscribersGained,
      subscribersLost,
      likes,
      comments,
      shares,
      impressions: null,
      clickThroughRate: null,
    },
    dailyRows,
    trafficSources,
    audienceRetention,
    unavailableMetrics: studioOnlyMetrics,
  };
}
