import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  Bell,
  Bot,
  Box,
  Brain,
  Check,
  CheckCircle2,
  ChevronRight,
  Cloud,
  CloudOff,
  Code2,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileText,
  Folder,
  HardDrive,
  Info,
  Lock,
  LogIn,
  LogOut,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Save,
  Settings as SettingsIcon,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  User,
  XCircle,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import type {
  AiAgentRole,
  AiToolPermissions,
  NotificationPreferences,
  PrivacySecurityPreferences,
  StudioStorageSummary,
} from '../../types/studio.ts';
import { formatFileSize, formatShortDate, isSafeImageSrc } from '../../utils/studioUtils.ts';
import { ConfirmDialog } from '../ui/StudioPrimitives.tsx';
import { GoogleSignInButton } from '../ui/GoogleSignInButton.tsx';
import { PWAInstallButton } from '../ui/PWAInstallButton.tsx';
import { getPreferredAppWebUrl } from '../../utils/authSessionClient.ts';

const APP_WEB_URL = getPreferredAppWebUrl();

type SettingsSubView =
  | 'overview'
  | 'account'
  | 'ai'
  | 'workspace'
  | 'notifications'
  | 'privacy'
  | 'storage'
  | 'connections'
  | 'about'
  | 'terms'
  | 'privacy_policy';

const VALID_SUB_VIEWS = new Set<SettingsSubView>([
  'overview',
  'account',
  'ai',
  'workspace',
  'notifications',
  'privacy',
  'storage',
  'connections',
  'about',
  'terms',
  'privacy_policy',
]);

const ASSISTANT_PROFILES: Array<{
  role: AiAgentRole;
  name: string;
  subtitle: string;
}> = [
  { role: 'main', name: 'Ryuichi', subtitle: 'Primary General AI assistant & central studio coordinator' },
  { role: 'script', name: 'Script AI', subtitle: 'Taglish / English long & short-form scripting' },
  { role: 'storyboard', name: 'Storyboard AI', subtitle: 'Visual beats, framing, camera & scene generation' },
  { role: 'thumbnail', name: 'Thumbnail AI', subtitle: 'High-CTR monochrome packaging & image refinement' },
  { role: 'reference', name: 'Reference AI', subtitle: 'Document extraction, visual style & metadata tagging' },
  { role: 'analytics', name: 'YouTube Analytics AI', subtitle: 'Channel metrics, retention curves & video audits' },
];

const MonochromeSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}> = ({ checked, onChange, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
      checked
        ? 'bg-zinc-200 border-white'
        : 'bg-[#1D1D22] border-white/15'
    }`}
  >
    <span
      className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
        checked ? 'translate-x-6 bg-[#0B0B0E]' : 'translate-x-1 bg-zinc-400'
      }`}
    />
  </button>
);

