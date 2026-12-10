import type { EditorCredentialStatus } from './editor.ts';

export type NavSection =
  | 'home'
  | 'assistant'
  | 'references'
  | 'projects'
  | 'scripts'
  | 'storyboards'
  | 'thumbnails'
  | 'analytics'
  | 'settings';

export type AuthPlatform = 'web' | 'android';

export interface GoogleAuthUser {
  id: string;
  email: string;
  name: string;
  givenName?: string;
  familyName?: string;
  picture?: string;
  platforms: AuthPlatform[];
  createdAt: string;
  lastSignInAt: string;
}

export type ProjectCategory =
  | 'Long-form Video'
  | 'Short-form Video'
  | 'Research'
  | 'Experimental Project'
  | 'Other';

export type ProjectStatus =
  | 'Planning'
  | 'Researching'
  | 'Scripting'
  | 'Storyboarding'
  | 'Production'
  | 'Published'
  | 'Archived';

export interface Project {
  id: string;
  title: string;
  description: string;
  category: ProjectCategory;
  status: ProjectStatus;
  youtubeVideoId?: string;
  archivedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type ReferenceCategory =
  | 'YouTube Videos'
  | 'Transcripts'
  | 'Thumbnails'
  | 'Images'
  | 'Screenshots'
  | 'Articles'
  | 'Research Documents'
  | 'Audio'
  | 'Videos'
  | 'Presentations'
  | 'Spreadsheets'
  | '3D Models'
  | 'Code & Web'
  | 'Other References';

export type ReferenceProcessingStatus = 'pending' | 'processing' | 'ready' | 'error';

export type ReferencePreviewKind =
  | 'image'
  | 'audio'
  | 'video'
  | 'pdf'
  | 'text'
  | 'office'
  | '3d'
  | 'code'
  | 'link'
  | 'other';

export interface ReferenceItem {
  id: string;
  projectId?: string;
  title: string;
  url: string;
  creator: string;
  category: ReferenceCategory;
  description: string;
  transcript: string;
  imageUrl?: string;
  notes: string;
  tags: string[];
  createdAt: string;
  updatedAt?: string;
  // Unified upload, URL ingestion & AI processing metadata
  fileName?: string;
  fileType?: string;
  mimeType?: string;
  fileSize?: number;
  uploadedAt?: string;
  processingStatus?: ReferenceProcessingStatus;
  processingError?: string;
  extractedContent?: string;
  fileUrl?: string;
  previewKind?: ReferencePreviewKind;
  previewSupported?: boolean;
  limitationReason?: string;
  sourceKind?: 'upload' | 'camera' | 'url' | 'youtube' | 'note';
  folderLabel?: string;
  aiSuggestedTitle?: string;
  aiSuggestedLabel?: string;
  userEditedTitle?: boolean;
  userEditedLabel?: boolean;
  aiAnalysis?: string;
  selectedForAi?: boolean;
  sha256?: string;
  storagePath?: string;
  storageUrl?: string;
  cloudUploadStatus?: 'synced' | 'pending' | 'local_only' | 'failed';
  customFolderId?: string;
  localBlobSavedAt?: string;
  ownerId?: string;
  archivedAt?: string;
}

export interface AiUsageMetadata {
  promptTokens?: number;
  candidatesTokens?: number;
  totalTokens?: number;
  model?: string;
  role?: string;
}

export type ScriptVideoType =
  | 'Long-form Video'
  | 'Short-form Video'
  | 'Video Essay'
  | 'Experimental';

export type ScriptStatus = 'Outline' | 'Draft' | 'Review' | 'Final';

export type ScriptAuthorshipType =
  | 'user_written'
  | 'user_edited'
  | 'user_approved'
  | 'ai_draft'
  | 'temporary_reference';

export type ScriptStyleCategory =
  | 'Storytelling'
  | 'Deep Dive'
  | 'Hook Example'
  | 'Published Video'
  | 'Short-Form'
  | 'General';

export interface ScriptStyleObservation {
  languagePatterns: string;
  storytellingStructure: string;
  openingHooks: string;
  sentenceAndTone: string;
  transitions: string;
  conceptSimplification: string;
  emotionalPacing: string;
  endingsAndConclusions: string;
  signaturePhrases: string[];
  avoidances: string[];
  summary: string;
  analyzedAt: string;
}

export interface ScriptCorrectionFeedback {
  id: string;
  scriptId: string;
  scriptTitle: string;
  createdAt: string;
  note?: string;
  learnedAdjustments: string[];
  beforeExcerpt: string;
  afterExcerpt: string;
}

export interface ScriptStyleProfile {
  ownerId?: string;
  enabled: boolean;
  updatedAt: string;
  analyzedScriptCount: number;
  approvedScriptCount: number;
  correctionCount: number;
  analyzedScriptIds?: string[];
  overviewSummary: string;
  languagePatterns: string[];
  storytellingPatterns: string[];
  openingHookPatterns: string[];
  sentenceAndTonePatterns: string[];
  transitionPatterns: string[];
  conceptSimplificationPatterns: string[];
  emotionalPacingPatterns: string[];
  endingPatterns: string[];
  avoidPatterns: string[];
  customCreatorRules?: string;
  recentFeedback: ScriptCorrectionFeedback[];
}

export interface Script {
  id: string;
  ownerId?: string;
  projectId?: string;
  title: string;
  videoType: ScriptVideoType;
  topic: string;
  targetAudience: string;
  status: ScriptStatus;
  content: string;
  notes: string;
  currentVersionId: string;
  // User-guided script learning & reference library metadata
  authorshipType?: ScriptAuthorshipType;
  isStyleReference?: boolean;
  styleCategory?: ScriptStyleCategory;
  styleNotes?: string;
  originalContentSnapshot?: string;
  styleObservation?: ScriptStyleObservation;
  lastAiGeneratedContent?: string;
  selectedReferenceScriptIds?: string[];
  archivedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScriptVersion {
  id: string;
  scriptId: string;
  versionNumber: number;
  label: string;
  content: string;
  summary: string;
  createdAt: string;
}

export interface GeneratedMediaTurn {
  id: string;
  prompt: string;
  imageUrl: string;
  model: string;
  note?: string;
  createdAt: string;
}

export interface StoryboardScene {
  id: string;
  projectId?: string;
  scriptId?: string;
  sceneNumber: number;
  title?: string;
  durationSec?: number;
  imageSource?: 'manual_upload' | 'camera' | 'manual_drawing' | 'reference' | 'ai_generated';
  narration: string;
  visualDescription: string;
  characterOrObject: string;
  cameraAngle?: string;
  cameraMovement: string;
  composition?: string;
  lighting?: string;
  animationDirection: string;
  transition: string;
  referenceImageUrl?: string;
  generatedImageUrl?: string;
  imageHistory?: GeneratedMediaTurn[];
  productionNotes: string;
  archivedAt?: string;
  updatedAt?: string;
}

export interface StoryboardVersion {
  id: string;
  projectId?: string;
  scriptId?: string;
  versionNumber: number;
  label: string;
  sceneCount: number;
  totalDurationSec: number;
  scenesSnapshot: StoryboardScene[];
  createdAt: string;
}

export interface ThumbnailVersion {
  id: string;
  versionNumber: number;
  label: string;
  mainVisualConcept: string;
  textOverlay: string;
  compositionNotes: string;
  colorAndLightingNotes: string;
  generatedImageUrl?: string;
  createdAt: string;
}

export interface ThumbnailConcept {
  id: string;
  projectId?: string;
  title: string;
  videoTopic: string;
  mainVisualConcept: string;
  textOverlay: string;
  compositionNotes: string;
  colorAndLightingNotes: string;
  referenceImageUrls: string[];
  generatedImageUrl?: string;
  aiCritique?: string;
  refinementHistory?: GeneratedMediaTurn[];
  versions: ThumbnailVersion[];
  archivedAt?: string;
  updatedAt: string;
}

export interface QuickNote {
  id: string;
  projectId?: string;
  youtubeVideoId?: string;
  title: string;
  content: string;
  pinned: boolean;
  archivedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type AssistantContextType =
  | 'General Assistant'
  | 'Script Context'
  | 'Storyboard Context'
  | 'Thumbnail Context'
  | 'Research Context'
  | 'Project Context';

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface ChatAttachment {
  name: string;
  mimeType: string;
  dataBase64?: string;
  textContent?: string;
}

export interface ChatReferenceCard {
  id: string;
  title: string;
  category: string;
  folderLabel?: string;
  snippet?: string;
  projectId?: string;
  relation: 'created' | 'found' | 'used';
}

export type RyuichiProcessingMode = 'fast' | 'task';

export type TaskComplexityLevel = 'simple' | 'moderate' | 'complex';

export type ReferenceScope = 'message' | 'conversation';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: GroundingSource[];
  attachmentName?: string;
  referencedIds?: string[];
  referenceCards?: ChatReferenceCard[];
  usage?: AiUsageMetadata;
  processingMode?: RyuichiProcessingMode;
  taskComplexity?: TaskComplexityLevel;
  referenceNotice?: string;
  createdAt: string;
  isError?: boolean;
}

export type AiAgentRole =
  | 'main'
  | 'script'
  | 'thumbnail'
  | 'storyboard'
  | 'reference'
  | 'analytics';

export interface Conversation {
  id: string;
  title: string;
  agentRole?: AiAgentRole;
  contextType: AssistantContextType;
  projectId?: string;
  scriptId?: string;
  thumbnailId?: string;
  youtubeVideoId?: string;
  selectedReferenceIds?: string[];
  selectedScriptReferenceIds?: string[];
  messages: ChatMessage[];
  updatedAt: string;
}

export interface AiToolPermissions {
  script: boolean;
  storyboard: boolean;
  thumbnail: boolean;
  reference: boolean;
  analytics: boolean;
  fileManager: boolean;
}

export interface NotificationPreferences {
  completedTasks: boolean;
  failedTasks: boolean;
  pendingApprovals: boolean;
  aiActivity: boolean;
  fileUploads: boolean;
  systemAlerts: boolean;
}

export interface PrivacySecurityPreferences {
  allowWebGrounding: boolean;
  allowReferenceSharingAcrossAssistants: boolean;
  auditLoggingEnabled: boolean;
}

export interface UserSettings {
  creatorName: string;
  creatorEmail?: string;
  creatorRoleLabel?: string;
  profileAvatarUrl?: string;
  tagline: string;
  quote: string;
  defaultLanguage: string;
  compactDensity: boolean;
  reducedMotion: boolean;
  defaultModel: 'gemini-4-hydrogen';
  enableSearchGrounding: boolean;
  youtubeChannelHandle: string;
  youtubeChannelId: string;
  // AI Preferences & Ecosystem Governance
  aiResponseStyle?: 'Balanced' | 'Concise' | 'Detailed';
  referencePriority?: boolean;
  contextRetrievalMode?: 'focused' | 'project_wide' | 'manual_only';
  sharedProjectIntelligence?: boolean;
  requireApprovalForDestructive?: boolean;
  aiToolPermissions?: AiToolPermissions;
  // Workspace Settings
  defaultProjectMode?: 'auto' | 'specific' | 'none';
  defaultProjectId?: string;
  autoSaveEnabled?: boolean;
  autoVersionHistory?: boolean;
  defaultFileHandling?: 'ai_label_and_extract' | 'extract_only' | 'store_only';
  // Notifications & Privacy
  notificationPrefs?: NotificationPreferences;
  privacyPrefs?: PrivacySecurityPreferences;
  // Per-user Filipino/Tagalog script learning profile
  scriptStyleProfile?: ScriptStyleProfile;
}

export interface StudioNotification {
  id: string;
  title: string;
  detail: string;
  section: NavSection;
  createdAt: string;
  read: boolean;
}

export interface StudioUiState {
  activeSection?: NavSection;
  selectedProjectId?: string | null;
  selectedScriptId?: string | null;
  selectedReferenceId?: string | null;
  selectedThumbnailId?: string | null;
  selectedStoryboardSceneId?: string | null;
  selectedConversationId?: string | null;
  selectedAnalyticsVideoId?: string | null;
  analyticsDateRange?: '7d' | '28d' | '90d' | '365d';
}

export type OrchestrationRunStatus =
  | 'Pending'
  | 'Assigned'
  | 'In Progress'
  | 'Awaiting Review'
  | 'Completed'
  | 'Failed'
  | 'Cancelled';

export interface WorkspaceFileAsset {
  id: string;
  title: string;
  fileName: string;
  kind: 'upload' | 'generated_thumbnail' | 'generated_storyboard' | 'reference_link' | 'folder';
  sourceModule: NavSection;
  projectId?: string;
  parentFolderId?: string;
  ownerId?: string;
  linkedEntityType: 'reference' | 'thumbnail' | 'storyboard' | 'script' | 'folder';
  linkedEntityId: string;
  mimeType?: string;
  fileSize?: number;
  fileUrl?: string;
  storagePath?: string;
  storageUrl?: string;
  cloudUploadStatus?: 'synced' | 'pending' | 'local_only' | 'failed';
  sha256?: string;
  sectionTag?: string;
  archivedAt?: string;
  metadata?: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface OrchestrationStep {
  id: string;
  title: string;
  assignedAi: AiAgentRole;
  toolName: string;
  status: OrchestrationRunStatus;
  dependsOnStepIds?: string[];
  projectId?: string;
  targetId?: string;
  inputSummary?: string;
  resultSummary?: string;
  error?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface OrchestrationRun {
  id: string;
  conversationId?: string;
  projectId?: string;
  userGoal: string;
  status: OrchestrationRunStatus;
  steps: OrchestrationStep[];
  finalReport?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface ApprovalRequest {
  id: string;
  runId?: string;
  conversationId?: string;
  requestedByAi: AiAgentRole;
  actionType: 'delete' | 'overwrite' | 'archive' | 'publish' | 'destructive_move' | 'create_reference';
  toolName: string;
  title: string;
  summary: string;
  targetEntityType: 'project' | 'script' | 'reference' | 'thumbnail' | 'storyboard' | 'note' | 'file_asset' | 'conversation';
  targetEntityId: string;
  createdEntityId?: string;
  projectId?: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  decidedAt?: string;
  decisionNote?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorAi: AiAgentRole | 'ceo';
  action: string;
  toolName?: string;
  entityType: string;
  entityId?: string;
  projectId?: string;
  summary: string;
  status: 'executed' | 'pending_approval' | 'approved' | 'rejected' | 'failed';
  reversible: boolean;
  metadata?: Record<string, unknown>;
}

export interface YouTubeAnalyticsSnapshot {
  id: string;
  ownerId?: string;
  channelId?: string;
  channelTitle?: string;
  channelHandle?: string;
  videoId?: string;
  videoTitle?: string;
  projectId?: string;
  dateRange: '7d' | '28d' | '90d' | '365d';
  capturedAt: string;
  summary: string;
  notes?: string;
  totals?: Record<string, unknown>;
}

export interface StudioStore {
  projects: Project[];
  references: ReferenceItem[];
  scripts: Script[];
  scriptVersions: ScriptVersion[];
  storyboardScenes: StoryboardScene[];
  storyboardVersions?: StoryboardVersion[];
  thumbnailConcepts: ThumbnailConcept[];
  notes: QuickNote[];
  conversations: Conversation[];
  settings: UserSettings;
  notifications: StudioNotification[];
  fileAssets?: WorkspaceFileAsset[];
  orchestrationRuns?: OrchestrationRun[];
  approvalRequests?: ApprovalRequest[];
  auditLogs?: AuditLogEntry[];
  youtubeSnapshots?: YouTubeAnalyticsSnapshot[];
  revision?: number;
  updatedAt?: string;
  uiState?: StudioUiState;
}

export type StudioTaskType =
  | 'upload_reference'
  | 'ai_chat'
  | 'script_ai'
  | 'script_chat'
  | 'storyboard_generate'
  | 'storyboard_scene_image'
  | 'storyboard_suggest'
  | 'storyboard_chat'
  | 'thumbnail_image'
  | 'thumbnail_critique'
  | 'reference_analyze'
  | 'analytics_insight'
  | 'video_assistant';

export type StudioTaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export type StudioTaskMode = 'task' | 'chat';

export type StudioTaskStepStatus = 'pending' | 'active' | 'completed' | 'failed' | 'cancelled';

export interface StudioTaskArtifact {
  id: string;
  label: string;
  kind: 'file' | 'script' | 'storyboard' | 'thumbnail' | 'reference' | 'note' | 'analysis' | 'analytics';
  action?: 'read' | 'created' | 'updated' | 'analyzed' | 'exported';
  module?: NavSection;
  targetId?: string;
}

export interface StudioTaskStep {
  id: string;
  label: string;
  status: StudioTaskStepStatus;
  weight?: number;
  agentRole?: AiAgentRole;
  agentName?: string;
  toolName?: string;
  detail?: string;
  artifact?: StudioTaskArtifact;
  startedAt?: string;
  completedAt?: string;
}

export interface StudioTaskEvent {
  taskId: string;
  agentId: string;
  agentRole: AiAgentRole;
  agentName?: string;
  mode: StudioTaskMode;
  activity: string;
  status: StudioTaskStatus;
  progressPercentage: number | null;
  progress?: number | null;
  steps?: StudioTaskStep[];
  artifacts?: StudioTaskArtifact[];
  timestamp: string;
  outputRef?: string;
}

export interface StudioTask {
  id: string;
  type: StudioTaskType;
  title: string;
  module: NavSection;
  status: StudioTaskStatus;
  mode?: StudioTaskMode;
  agentId?: string;
  agentRole?: AiAgentRole;
  agentName?: string;
  activity?: string;
  stage: string;
  progress: number | null;
  indeterminate?: boolean;
  progressEstimated?: boolean;
  cancellable?: boolean;
  steps?: StudioTaskStep[];
  artifacts?: StudioTaskArtifact[];
  events?: StudioTaskEvent[];
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  error?: string;
  resultSummary?: string;
  targetId?: string;
  meta?: Record<string, unknown>;
}

export interface GeminiRoleStatus {
  configured: boolean;
  model: string;
  credentialSource: string;
  backupCount?: number;
}

export interface ApiConnectionStatus {
  appVersion?: string;
  geminiConfigured: boolean;
  youtubeDataApiConfigured: boolean;
  youtubeAnalyticsOAuthReady: boolean;
  youtubeOAuthConfigured?: boolean;
  youtubeSessionAuthenticated?: boolean;
  youtubeSessionExpiresAt?: string;
  youtubeChannelId?: string;
  youtubeChannelTitle?: string;
  youtubeChannelHandle?: string;
  youtubeRedirectUri?: string;
  activeModel: string;
  imageModel?: string;
  configuredEnvKeys?: string[];
  geminiRoles?: {
    assistant: GeminiRoleStatus;
    analysis: GeminiRoleStatus;
    creative: GeminiRoleStatus;
    image: GeminiRoleStatus;
    interactive: GeminiRoleStatus;
  };
  sessionUsage?: {
    requests: number;
    promptTokens: number;
    candidatesTokens: number;
    totalTokens: number;
  };
  editorPresident?: EditorCredentialStatus;
}

export interface YouTubeVideoSummary {
  id: string;
  title: string;
  publishedAt: string;
  thumbnailUrl?: string;
  description?: string;
  tags?: string[];
  privacyStatus?: string;
  watchUrl?: string;
  viewCount: number | null;
  likeCount: number | null;
  commentCount: number | null;
  duration?: string;
}

export interface YouTubeChannelOverview {
  connected: boolean;
  source: 'YouTube Data API v3' | 'Unavailable';
  channelId?: string;
  title?: string;
  handle?: string;
  avatarUrl?: string;
  subscriberCount?: number | null;
  hiddenSubscriberCount?: boolean;
  viewCount?: number | null;
  videoCount?: number | null;
  videos: YouTubeVideoSummary[];
  nextPageToken?: string | null;
  totalVideoResults?: number | null;
  unavailableReason?: string;
}

export interface YouTubeTrafficSource {
  sourceType: string;
  label: string;
  views: number;
  estimatedMinutesWatched: number;
  percentage: number;
}

export interface AudienceRetentionPoint {
  elapsedRatio: number;
  elapsedPercent: number;
  audienceWatchRatio: number;
  audienceWatchPercent: number;
  relativeRetentionPerformance: number | null;
}

export interface AudienceRetentionHighlight {
  type: 'high' | 'low';
  elapsedPercent: number;
  audienceWatchPercent: number;
  deltaPercent: number;
  title: string;
  detail: string;
}

export interface AudienceRetentionReport {
  available: boolean;
  points: AudienceRetentionPoint[];
  highlights: AudienceRetentionHighlight[];
  unavailableReason?: string;
}

export interface YouTubeAnalyticsReport {
  connected: boolean;
  source: 'YouTube Analytics API v2' | 'Unavailable';
  videoId?: string | null;
  dateRange: { startDate: string; endDate: string };
  totals: {
    views: number | null;
    estimatedMinutesWatched: number | null;
    averageViewDuration: number | null;
    averageViewPercentage: number | null;
    subscribersGained: number | null;
    subscribersLost: number | null;
    likes: number | null;
    comments: number | null;
    shares: number | null;
    impressions: null;
    clickThroughRate: null;
  };
  dailyRows: Array<{
    date: string;
    views: number;
    estimatedMinutesWatched: number;
    subscribersGained: number;
  }>;
  trafficSources?: YouTubeTrafficSource[];
  audienceRetention?: AudienceRetentionReport;
  unavailableMetrics: string[];
  unavailableReason?: string;
  enableApiUrl?: string;
}

export interface StudioStorageSummary {
  uploadedBytes: number;
  uploadedFileCount: number;
  generatedBytes: number;
  generatedFileCount: number;
  databaseBytes: number;
  totalUsedBytes: number;
  workspaceBudgetBytes: number;
  diskAvailableBytes: number | null;
  referenceCount: number;
  archivedReferenceCount: number;
  archivedTotalCount: number;
  duplicateGroups: Array<{
    sha256: string;
    fileSize: number;
    items: Array<{ id: string; title: string; fileName?: string; createdAt: string }>;
  }>;
  projectBreakdown: Array<{
    projectId: string;
    projectTitle: string;
    assetCount: number;
    bytes: number;
  }>;
}