export const SettingsPage: React.FC = () => {
  const {
    store,
    apiStatus,
    refreshApiStatus,
    settingsSubView,
    setSettingsSubView,
    updateSettings,
    markAllNotificationsRead,
    uploadMediaFileToLibrary,
    fetchStorageSummary,
    restoreArchivedAsset,
    permanentlyDeleteArchivedItem,
    updateReference,
    clearConversationMessages,
    deleteConversation,
    exportBackup,
    importBackup,
    resetSettingsOnly,
    authUser,
    authLoading,
    authError,
    googleSignInConfigured,
    googleClientId,
    signInWithGoogleIdToken,
    signOutGoogleAccount,
    clearGoogleAuthError,
    resetWorkspace,
    oauthConnecting,
    oauthError,
    connectYouTubeOAuth,
    switchYouTubeOAuthAccount,
    disconnectYouTubeOAuth,
    openEditorWorkspace,
    cloudUser,
    cloudSyncStatus,
    cloudSyncError,
    cloudLastSyncedAt,
    cloudDocCount,
    cloudAuthBusy,
    cloudStorageStatus,
    cloudPendingMediaCount,
    cloudDeletedItems,
    signInCloudSync,
    signOutCloudSync,
    syncCloudNow,
    retryPendingMediaUploads,
    refreshDeletedCloudItems,
    restoreDeletedCloudItem,
  } = useStudio();

  const [recoveryVaultOpen, setRecoveryVaultOpen] = useState(false);
  const [restoringDeletedId, setRestoringDeletedId] = useState<string | null>(null);

  const isNestedEditorPreview =
    typeof window !== 'undefined' && window.location.search.includes('editorPreview=1');

  const activeSubView: SettingsSubView =
    settingsSubView && VALID_SUB_VIEWS.has(settingsSubView as SettingsSubView)
      ? (settingsSubView as SettingsSubView)
      : 'overview';

  const openSubView = (view: SettingsSubView) => {
    setSettingsSubView(view === 'overview' ? null : view);
  };

  // Profile / Account local draft state
  const [creatorName, setCreatorName] = useState(store.settings.creatorName);
  const [creatorEmail, setCreatorEmail] = useState(store.settings.creatorEmail || '');
  const [creatorRoleLabel, setCreatorRoleLabel] = useState(store.settings.creatorRoleLabel || 'Creator');
  const [tagline, setTagline] = useState(store.settings.tagline);
  const [quote, setQuote] = useState(store.settings.quote);
  const [defaultLanguage, setDefaultLanguage] = useState(store.settings.defaultLanguage);
  const [youtubeHandle, setYoutubeHandle] = useState(store.settings.youtubeChannelHandle);
  const [youtubeChannelId, setYoutubeChannelId] = useState(store.settings.youtubeChannelId);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  // Storage & feedback state
  const [storageSummary, setStorageSummary] = useState<StudioStorageSummary | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);
  const [noticeMessage, setNoticeMessage] = useState('');
  const [copiedRedirectUri, setCopiedRedirectUri] = useState(false);

  // Confirm dialogs
  const [resetSettingsConfirmOpen, setResetSettingsConfirmOpen] = useState(false);
  const [resetWorkspaceConfirmOpen, setResetWorkspaceConfirmOpen] = useState(false);
  const [permDeleteTarget, setPermDeleteTarget] = useState<{
    entityType: 'project' | 'script' | 'reference' | 'thumbnail' | 'note';
    id: string;
    title: string;
  } | null>(null);

  // Keep form fields synced if resetSettingsOnly runs
  useEffect(() => {
    setCreatorName(store.settings.creatorName);
    setCreatorEmail(store.settings.creatorEmail || '');
    setCreatorRoleLabel(store.settings.creatorRoleLabel || 'Creator');
    setTagline(store.settings.tagline);
    setQuote(store.settings.quote);
    setDefaultLanguage(store.settings.defaultLanguage);
    setYoutubeHandle(store.settings.youtubeChannelHandle);
    setYoutubeChannelId(store.settings.youtubeChannelId);
  }, [store.settings]);

  const loadStorage = useCallback(async () => {
    setStorageLoading(true);
    const res = await fetchStorageSummary();
    setStorageLoading(false);
    if (res.ok && res.summary) {
      setStorageSummary(res.summary);
    }
  }, [fetchStorageSummary]);

  useEffect(() => {
    if (activeSubView === 'storage' || activeSubView === 'workspace' || activeSubView === 'privacy') {
      void loadStorage();
    }
  }, [activeSubView, loadStorage]);

  const flashNotice = (msg: string) => {
    setNoticeMessage(msg);
    window.setTimeout(() => setNoticeMessage(''), 3000);
  };

  const notifPrefs: NotificationPreferences = {
    completedTasks: store.settings.notificationPrefs?.completedTasks ?? true,
    failedTasks: store.settings.notificationPrefs?.failedTasks ?? true,
    pendingApprovals: store.settings.notificationPrefs?.pendingApprovals ?? true,
    aiActivity: store.settings.notificationPrefs?.aiActivity ?? true,
    fileUploads: store.settings.notificationPrefs?.fileUploads ?? true,
    systemAlerts: store.settings.notificationPrefs?.systemAlerts ?? true,
  };

  const aiToolPermissions: AiToolPermissions = {
    script: store.settings.aiToolPermissions?.script ?? true,
    storyboard: store.settings.aiToolPermissions?.storyboard ?? true,
    thumbnail: store.settings.aiToolPermissions?.thumbnail ?? true,
    reference: store.settings.aiToolPermissions?.reference ?? true,
    analytics: store.settings.aiToolPermissions?.analytics ?? true,
    fileManager: store.settings.aiToolPermissions?.fileManager ?? true,
  };

  const privacyPrefs: PrivacySecurityPreferences = {
    allowWebGrounding: store.settings.privacyPrefs?.allowWebGrounding ?? true,
    allowReferenceSharingAcrossAssistants:
      store.settings.privacyPrefs?.allowReferenceSharingAcrossAssistants ?? true,
    auditLoggingEnabled: store.settings.privacyPrefs?.auditLoggingEnabled ?? true,
  };

  const handleSaveAccount = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings({
      creatorName: creatorName.trim() || 'CuriousPsychTy',
      creatorEmail: creatorEmail.trim(),
      creatorRoleLabel: creatorRoleLabel.trim() || 'Creator',
      tagline: tagline.trim() || 'Build. Learn. Create. Grow.',
      quote: quote.trim() || 'Maging ikaw kung sino ka.',
      defaultLanguage: defaultLanguage.trim() || 'Taglish (Filipino + English)',
      youtubeChannelHandle: youtubeHandle.trim(),
      youtubeChannelId: youtubeChannelId.trim(),
    });
    flashNotice('Account profile saved.');
  };

  const handleAvatarSelected = async (file: File) => {
    setAvatarUploading(true);
    const res = await uploadMediaFileToLibrary(file, {
      title: `${store.settings.creatorName || 'Creator'} Profile Avatar`,
      allowDuplicate: true,
    });
    setAvatarUploading(false);
    if (res.ok && res.fileUrl) {
      updateSettings({ profileAvatarUrl: res.fileUrl });
      flashNotice('Profile photo updated.');
    } else {
      flashNotice(res.error || 'Could not upload avatar.');
    }
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = importBackup(String(reader.result || ''));
      if (result.ok) {
        flashNotice('Workspace backup restored successfully.');
      } else {
        flashNotice(`Backup import failed: ${result.error}`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const aiResponseStyle = store.settings.aiResponseStyle || 'Balanced';
  const referencePriority = store.settings.referencePriority ?? true;
  const defaultProjectMode = store.settings.defaultProjectMode || 'auto';
  const autoSaveEnabled = store.settings.autoSaveEnabled ?? true;
  const taskUpdatesEnabled = notifPrefs.completedTasks || notifPrefs.failedTasks;

  const archivedProjects = store.projects.filter((p) => Boolean(p.archivedAt));
  const archivedReferences = store.references.filter((r) => Boolean(r.archivedAt));
  const archivedScripts = store.scripts.filter((s) => Boolean(s.archivedAt));
  const archivedThumbnails = store.thumbnailConcepts.filter((t) => Boolean(t.archivedAt));
  const archivedNotes = store.notes.filter((n) => Boolean(n.archivedAt));
  const unreadNotifCount = store.notifications.filter((n) => !n.read).length;

  const systemConnectedLabel = apiStatus.geminiConfigured ? 'All Systems Online' : 'Setup Needed';

  const creatorInitial = (store.settings.creatorName || 'C').charAt(0).toUpperCase();

  // Sub-view Header Wrapper
  const SubViewHeader: React.FC<{ title: string; subtitle?: string }> = ({ title, subtitle }) => (
    <div className="flex items-center gap-3 pb-3 border-b border-white/10">
      <button
        type="button"
        onClick={() => openSubView('overview')}
        aria-label="Back to Settings"
        className="min-h-[42px] min-w-[42px] rounded-xl bg-[#0D0D11] border border-white/15 flex items-center justify-center text-white hover:bg-white/10 shrink-0"
      >
        <ArrowLeft className="w-4 h-4" />
      </button>
      <div className="min-w-0">
        <h1 className="text-lg font-semibold text-white truncate">{title}</h1>
        {subtitle && <p className="text-xs text-zinc-400 truncate">{subtitle}</p>}
      </div>
    </div>
  );

  // ===========================================================================
  // OVERVIEW SCREEN (Matches Reference Settings Screenshot)
  // ===========================================================================
  if (activeSubView === 'overview') {
    return (
      <div className="w-full flex-1 flex flex-col space-y-3.5 pb-4">
        {/* Top Hero Row */}
        <div className="flex items-center justify-between gap-3 pt-0.5 pb-1">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-[#101014] border border-white/15 flex items-center justify-center shrink-0">
              <SettingsIcon className="w-6 h-6 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold tracking-tight text-white leading-tight">
                Settings
              </h1>
              <p className="text-xs text-zinc-400 mt-0.5 leading-snug">
                Customize your studio experience.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => openSubView('connections')}
            className="min-h-[34px] px-3 py-1.5 rounded-full bg-[#0E1110] border border-white/15 hover:border-white/30 text-[11px] font-medium text-white inline-flex items-center gap-2 shrink-0"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                apiStatus.geminiConfigured ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
            <span>{systemConnectedLabel}</span>
          </button>
        </div>

        {noticeMessage && (
          <div className="px-3.5 py-2.5 rounded-xl border border-white/25 bg-[#131318] text-xs text-white">
            {noticeMessage}
          </div>
        )}

        <PWAInstallButton variant="card" />

        {/* 1. Account Settings Card */}
        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => openSubView('account')}
            className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <User className="w-4 h-4 text-zinc-300 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">Account Settings</p>
                <p className="text-[11px] text-zinc-400">Manage your profile and account</p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
          </button>

          <div className="border-t border-white/10 px-4 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-full bg-[#15151A] border border-white/25 flex items-center justify-center text-sm font-semibold text-white overflow-hidden shrink-0">
                {isSafeImageSrc(store.settings.profileAvatarUrl) ? (
                  <img
                    src={store.settings.profileAvatarUrl}
                    alt={store.settings.creatorName}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span>{creatorInitial}</span>
                )}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">
                  {store.settings.creatorName || 'CuriousPsychTy'}
                </p>
                <p className="text-[11px] text-zinc-400 truncate">
                  {store.settings.creatorRoleLabel || 'Creator'} ·{' '}
                  {apiStatus.youtubeAnalyticsOAuthReady
                    ? 'OAuth Connected'
                    : apiStatus.geminiConfigured
                    ? 'Connected Studio'
                    : 'Local Workspace'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => openSubView('account')}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#16161B] border border-white/15 hover:border-white/30 text-xs font-semibold text-white shrink-0"
            >
              Edit Profile
            </button>
          </div>

          {/* Inline Google Sign-In (Popup) row */}
          <div className="border-t border-white/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-[#09090C]">
            {authUser ? (
              <>
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-7 h-7 rounded-full bg-[#15151A] border border-white/20 overflow-hidden flex items-center justify-center text-[11px] font-semibold text-white shrink-0">
                    {isSafeImageSrc(authUser.picture) ? (
                      <img
                        src={authUser.picture}
                        alt={authUser.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span>{(authUser.name || authUser.email || 'G').slice(0, 1).toUpperCase()}</span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-white truncate">{authUser.name}</p>
                    <p className="text-[11px] text-zinc-400 truncate">{authUser.email}</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={authLoading}
                  onClick={() => {
                    void signOutGoogleAccount().then(() => {
                      flashNotice('Signed out of your Google account.');
                    });
                  }}
                  className="min-h-[34px] px-3 rounded-xl bg-[#16161B] border border-white/15 hover:border-white/30 disabled:opacity-50 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1.5 shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </>
            ) : (
              <>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white">Google Sign-In</p>
                  <p className="text-[11px] text-zinc-400">
                    Sign in via popup without leaving this page
                  </p>
                </div>
                <GoogleSignInButton
                  clientId={googleClientId}
                  configured={googleSignInConfigured}
                  loading={authLoading}
                  compact
                  onCredential={async (idToken, platform) => {
                    const res = await signInWithGoogleIdToken(idToken, platform);
                    if (res.ok && res.user) {
                      flashNotice(`Signed in as ${res.user.email}.`);
                    }
                  }}
                  onError={(msg) => flashNotice(msg)}
                />
              </>
            )}
          </div>

          {/* Cloud Workspace Sync & Cross-Device Recovery (Cloud Firestore) */}
          <div className="border-t border-white/10 px-4 py-3 space-y-2.5 bg-[#07070A]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {cloudUser ? (
                <>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-full bg-[#15151A] border border-white/20 overflow-hidden flex items-center justify-center text-white shrink-0">
                      {isSafeImageSrc(cloudUser.photoURL || undefined) ? (
                        <img
                          src={cloudUser.photoURL || undefined}
                          alt={cloudUser.displayName || cloudUser.email || 'Cloud Account'}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Cloud className="w-3.5 h-3.5 text-white" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white truncate">
                        Cloud Sync · {cloudUser.email || cloudUser.displayName || 'Connected'}
                      </p>
                      <p className="text-[11px] text-zinc-400 truncate">
                        {cloudSyncStatus === 'syncing'
                          ? 'Syncing changes to Cloud Firestore...'
                          : cloudSyncStatus === 'loading'
                          ? 'Loading your cloud workspace...'
                          : cloudSyncStatus === 'pending_offline'
                          ? 'Offline · Changes queued locally'
                          : cloudSyncStatus === 'quota_exceeded'
                          ? 'Daily free-tier quota reached · Saved locally'
                          : cloudSyncStatus === 'error'
                          ? 'Sync error · Local backup safe'
                          : `Synced · ${cloudDocCount} record${cloudDocCount === 1 ? '' : 's'}${
                              cloudLastSyncedAt
                                ? ` · ${new Date(cloudLastSyncedAt).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}`
                                : ''
                            }`}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={cloudAuthBusy || cloudSyncStatus === 'syncing' || cloudSyncStatus === 'loading'}
                      onClick={() => {
                        void syncCloudNow().then((res) => {
                          if (res.ok) {
                            flashNotice(
                              res.written && res.written > 0
                                ? `Synced ${res.written} updated record(s) to cloud.`
                                : 'Cloud workspace is already up to date.'
                            );
                          } else if (res.error) {
                            flashNotice(res.error);
                          }
                        });
                      }}
                      className="min-h-[32px] px-2.5 rounded-lg bg-[#16161B] border border-white/15 hover:border-white/30 disabled:opacity-50 text-[11px] font-medium text-white inline-flex items-center gap-1.5"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${
                          cloudSyncStatus === 'syncing' || cloudSyncStatus === 'loading'
                            ? 'animate-spin'
                            : ''
                        }`}
                      />
                      <span>Sync Now</span>
                    </button>
                    <button
                      type="button"
                      disabled={cloudAuthBusy}
                      onClick={() => {
                        void signOutCloudSync().then(() => {
                          flashNotice('Signed out of Cloud Sync. Local data remains on this device.');
                        });
                      }}
                      className="min-h-[32px] px-2.5 rounded-lg bg-[#111115] border border-white/12 hover:border-white/30 disabled:opacity-50 text-[11px] font-medium text-zinc-300 hover:text-white inline-flex items-center gap-1"
                    >
                      <LogOut className="w-3 h-3" />
                      <span>Disconnect</span>
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-full bg-[#141418] border border-white/15 flex items-center justify-center shrink-0">
                      <CloudOff className="w-3.5 h-3.5 text-zinc-400" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white">Cloud Workspace Sync</p>
                      <p className="text-[11px] text-zinc-400">
                        Back up &amp; sync projects, scripts, chats, and settings across devices
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={cloudAuthBusy}
                    onClick={() => {
                      void signInCloudSync().then((res) => {
                        if (res.ok) {
                          flashNotice(
                            `Cloud Sync connected as ${res.email || 'your Google account'}.`
                          );
                        } else if (res.error) {
                          flashNotice(res.error);
                        }
                      });
                    }}
                    className="min-h-[34px] px-3.5 rounded-xl bg-white text-black hover:bg-zinc-200 disabled:opacity-50 text-[11px] font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    <span>{cloudAuthBusy ? 'Connecting...' : 'Enable Cloud Sync'}</span>
                  </button>
                </>
              )}
            </div>
            {cloudUser && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/8 text-[11px] text-zinc-400">
                <span>
                  Status:{' '}
                  <strong className="text-zinc-200 font-medium">
                    {cloudSyncStatus === 'syncing'
                      ? 'Syncing'
                      : cloudSyncStatus === 'loading'
                      ? 'Loading'
                      : cloudSyncStatus === 'pending_offline'
                      ? 'Pending offline changes'
                      : cloudSyncStatus === 'quota_exceeded'
                      ? 'Daily quota reached'
                      : cloudSyncStatus === 'error'
                      ? 'Synchronization failed'
                      : 'Enabled · Synced'}
                  </strong>
                  {cloudPendingMediaCount > 0 && (
                    <> · {cloudPendingMediaCount} file{cloudPendingMediaCount === 1 ? '' : 's'} awaiting upload</>
                  )}
                </span>
                <div className="flex items-center gap-2">
                  {cloudPendingMediaCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        void retryPendingMediaUploads().then(({ uploaded, remaining }) => {
                          if (uploaded > 0) {
                            flashNotice(
                              `Uploaded ${uploaded} queued file${uploaded === 1 ? '' : 's'} to cloud storage.`
                            );
                          } else if (remaining > 0) {
                            flashNotice(
                              `${remaining} file${remaining === 1 ? '' : 's'} still queued locally (check connection or Firebase Storage rules).`
                            );
                          }
                        });
                      }}
                      className="text-[11px] font-medium text-white underline underline-offset-2 hover:text-zinc-200"
                    >
                      Retry Uploads
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const next = !recoveryVaultOpen;
                      setRecoveryVaultOpen(next);
                      if (next) void refreshDeletedCloudItems();
                    }}
                    className="text-[11px] font-medium text-zinc-300 hover:text-white"
                  >
                    {recoveryVaultOpen
                      ? 'Hide Recovery'
                      : `Recovery Vault (${cloudDeletedItems.length})`}
                  </button>
                </div>
              </div>
            )}
            {cloudUser && cloudStorageStatus === 'unavailable' && (
              <p className="text-[11px] text-zinc-400 bg-[#101014] border border-white/10 rounded-lg px-2.5 py-1.5 leading-snug">
                File metadata syncs via Firestore. Binary uploads are kept on local server storage until Firebase Storage and <span className="text-zinc-200 font-mono">storage.rules</span> are enabled in Firebase Console.
              </p>
            )}
            {cloudUser && recoveryVaultOpen && (
              <div className="bg-[#0B0B0F] border border-white/10 rounded-xl p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-medium text-zinc-200">
                    Recently Deleted Cloud Records
                  </p>
                  <button
                    type="button"
                    onClick={() => void refreshDeletedCloudItems()}
                    className="text-[10px] text-zinc-400 hover:text-white"
                  >
                    Refresh
                  </button>
                </div>
                {cloudDeletedItems.length === 0 ? (
                  <p className="text-[11px] text-zinc-500">
                    No recently deleted records in your recovery vault.
                  </p>
                ) : (
                  <div className="max-h-40 overflow-y-auto divide-y divide-white/8">
                    {cloudDeletedItems.slice(0, 20).map((item) => (
                      <div
                        key={item.id}
                        className="py-1.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-[11px] text-white truncate">{item.title}</p>
                          <p className="text-[10px] text-zinc-500 truncate">
                            {item.sourceCollection}
                            {item.deletedAt
                              ? ` · ${new Date(item.deletedAt).toLocaleDateString()}`
                              : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={restoringDeletedId === item.id}
                          onClick={() => {
                            setRestoringDeletedId(item.id);
                            void restoreDeletedCloudItem(item.id)
                              .then((res) => {
                                if (res.ok) {
                                  flashNotice(`Restored "${res.title || item.title}".`);
                                } else if (res.error) {
                                  flashNotice(res.error);
                                }
                              })
                              .finally(() => setRestoringDeletedId(null));
                          }}
                          className="px-2 py-1 rounded-md bg-[#16161B] border border-white/15 hover:border-white/35 disabled:opacity-50 text-[10px] font-medium text-white shrink-0"
                        >
                          {restoringDeletedId === item.id ? 'Restoring...' : 'Restore'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {cloudSyncError && (
              <p className="text-[11px] text-zinc-300 bg-[#121216] border border-white/15 rounded-lg px-2.5 py-2 break-words leading-snug">
                {cloudSyncError}
              </p>
            )}
          </div>
        </section>

        {/* 2. AI Preferences Card */}
        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => openSubView('ai')}
            className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Sparkles className="w-4 h-4 text-zinc-300 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">AI Preferences</p>
                <p className="text-[11px] text-zinc-400">Configure how AI assistants work</p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
          </button>

          <div className="border-t border-white/10 divide-y divide-white/10">
            <div className="px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Brain className="w-4 h-4 text-zinc-300 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white">AI Response Style</p>
                  <p className="text-[11px] text-zinc-400 truncate">
                    {aiResponseStyle === 'Balanced'
                      ? 'Balanced (Recommended)'
                      : aiResponseStyle === 'Concise'
                      ? 'Concise & direct'
                      : 'Detailed & analytical'}
                  </p>
                </div>
              </div>
              <select
                aria-label="AI Response Style"
                value={aiResponseStyle}
                onChange={(e) =>
                  updateSettings({
                    aiResponseStyle: e.target.value as 'Balanced' | 'Concise' | 'Detailed',
                  })
                }
                className="min-h-[36px] bg-[#16161B] border border-white/15 rounded-xl px-3 text-xs font-medium text-white focus:outline-none shrink-0"
              >
                <option value="Balanced">Balanced</option>
                <option value="Concise">Concise</option>
                <option value="Detailed">Detailed</option>
              </select>
            </div>

            <div className="px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <MessageSquare className="w-4 h-4 text-zinc-300 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white">Reference Priority</p>
                  <p className="text-[11px] text-zinc-400 truncate">Use selected references first</p>
                </div>
              </div>
              <MonochromeSwitch
                label="Reference Priority"
                checked={referencePriority}
                onChange={(next) => updateSettings({ referencePriority: next })}
              />
            </div>
          </div>
        </section>

        {/* 3. Workspace Settings Card */}
        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => openSubView('workspace')}
            className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Folder className="w-4 h-4 text-zinc-300 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">Workspace Settings</p>
                <p className="text-[11px] text-zinc-400">Manage your projects and workspace</p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
          </button>

          <div className="border-t border-white/10 divide-y divide-white/10">
            <div className="px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Folder className="w-4 h-4 text-zinc-300 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white">Default Project Location</p>
                  <p className="text-[11px] text-zinc-400 truncate">
                    {defaultProjectMode === 'auto'
                      ? 'Last used project'
                      : defaultProjectMode === 'specific'
                      ? 'Specific project'
                      : 'Global workspace'}
                  </p>
                </div>
              </div>
              <select
                aria-label="Default Project Location"
                value={defaultProjectMode}
                onChange={(e) =>
                  updateSettings({
                    defaultProjectMode: e.target.value as 'auto' | 'specific' | 'none',
                  })
                }
                className="min-h-[36px] bg-[#16161B] border border-white/15 rounded-xl px-3 text-xs font-medium text-white focus:outline-none shrink-0"
              >
                <option value="auto">Auto</option>
                <option value="specific">Specific</option>
                <option value="none">None</option>
              </select>
            </div>

            <div className="px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Save className="w-4 h-4 text-zinc-300 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white">Auto-Save</p>
                  <p className="text-[11px] text-zinc-400 truncate">Save changes automatically</p>
                </div>
              </div>
              <MonochromeSwitch
                label="Auto-Save"
                checked={autoSaveEnabled}
                onChange={(next) => updateSettings({ autoSaveEnabled: next })}
              />
            </div>
          </div>
        </section>

        {/* 4. Notifications Card */}
        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => openSubView('notifications')}
            className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Bell className="w-4 h-4 text-zinc-300 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">Notifications</p>
                <p className="text-[11px] text-zinc-400">Control what you get notified about</p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
          </button>

          <div className="border-t border-white/10 divide-y divide-white/10">
            <div className="px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-zinc-300 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white">Task Updates</p>
                  <p className="text-[11px] text-zinc-400 truncate">Get notified when tasks complete</p>
                </div>
              </div>
              <MonochromeSwitch
                label="Task Updates"
                checked={taskUpdatesEnabled}
                onChange={(next) =>
                  updateSettings({
                    notificationPrefs: {
                      ...notifPrefs,
                      completedTasks: next,
                      failedTasks: next,
                    },
                  })
                }
              />
            </div>

            <div className="px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Sparkles className="w-4 h-4 text-zinc-300 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white">AI Assistant Activity</p>
                  <p className="text-[11px] text-zinc-400 truncate">Notify about AI actions and results</p>
                </div>
              </div>
              <MonochromeSwitch
                label="AI Assistant Activity"
                checked={notifPrefs.aiActivity}
                onChange={(next) =>
                  updateSettings({
                    notificationPrefs: { ...notifPrefs, aiActivity: next },
                  })
                }
              />
            </div>

            <div className="px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <AlertCircle className="w-4 h-4 text-zinc-300 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white">System Alerts</p>
                  <p className="text-[11px] text-zinc-400 truncate">Important updates and maintenance</p>
                </div>
              </div>
              <MonochromeSwitch
                label="System Alerts"
                checked={notifPrefs.systemAlerts}
                onChange={(next) =>
                  updateSettings({
                    notificationPrefs: { ...notifPrefs, systemAlerts: next },
                  })
                }
              />
            </div>
          </div>
        </section>

        {/* 5. Privacy & Security Card */}
        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => openSubView('privacy')}
            className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Shield className="w-4 h-4 text-zinc-300 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">Privacy &amp; Security</p>
                <p className="text-[11px] text-zinc-400">Keep your data safe and secure</p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
          </button>

          <div className="border-t border-white/10 divide-y divide-white/10">
            <div className="px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Lock className="w-4 h-4 text-zinc-300 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white">Data Privacy</p>
                  <p className="text-[11px] text-zinc-400 truncate">Manage data sharing and permissions</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openSubView('privacy')}
                className="min-h-[36px] px-3.5 rounded-xl bg-[#16161B] border border-white/15 hover:border-white/30 text-xs font-medium text-white shrink-0"
              >
                Manage
              </button>
            </div>

            <div className="px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <ExternalLink className="w-4 h-4 text-zinc-300 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white">Connected Accounts</p>
                  <p className="text-[11px] text-zinc-400 truncate">YouTube and other services</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openSubView('connections')}
                className="min-h-[36px] px-3.5 rounded-xl bg-[#16161B] border border-white/15 hover:border-white/30 text-xs font-medium text-white shrink-0"
              >
                Manage
              </button>
            </div>
          </div>
        </section>

        {/* 5B. Editor President AI Card (Settings-Only Entry) */}
        <section className="bg-[#0B0B0E] border border-white/15 rounded-2xl overflow-hidden">
          <button
            type="button"
            disabled={isNestedEditorPreview}
            onClick={openEditorWorkspace}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-white/[0.04] disabled:opacity-50 text-left transition-colors"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#15151A] border border-white/15 flex items-center justify-center shrink-0">
                <Code2 className="w-4 h-4 text-white" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-semibold text-white">Editor President AI</p>
                  <span className="text-[10px] font-mono text-zinc-400">
                    · {apiStatus.editorPresident?.presidentKeyConfigured ? 'Key Ready' : 'Key Required'}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
                  Build, edit, preview, and improve your application with AI assistance.
                </p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
          </button>
        </section>

        {/* 6. About CuriousPsychTy AI Corp. Card */}
        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => openSubView('about')}
            className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Info className="w-4 h-4 text-zinc-300 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">About CuriousPsychTy AI Corp.</p>
                <p className="text-[11px] text-zinc-400">App information and resources</p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
          </button>

          <div className="border-t border-white/10 divide-y divide-white/10">
            <div className="px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Box className="w-4 h-4 text-zinc-300 shrink-0" />
                <span className="text-xs font-medium text-white">Version</span>
              </div>
              <span className="text-xs font-mono text-zinc-400">v{apiStatus.appVersion || '1.0.0'}</span>
            </div>

            <button
              type="button"
              onClick={() => openSubView('terms')}
              className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] text-left"
            >
              <div className="flex items-center gap-3">
                <FileText className="w-4 h-4 text-zinc-300 shrink-0" />
                <span className="text-xs font-medium text-white">Terms of Service</span>
              </div>
              <span className="text-xs text-zinc-400 inline-flex items-center gap-1">
                <span>Read the terms</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => openSubView('privacy_policy')}
              className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] text-left"
            >
              <div className="flex items-center gap-3">
                <ShieldCheck className="w-4 h-4 text-zinc-300 shrink-0" />
                <span className="text-xs font-medium text-white">Privacy Policy</span>
              </div>
              <span className="text-xs text-zinc-400 inline-flex items-center gap-1">
                <span>Read the policy</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </span>
            </button>
          </div>
        </section>

        {/* Bottom Reset Settings Button */}
        <button
          type="button"
          onClick={() => setResetSettingsConfirmOpen(true)}
          className="w-full min-h-[54px] px-4 py-3 rounded-2xl bg-[#0B0B0E] border border-white/15 hover:border-white/30 flex items-center justify-center gap-3 transition-colors"
        >
          <RotateCcw className="w-4 h-4 text-zinc-200" />
          <div className="text-left">
            <p className="text-sm font-semibold text-white leading-tight">Reset Settings</p>
            <p className="text-[11px] text-zinc-400 leading-tight mt-0.5">Restore default settings</p>
          </div>
        </button>

        <ConfirmDialog
          open={resetSettingsConfirmOpen}
          title="Reset Settings Only"
          message="Restore all Settings preferences to defaults? All of your projects, references, files, scripts, storyboards, thumbnails, notes, and AI conversations stay intact."
          confirmLabel="Reset Settings"
          destructive
          onConfirm={() => {
            void resetSettingsOnly().then((res) => {
              flashNotice(
                res.ok
                  ? 'Settings restored to defaults. All workspace data preserved.'
                  : res.error || 'Settings reset applied locally.'
              );
            });
          }}
          onCancel={() => setResetSettingsConfirmOpen(false)}
        />
      </div>
    );
  }

  // ===========================================================================
  // SUB-VIEW: ACCOUNT PROFILE
  // ===========================================================================
  if (activeSubView === 'account') {
    return (
      <div className="w-full flex-1 flex flex-col space-y-4 pb-6">
        <SubViewHeader title="Account Settings" subtitle="Profile details, avatar, and creator defaults" />

        {noticeMessage && (
          <div className="px-3.5 py-2.5 rounded-xl border border-white/25 bg-[#131318] text-xs text-white">
            {noticeMessage}
          </div>
        )}

        <input
          ref={avatarInputRef}
          type="file"
          accept="image/*"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleAvatarSelected(f);
            e.target.value = '';
          }}
          className="hidden"
        />

        {/* Shared Google Account Identity (Web Popup + Android Credential Manager) */}
        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white">Google Account</p>
              <p className="text-xs text-zinc-400">
                Single identity shared across Web and native Android APK sign-in.
              </p>
            </div>
            {authUser && (
              <span className="px-2 py-0.5 rounded-md border border-white/15 bg-[#15151A] text-[10px] font-medium text-zinc-200 shrink-0">
                Signed In
              </span>
            )}
          </div>

          {authError && (
            <div className="px-3 py-2 rounded-xl border border-white/20 bg-[#15151A] text-xs text-zinc-200 flex items-center justify-between gap-2">
              <span className="min-w-0">{authError}</span>
              <button
                type="button"
                onClick={clearGoogleAuthError}
                className="text-[11px] text-zinc-400 hover:text-white shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {authUser ? (
            <div className="rounded-xl border border-white/10 bg-[#08080A] p-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-full bg-[#15151A] border border-white/20 overflow-hidden flex items-center justify-center text-sm font-semibold text-white shrink-0">
                  {isSafeImageSrc(authUser.picture) ? (
                    <img
                      src={authUser.picture}
                      alt={authUser.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span>{(authUser.name || authUser.email || 'G').slice(0, 1).toUpperCase()}</span>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">{authUser.name}</p>
                  <p className="text-xs text-zinc-400 truncate">{authUser.email}</p>
                  <p className="text-[10px] text-zinc-500 mt-0.5">
                    Platforms: {authUser.platforms.map((p) => (p === 'android' ? 'Android' : 'Web')).join(' · ')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={authLoading}
                onClick={() => {
                  void signOutGoogleAccount().then(() => {
                    flashNotice('Signed out of your Google account.');
                  });
                }}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#16161B] border border-white/15 hover:border-white/30 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <GoogleSignInButton
                clientId={googleClientId}
                configured={googleSignInConfigured}
                loading={authLoading}
                onCredential={async (idToken, platform) => {
                  const res = await signInWithGoogleIdToken(idToken, platform);
                  if (res.ok && res.user) {
                    flashNotice(`Signed in as ${res.user.email}. Your current workspace state was preserved.`);
                  }
                }}
                onError={(msg) => flashNotice(msg)}
              />
              <p className="text-[11px] text-zinc-500 leading-relaxed">
                Opens Google&apos;s account picker in a popup and keeps your current Studio state intact.
              </p>
            </div>
          )}
        </section>

        <div className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-14 h-14 rounded-full bg-[#15151A] border border-white/25 flex items-center justify-center text-lg font-semibold text-white overflow-hidden shrink-0">
              {isSafeImageSrc(store.settings.profileAvatarUrl) ? (
                <img
                  src={store.settings.profileAvatarUrl}
                  alt={creatorName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <span>{creatorInitial}</span>
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white truncate">{creatorName || 'CuriousPsychTy'}</p>
              <p className="text-xs text-zinc-400 truncate">{creatorRoleLabel || 'Creator'}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={avatarUploading}
              onClick={() => avatarInputRef.current?.click()}
              className="min-h-[40px] px-3.5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-50"
            >
              {avatarUploading ? 'Uploading...' : 'Change Photo'}
            </button>
            {store.settings.profileAvatarUrl && (
              <button
                type="button"
                onClick={() => updateSettings({ profileAvatarUrl: '' })}
                className="min-h-[40px] px-3 rounded-xl border border-white/15 text-xs text-zinc-300"
              >
                Remove
              </button>
            )}
          </div>
        </div>

        <form onSubmit={handleSaveAccount} className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-4 space-y-3.5">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Creator Display Name</label>
            <input
              type="text"
              value={creatorName}
              onChange={(e) => setCreatorName(e.target.value)}
              className="w-full min-h-[44px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Role Label</label>
              <input
                type="text"
                value={creatorRoleLabel}
                onChange={(e) => setCreatorRoleLabel(e.target.value)}
                placeholder="Creator"
                className="w-full min-h-[44px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Contact Email (Optional)</label>
              <input
                type="email"
                inputMode="email"
                value={creatorEmail}
                onChange={(e) => setCreatorEmail(e.target.value)}
                placeholder="creator@example.com"
                className="w-full min-h-[44px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Default Script Language</label>
            <input
              type="text"
              value={defaultLanguage}
              onChange={(e) => setDefaultLanguage(e.target.value)}
              className="w-full min-h-[44px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Studio Tagline</label>
            <input
              type="text"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              className="w-full min-h-[44px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Personal Quote</label>
            <input
              type="text"
              value={quote}
              onChange={(e) => setQuote(e.target.value)}
              className="w-full min-h-[44px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">YouTube Channel Handle</label>
              <input
                type="text"
                value={youtubeHandle}
                onChange={(e) => setYoutubeHandle(e.target.value)}
                placeholder="@CuriousPsychty"
                className="w-full min-h-[44px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">YouTube Channel ID</label>
              <input
                type="text"
                value={youtubeChannelId}
                onChange={(e) => setYoutubeChannelId(e.target.value)}
                placeholder="UC..."
                className="w-full min-h-[44px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white"
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full min-h-[44px] rounded-xl bg-white text-black text-sm font-semibold hover:bg-zinc-200"
          >
            Save Profile
          </button>
        </form>
      </div>
    );
  }

  // ===========================================================================
  // SUB-VIEW: AI PREFERENCES & AI SYSTEM MANAGEMENT
  // ===========================================================================
  if (activeSubView === 'ai') {
    return (
      <div className="w-full flex-1 flex flex-col space-y-4 pb-6">
        <SubViewHeader
          title="AI Preferences & System Management"
          subtitle="Orchestration rules, tool permissions, and per-AI chat histories"
        />

        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl divide-y divide-white/10">
          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">AI Response Style</p>
              <p className="text-[11px] text-zinc-400">Tone and verbosity across all assistants</p>
            </div>
            <select
              aria-label="AI Response Style Detail"
              value={aiResponseStyle}
              onChange={(e) =>
                updateSettings({
                  aiResponseStyle: e.target.value as 'Balanced' | 'Concise' | 'Detailed',
                })
              }
              className="min-h-[38px] bg-[#16161B] border border-white/15 rounded-xl px-3 text-xs text-white"
            >
              <option value="Balanced">Balanced</option>
              <option value="Concise">Concise</option>
              <option value="Detailed">Detailed</option>
            </select>
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Context Retrieval Mode</p>
              <p className="text-[11px] text-zinc-400">How AI searches workspace references</p>
            </div>
            <select
              aria-label="Context Retrieval Mode"
              value={store.settings.contextRetrievalMode || 'focused'}
              onChange={(e) =>
                updateSettings({
                  contextRetrievalMode: e.target.value as 'focused' | 'project_wide' | 'manual_only',
                })
              }
              className="min-h-[38px] bg-[#16161B] border border-white/15 rounded-xl px-3 text-xs text-white"
            >
              <option value="focused">Focused</option>
              <option value="project_wide">Project-Wide</option>
              <option value="manual_only">Manual Only</option>
            </select>
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Reference Priority</p>
              <p className="text-[11px] text-zinc-400">Rank AI-selected references first in prompts</p>
            </div>
            <MonochromeSwitch
              label="Reference Priority"
              checked={referencePriority}
              onChange={(next) => updateSettings({ referencePriority: next })}
            />
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Shared Project Intelligence</p>
              <p className="text-[11px] text-zinc-400">Allow assistants to view active project context</p>
            </div>
            <MonochromeSwitch
              label="Shared Project Intelligence"
              checked={store.settings.sharedProjectIntelligence ?? true}
              onChange={(next) => updateSettings({ sharedProjectIntelligence: next })}
            />
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Require CEO Approval</p>
              <p className="text-[11px] text-zinc-400">Approve destructive deletes or overwrites</p>
            </div>
            <MonochromeSwitch
              label="Require CEO Approval"
              checked={store.settings.requireApprovalForDestructive ?? true}
              onChange={(next) => updateSettings({ requireApprovalForDestructive: next })}
            />
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Google Search Grounding</p>
              <p className="text-[11px] text-zinc-400">Include live cited web facts when researching</p>
            </div>
            <MonochromeSwitch
              label="Google Search Grounding"
              checked={store.settings.enableSearchGrounding}
              onChange={(next) => updateSettings({ enableSearchGrounding: next })}
            />
          </div>
        </section>

        {/* Tool Execution Permissions */}
        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-4 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-white">AI Tool Permissions</h2>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Control which workspace modules Ryuichi is allowed to execute automatically.
            </p>
          </div>
          <div className="divide-y divide-white/10 border border-white/10 rounded-xl bg-[#050507]">
            {(
              [
                ['script', 'Script Writing & Versioning Tools'],
                ['storyboard', 'Storyboard Scene & Visual Generation'],
                ['thumbnail', 'Thumbnail Lab & Concept Tools'],
                ['reference', 'Reference Library Extraction Tools'],
                ['analytics', 'YouTube Analytics Inspection Tools'],
                ['fileManager', 'Central File Organization & Linking'],
              ] as Array<[keyof AiToolPermissions, string]>
            ).map(([key, label]) => (
              <div key={key} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <span className="text-xs text-zinc-200">{label}</span>
                <MonochromeSwitch
                  label={label}
                  checked={aiToolPermissions[key]}
                  onChange={(next) =>
                    updateSettings({
                      aiToolPermissions: { ...aiToolPermissions, [key]: next },
                    })
                  }
                />
              </div>
            ))}
          </div>
        </section>

        {/* AI Assistants Directory & Independent Conversation Histories */}
        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">AI Ecosystem &amp; Chat Histories</h2>
              <p className="text-[11px] text-zinc-400">
                Active Model: {apiStatus.activeModel}
                {apiStatus.sessionUsage
                  ? ` · ${apiStatus.sessionUsage.requests} calls (${apiStatus.sessionUsage.totalTokens.toLocaleString()} tokens)`
                  : ''}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            {ASSISTANT_PROFILES.map((ai) => {
              const threads = store.conversations.filter(
                (c) => (c.agentRole || 'main') === ai.role
              );
              const msgCount = threads.reduce((acc, c) => acc + c.messages.length, 0);
              return (
                <div
                  key={ai.role}
                  className="border border-white/10 bg-[#050507] rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Bot className="w-4 h-4 text-zinc-300 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white">{ai.name}</p>
                      <p className="text-[11px] text-zinc-400">{ai.subtitle}</p>
                      <p className="text-[10px] font-mono text-zinc-500 mt-0.5">
                        {threads.length} thread{threads.length === 1 ? '' : 's'} · {msgCount} messages
                      </p>
                    </div>
                  </div>
                  {threads.length > 0 && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => threads.forEach((t) => clearConversationMessages(t.id))}
                        className="min-h-[34px] px-2.5 rounded-lg border border-white/15 text-[11px] text-zinc-200 hover:bg-white/10"
                      >
                        Clear Messages
                      </button>
                      {threads.length > 1 && (
                        <button
                          type="button"
                          onClick={() => threads.slice(1).forEach((t) => deleteConversation(t.id))}
                          className="min-h-[34px] px-2.5 rounded-lg border border-red-500/35 text-[11px] text-red-300"
                        >
                          Prune Old
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    );
  }

  // ===========================================================================
  // SUB-VIEW: WORKSPACE SETTINGS
  // ===========================================================================
  if (activeSubView === 'workspace') {
    return (
      <div className="w-full flex-1 flex flex-col space-y-4 pb-6">
        <SubViewHeader title="Workspace Settings" subtitle="Project defaults, saving behavior, and file handling" />

        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl divide-y divide-white/10">
          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Default Project Location</p>
              <p className="text-[11px] text-zinc-400">Initial workspace scope on startup</p>
            </div>
            <select
              aria-label="Workspace Default Project Mode"
              value={defaultProjectMode}
              onChange={(e) =>
                updateSettings({
                  defaultProjectMode: e.target.value as 'auto' | 'specific' | 'none',
                })
              }
              className="min-h-[38px] bg-[#16161B] border border-white/15 rounded-xl px-3 text-xs text-white"
            >
              <option value="auto">Auto (Last Used)</option>
              <option value="specific">Specific Project</option>
              <option value="none">None (Global)</option>
            </select>
          </div>

          {defaultProjectMode === 'specific' && (
            <div className="p-4 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-white">Default Startup Project</p>
                <p className="text-[11px] text-zinc-400">Selected automatically on launch</p>
              </div>
              <select
                aria-label="Specific Default Project"
                value={store.settings.defaultProjectId || ''}
                onChange={(e) => updateSettings({ defaultProjectId: e.target.value })}
                className="min-h-[38px] max-w-[170px] bg-[#16161B] border border-white/15 rounded-xl px-3 text-xs text-white"
              >
                <option value="">Choose Project...</option>
                {store.projects
                  .filter((p) => !p.archivedAt)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
              </select>
            </div>
          )}

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Auto-Save Workspace</p>
              <p className="text-[11px] text-zinc-400">Continuously sync changes to server database</p>
            </div>
            <MonochromeSwitch
              label="Auto-Save Workspace"
              checked={autoSaveEnabled}
              onChange={(next) => updateSettings({ autoSaveEnabled: next })}
            />
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Auto Version History</p>
              <p className="text-[11px] text-zinc-400">Keep script &amp; storyboard revision snapshots</p>
            </div>
            <MonochromeSwitch
              label="Auto Version History"
              checked={store.settings.autoVersionHistory ?? true}
              onChange={(next) => updateSettings({ autoVersionHistory: next })}
            />
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Default File Handling</p>
              <p className="text-[11px] text-zinc-400">Action when uploading to Reference Library</p>
            </div>
            <select
              aria-label="Default File Handling"
              value={store.settings.defaultFileHandling || 'ai_label_and_extract'}
              onChange={(e) =>
                updateSettings({
                  defaultFileHandling: e.target.value as
                    | 'ai_label_and_extract'
                    | 'extract_only'
                    | 'store_only',
                })
              }
              className="min-h-[38px] bg-[#16161B] border border-white/15 rounded-xl px-3 text-xs text-white"
            >
              <option value="ai_label_and_extract">AI Label &amp; Extract</option>
              <option value="extract_only">Extract Text Only</option>
              <option value="store_only">Store File Only</option>
            </select>
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Compact Workspace Density</p>
              <p className="text-[11px] text-zinc-400">Tighter spacing across cards and lists</p>
            </div>
            <MonochromeSwitch
              label="Compact Workspace Density"
              checked={store.settings.compactDensity}
              onChange={(next) => updateSettings({ compactDensity: next })}
            />
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Reduced Motion</p>
              <p className="text-[11px] text-zinc-400">Minimize UI transition animations</p>
            </div>
            <MonochromeSwitch
              label="Reduced Motion"
              checked={store.settings.reducedMotion}
              onChange={(next) => updateSettings({ reducedMotion: next })}
            />
          </div>
        </section>

        <button
          type="button"
          onClick={() => openSubView('storage')}
          className="w-full min-h-[54px] bg-[#0B0B0E] border border-white/15 hover:border-white/30 rounded-2xl px-4 py-3 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 text-left">
            <HardDrive className="w-4 h-4 text-zinc-200 shrink-0" />
            <div>
              <p className="text-xs font-semibold text-white">Storage &amp; Data Management</p>
              <p className="text-[11px] text-zinc-400">
                {storageSummary
                  ? `${formatFileSize(storageSummary.totalUsedBytes)} used · Backups, duplicates & archive`
                  : 'Inspect disk usage, backups, duplicates & archive'}
              </p>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-zinc-400" />
        </button>
      </div>
    );
  }

  // ===========================================================================
  // SUB-VIEW: NOTIFICATIONS
  // ===========================================================================
  if (activeSubView === 'notifications') {
    return (
      <div className="w-full flex-1 flex flex-col space-y-4 pb-6">
        <SubViewHeader
          title="Notifications"
          subtitle={`${unreadNotifCount} unread studio alerts`}
        />

        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl divide-y divide-white/10">
          {(
            [
              ['completedTasks', 'Completed Tasks', 'Notify when uploads or background AI tasks succeed'],
              ['failedTasks', 'Failed Tasks', 'Notify immediately when an upload or AI call fails'],
              ['pendingApprovals', 'CEO Approval Requests', 'Notify when an assistant awaits your decision'],
              ['aiActivity', 'AI Assistant Activity', 'Notify on multi-agent orchestration progress'],
              ['fileUploads', 'Reference Uploads & Ingestion', 'Notify when files or URLs finish indexing'],
              ['systemAlerts', 'System & Connection Alerts', 'Notify on status updates or configuration changes'],
            ] as Array<[keyof NotificationPreferences, string, string]>
          ).map(([key, title, desc]) => (
            <div key={key} className="p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white">{title}</p>
                <p className="text-[11px] text-zinc-400">{desc}</p>
              </div>
              <MonochromeSwitch
                label={title}
                checked={notifPrefs[key]}
                onChange={(next) =>
                  updateSettings({
                    notificationPrefs: { ...notifPrefs, [key]: next },
                  })
                }
              />
            </div>
          ))}
        </section>

        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">Recent Alerts ({store.notifications.length})</h2>
            {unreadNotifCount > 0 && (
              <button
                type="button"
                onClick={markAllNotificationsRead}
                className="text-xs text-white underline"
              >
                Mark All Read
              </button>
            )}
          </div>
          {store.notifications.length === 0 ? (
            <p className="text-xs text-zinc-400">No studio notifications yet.</p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {store.notifications.slice(0, 15).map((n) => (
                <div
                  key={n.id}
                  className="border border-white/10 bg-[#050507] rounded-xl p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-white truncate">{n.title}</p>
                    <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                      {formatShortDate(n.createdAt)}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400">{n.detail}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  // ===========================================================================
  // SUB-VIEW: PRIVACY & SECURITY + AUDIT LOG VIEWER
  // ===========================================================================
  if (activeSubView === 'privacy') {
    const logs = (store.auditLogs || []).slice(0, 25);
    return (
      <div className="w-full flex-1 flex flex-col space-y-4 pb-6">
        <SubViewHeader
          title="Privacy & Security"
          subtitle="Data permissions, grounding controls, and AI activity audit trail"
        />

        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl divide-y divide-white/10">
          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Allow External Web Grounding</p>
              <p className="text-[11px] text-zinc-400">Permit Google Search retrieval during AI queries</p>
            </div>
            <MonochromeSwitch
              label="Allow External Web Grounding"
              checked={privacyPrefs.allowWebGrounding}
              onChange={(next) =>
                updateSettings({
                  privacyPrefs: { ...privacyPrefs, allowWebGrounding: next },
                })
              }
            />
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Cross-Assistant Reference Sharing</p>
              <p className="text-[11px] text-zinc-400">Let all specialist AIs read enabled references</p>
            </div>
            <MonochromeSwitch
              label="Cross-Assistant Reference Sharing"
              checked={privacyPrefs.allowReferenceSharingAcrossAssistants}
              onChange={(next) =>
                updateSettings({
                  privacyPrefs: { ...privacyPrefs, allowReferenceSharingAcrossAssistants: next },
                })
              }
            />
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Workspace Audit Logging</p>
              <p className="text-[11px] text-zinc-400">Record tool executions &amp; CEO approvals locally</p>
            </div>
            <MonochromeSwitch
              label="Workspace Audit Logging"
              checked={privacyPrefs.auditLoggingEnabled}
              onChange={(next) =>
                updateSettings({
                  privacyPrefs: { ...privacyPrefs, auditLoggingEnabled: next },
                })
              }
            />
          </div>
        </section>

        <button
          type="button"
          onClick={() => openSubView('storage')}
          className="w-full min-h-[50px] bg-[#0B0B0E] border border-white/15 hover:border-white/30 rounded-2xl px-4 py-3 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 text-left">
            <Database className="w-4 h-4 text-zinc-200 shrink-0" />
            <div>
              <p className="text-xs font-semibold text-white">Open Storage, Backups &amp; Trash</p>
              <p className="text-[11px] text-zinc-400">Export data, restore archived assets, or purge permanently</p>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-zinc-400" />
        </button>

        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-semibold text-white">Audit Log ({logs.length})</h2>
          {logs.length === 0 ? (
            <p className="text-xs text-zinc-400">No audit entries recorded yet.</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {logs.map((log) => (
                <div
                  key={log.id}
                  className="border border-white/10 bg-[#050507] rounded-xl p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-zinc-400">
                    <span className="uppercase">{log.actorAi} · {log.action}</span>
                    <span>{formatShortDate(log.timestamp)}</span>
                  </div>
                  <p className="text-xs text-zinc-200">{log.summary}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  // ===========================================================================
  // SUB-VIEW: STORAGE & DATA MANAGEMENT
  // ===========================================================================
  if (activeSubView === 'storage') {
    const budget = storageSummary?.workspaceBudgetBytes || 10 * 1024 * 1024 * 1024;
    const used = storageSummary?.totalUsedBytes || 0;
    const pct = Math.min(100, Math.max(used > 0 ? 1 : 0, Math.round((used / budget) * 100)));

    return (
      <div className="w-full flex-1 flex flex-col space-y-4 pb-6">
        <SubViewHeader
          title="Storage & Data Management"
          subtitle="Real disk footprint, duplicates, backups, and archived assets"
        />

        {noticeMessage && (
          <div className="px-3.5 py-2.5 rounded-xl border border-white/25 bg-[#131318] text-xs text-white">
            {noticeMessage}
          </div>
        )}

        {/* Usage Summary Card */}
        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-white">Studio Storage Footprint</p>
              <p className="text-[11px] text-zinc-400 mt-0.5 tabular-nums">
                {formatFileSize(used)} used of 10 GB studio budget
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadStorage()}
              disabled={storageLoading}
              className="min-h-[36px] px-3 rounded-xl border border-white/15 text-xs text-white hover:bg-white/10 inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${storageLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
            <div className="h-full bg-white rounded-full transition-all" style={{ width: `${pct}%` }} />
          </div>

          {storageSummary && (
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <div className="border border-white/10 bg-[#050507] rounded-xl p-3">
                <p className="text-[11px] text-zinc-400">Uploaded References</p>
                <p className="text-sm font-semibold text-white mt-0.5 tabular-nums">
                  {formatFileSize(storageSummary.uploadedBytes)}
                </p>
                <p className="text-[10px] font-mono text-zinc-500">
                  {storageSummary.uploadedFileCount} files
                </p>
              </div>
              <div className="border border-white/10 bg-[#050507] rounded-xl p-3">
                <p className="text-[11px] text-zinc-400">AI Generated Media</p>
                <p className="text-sm font-semibold text-white mt-0.5 tabular-nums">
                  {formatFileSize(storageSummary.generatedBytes)}
                </p>
                <p className="text-[10px] font-mono text-zinc-500">
                  {storageSummary.generatedFileCount} frames
                </p>
              </div>
              <div className="border border-white/10 bg-[#050507] rounded-xl p-3">
                <p className="text-[11px] text-zinc-400">Workspace Database</p>
                <p className="text-sm font-semibold text-white mt-0.5 tabular-nums">
                  {formatFileSize(storageSummary.databaseBytes)}
                </p>
              </div>
              <div className="border border-white/10 bg-[#050507] rounded-xl p-3">
                <p className="text-[11px] text-zinc-400">Host Disk Free</p>
                <p className="text-sm font-semibold text-white mt-0.5 tabular-nums">
                  {storageSummary.diskAvailableBytes !== null
                    ? `${(storageSummary.diskAvailableBytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
                    : 'Unavailable'}
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Per-Project Breakdown */}
        {storageSummary && storageSummary.projectBreakdown.length > 0 && (
          <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-4 space-y-2.5">
            <h2 className="text-sm font-semibold text-white">Storage by Project</h2>
            <div className="space-y-2">
              {storageSummary.projectBreakdown.map((proj) => (
                <div
                  key={proj.projectId}
                  className="border border-white/10 bg-[#050507] rounded-xl px-3 py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-white truncate">{proj.projectTitle}</p>
                    <p className="text-[10px] font-mono text-zinc-400">
                      {proj.assetCount} asset{proj.assetCount === 1 ? '' : 's'}
                    </p>
                  </div>
                  <span className="text-xs font-mono text-zinc-200 tabular-nums shrink-0">
                    {formatFileSize(proj.bytes)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Duplicate File Inspector */}
        {storageSummary && storageSummary.duplicateGroups.length > 0 && (
          <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-4 space-y-2.5">
            <h2 className="text-sm font-semibold text-white">
              Duplicate Files Detected ({storageSummary.duplicateGroups.length})
            </h2>
            <div className="space-y-2">
              {storageSummary.duplicateGroups.map((grp) => (
                <div
                  key={grp.sha256}
                  className="border border-white/10 bg-[#050507] rounded-xl p-3 space-y-2"
                >
                  <p className="text-[11px] font-mono text-zinc-400">
                    {grp.items.length} copies · {formatFileSize(grp.fileSize)} each
                  </p>
                  {grp.items.map((item, idx) => (
                    <div key={item.id} className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-white truncate">
                        {idx === 0 ? 'Primary: ' : 'Copy: '}
                        {item.title}
                      </span>
                      {idx > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            updateReference(item.id, { archivedAt: new Date().toISOString() });
                            void loadStorage();
                          }}
                          className="px-2.5 py-1 rounded-lg border border-white/15 text-[11px] text-zinc-200 hover:bg-white/10 shrink-0"
                        >
                          Archive Copy
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Archived Items Trash */}
        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-semibold text-white">Archived Trash</h2>
          {archivedReferences.length +
            archivedProjects.length +
            archivedScripts.length +
            archivedThumbnails.length +
            archivedNotes.length ===
          0 ? (
            <p className="text-xs text-zinc-400">No archived items waiting for cleanup.</p>
          ) : (
            <div className="space-y-2">
              {(
                [
                  ...archivedReferences.map((r) => ({ entityType: 'reference' as const, id: r.id, title: r.title })),
                  ...archivedProjects.map((p) => ({ entityType: 'project' as const, id: p.id, title: p.title })),
                  ...archivedScripts.map((s) => ({ entityType: 'script' as const, id: s.id, title: s.title })),
                  ...archivedThumbnails.map((t) => ({ entityType: 'thumbnail' as const, id: t.id, title: t.title })),
                  ...archivedNotes.map((n) => ({ entityType: 'note' as const, id: n.id, title: n.title })),
                ]
              ).map((entry) => (
                <div
                  key={`${entry.entityType}_${entry.id}`}
                  className="border border-white/10 bg-[#050507] rounded-xl px-3 py-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-white truncate">{entry.title}</p>
                    <p className="text-[10px] font-mono text-zinc-500 uppercase">{entry.entityType}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void restoreArchivedAsset(entry.entityType, entry.id).then(loadStorage)}
                      className="min-h-[34px] px-2.5 rounded-lg border border-white/15 text-[11px] text-white hover:bg-white/10 inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPermDeleteTarget(entry)}
                      className="min-h-[34px] px-2.5 rounded-lg border border-red-500/40 text-[11px] text-red-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* JSON Backups & Separated Workspace Reset */}
        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-semibold text-white">Backups &amp; Workspace Data</h2>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={exportBackup}
              className="min-h-[42px] px-4 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 inline-flex items-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>Export JSON Backup</span>
            </button>

            <label className="min-h-[42px] px-4 rounded-xl border border-white/15 text-xs font-medium text-white hover:bg-white/10 cursor-pointer inline-flex items-center gap-2">
              <Upload className="w-4 h-4" />
              <span>Import JSON Backup</span>
              <input type="file" accept=".json,application/json" onChange={handleImportFile} className="hidden" />
            </label>

            <button
              type="button"
              onClick={() => setResetWorkspaceConfirmOpen(true)}
              className="min-h-[42px] px-4 rounded-xl border border-red-500/40 text-xs font-medium text-red-300 hover:bg-red-950/30 inline-flex items-center gap-2"
            >
              <Archive className="w-4 h-4" />
              <span>Reset Entire Workspace</span>
            </button>
          </div>
        </section>

        <ConfirmDialog
          open={Boolean(permDeleteTarget)}
          title="Delete Permanently"
          message={`Permanently delete "${permDeleteTarget?.title}"? Any unique uploaded file attached only to this item will be deleted from disk.`}
          confirmLabel="Delete Forever"
          destructive
          onConfirm={() => {
            if (permDeleteTarget) {
              void permanentlyDeleteArchivedItem(permDeleteTarget.entityType, permDeleteTarget.id).then(
                () => void loadStorage()
              );
            }
          }}
          onCancel={() => setPermDeleteTarget(null)}
        />

        <ConfirmDialog
          open={resetWorkspaceConfirmOpen}
          title="Reset Entire Workspace"
          message="This clears all projects, references, scripts, storyboards, thumbnails, and notes back to the starter template. Export a JSON backup first if you need your work."
          confirmLabel="Reset Entire Workspace"
          destructive
          onConfirm={resetWorkspace}
          onCancel={() => setResetWorkspaceConfirmOpen(false)}
        />
      </div>
    );
  }

  // ===========================================================================
  // SUB-VIEW: CONNECTED ACCOUNTS (YouTube OAuth + Gemini APIs)
  // ===========================================================================
  if (activeSubView === 'connections') {
    const connections = [
      {
        name: 'Gemini AI Ecosystem',
        connected: apiStatus.geminiConfigured,
        detail: apiStatus.geminiConfigured
          ? `Active server model: ${apiStatus.activeModel} (key secured on server).`
          : 'GEMINI_API_KEY not detected in server environment.',
      },
      {
        name: 'YouTube Data API v3',
        connected: apiStatus.youtubeDataApiConfigured,
        detail: apiStatus.youtubeDataApiConfigured
          ? 'Connected on server for channel stats, video feeds, and URL metadata lookup.'
          : 'Configure YOUTUBE_API_KEY in server secrets for public stats.',
      },
      {
        name: 'YouTube Analytics OAuth 2.0',
        connected: apiStatus.youtubeAnalyticsOAuthReady,
        detail: apiStatus.youtubeAnalyticsOAuthReady
          ? `Persistent OAuth connected${
              apiStatus.youtubeChannelTitle ? ` (${apiStatus.youtubeChannelTitle})` : ''
            }.`
          : apiStatus.youtubeOAuthConfigured
          ? 'OAuth credentials ready. Sign in below to link your YouTube channel.'
          : 'Configure Google OAuth Client ID and Secret on server.',
      },
      {
        name: 'Editor President AI (president_api_key)',
        connected: Boolean(apiStatus.editorPresident?.ready),
        detail:
          apiStatus.editorPresident?.statusMessage ||
          'Configure "president_api_key" in server secrets for Editor President AI.',
      },
    ];

    return (
      <div className="w-full flex-1 flex flex-col space-y-4 pb-6">
        <SubViewHeader
          title="Connected Accounts & APIs"
          subtitle="Server-verified integrations — secrets never leave the backend"
        />

        {oauthError && (
          <div className="px-3.5 py-2.5 rounded-xl border border-red-500/40 bg-red-950/30 text-xs text-red-200">
            {oauthError}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {apiStatus.youtubeSessionAuthenticated || apiStatus.youtubeAnalyticsOAuthReady ? (
            <>
              <button
                type="button"
                onClick={switchYouTubeOAuthAccount}
                disabled={oauthConnecting}
                className="min-h-[42px] px-4 rounded-xl bg-white text-black text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{oauthConnecting ? 'Connecting...' : 'Switch Account'}</span>
              </button>
              <button
                type="button"
                onClick={disconnectYouTubeOAuth}
                className="min-h-[42px] px-4 rounded-xl border border-white/20 text-xs text-white inline-flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out OAuth</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={connectYouTubeOAuth}
              disabled={oauthConnecting}
              className="min-h-[42px] px-4 rounded-xl bg-white text-black text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>{oauthConnecting ? 'Connecting...' : 'Connect Google OAuth'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={refreshApiStatus}
            className="min-h-[42px] px-3.5 rounded-xl border border-white/15 text-xs text-white inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Check Status</span>
          </button>

          <a
            href={APP_WEB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[42px] px-3.5 rounded-xl border border-white/15 text-xs text-zinc-200 inline-flex items-center gap-1.5"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Open Web</span>
          </a>
        </div>

        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl divide-y divide-white/10">
          {connections.map((conn) => (
            <div key={conn.name} className="p-4 flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <p className="text-xs font-semibold text-white">{conn.name}</p>
                <p className="text-[11px] text-zinc-400 leading-relaxed">{conn.detail}</p>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-medium shrink-0">
                {conn.connected ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    <span className="text-emerald-300">Connected</span>
                  </>
                ) : (
                  <>
                    <XCircle className="w-4 h-4 text-zinc-500" />
                    <span className="text-zinc-400">Offline</span>
                  </>
                )}
              </div>
            </div>
          ))}
        </section>

        {apiStatus.geminiRoles && (
          <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-4 space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Active Gemini Roles
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(
                [
                  ['Main Assistant', apiStatus.geminiRoles.assistant],
                  ['Analysis Agent', apiStatus.geminiRoles.analysis],
                  ['Creative Agent', apiStatus.geminiRoles.creative],
                  ['Image Model', apiStatus.geminiRoles.image],
                  ['Interactive AI', apiStatus.geminiRoles.interactive],
                ] as const
              ).map(([label, role]) => (
                <div key={label} className="border border-white/10 bg-[#050507] rounded-xl p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-white">{label}</span>
                    <span className={`text-[10px] font-mono ${role.configured ? 'text-emerald-300' : 'text-zinc-500'}`}>
                      {role.configured ? 'Ready' : 'Missing'}
                    </span>
                  </div>
                  <p className="text-[11px] font-mono text-zinc-400 mt-1 truncate">{role.model}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {apiStatus.youtubeRedirectUri && (
          <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-white">Authorized OAuth Redirect URI</p>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(apiStatus.youtubeRedirectUri || '');
                    setCopiedRedirectUri(true);
                    window.setTimeout(() => setCopiedRedirectUri(false), 2000);
                  } catch {
                    // ignore clipboard failure
                  }
                }}
                className="px-2.5 py-1 rounded-lg border border-white/15 text-[11px] text-white inline-flex items-center gap-1"
              >
                {copiedRedirectUri ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copiedRedirectUri ? 'Copied' : 'Copy URI'}</span>
              </button>
            </div>
            <p className="text-[11px] font-mono text-zinc-300 break-all">{apiStatus.youtubeRedirectUri}</p>
          </section>
        )}
      </div>
    );
  }

  // ===========================================================================
  // SUB-VIEW: ABOUT / TERMS / PRIVACY POLICY
  // ===========================================================================
  return (
    <div className="w-full flex-1 flex flex-col space-y-4 pb-6">
      <SubViewHeader
        title={
          activeSubView === 'terms'
            ? 'Terms of Service'
            : activeSubView === 'privacy_policy'
            ? 'Privacy Policy'
            : 'About CuriousPsychTy AI Corp.'
        }
        subtitle={`Version v${apiStatus.appVersion || '1.0.0'}`}
      />

      <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-5 space-y-3 text-xs text-zinc-300 leading-relaxed">
        {activeSubView === 'terms' ? (
          <>
            <h2 className="text-sm font-semibold text-white">Workspace Governance &amp; Usage</h2>
            <p>
              CuriousPsychTy AI Corp. operates as a single-owner creative workspace. The human Creator retains CEO decision authority over all destructive file operations, workspace exports, project publishing actions, and external API authorizations.
            </p>
            <p>
              Uploaded media, reference links, scripts, storyboards, and generated thumbnail imagery belong exclusively to your local studio store and disk storage.
            </p>
          </>
        ) : activeSubView === 'privacy_policy' ? (
          <>
            <h2 className="text-sm font-semibold text-white">Data Handling &amp; Security</h2>
            <p>
              All workspace databases, uploaded reference binaries, extracted text indexes, and generated imagery remain stored in your dedicated server workspace folder.
            </p>
            <p>
              API keys and OAuth tokens are held strictly server-side and never transmitted to browser scripts. You may toggle External Web Grounding, Cross-Assistant Reference Sharing, and Audit Logging anytime inside Privacy &amp; Security.
            </p>
          </>
        ) : (
          <>
            <h2 className="text-sm font-semibold text-white">CuriousPsychTy AI Corp. — Personal AI Studio</h2>
            <p>
              Version v{apiStatus.appVersion || '1.0.0'} · Unified AI ecosystem powered by one central project store, shared Reference Library, Ryuichi central AI assistant, and five specialized studio assistants (Script, Storyboard, Thumbnail, Reference, and YouTube Analytics).
            </p>
            <p className="text-zinc-400">
              Tagline: {store.settings.tagline} · Philosophy: {store.settings.quote}
            </p>
          </>
        )}
      </section>
    </div>
  );
};
