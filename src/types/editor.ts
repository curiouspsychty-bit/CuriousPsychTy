export type EditorTabId = 'chat' | 'files' | 'preview' | 'feedback' | 'console';

export type EditorLeftSubTab = 'chat' | 'tasks' | 'changes';

export type EditorAgentMode = 'advisor' | 'execution';

export type EditorFileChangeStatus = 'added' | 'modified' | 'deleted';

export interface EditorTreeNode {
  name: string;
  path: string;
  type: 'directory' | 'file';
  size?: number;
  changeStatus?: EditorFileChangeStatus;
  children?: EditorTreeNode[];
}

export interface EditorFileContentResponse {
  path: string;
  name: string;
  language: string;
  content: string;
  size: number;
  updatedAt: string;
  changeStatus?: EditorFileChangeStatus;
  previousContent?: string;
}

export interface EditorTrackedChange {
  id: string;
  path: string;
  status: EditorFileChangeStatus;
  actor: 'ryuichi' | 'user';
  summary: string;
  timestamp: string;
  previousContent?: string;
  newContent?: string;
  rolledBack?: boolean;
}

export interface EditorConsoleEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'success' | 'warn' | 'error';
  source: 'build' | 'typecheck' | 'ai' | 'editor' | 'server';
  message: string;
}

export interface EditorFeedbackStep {
  id: string;
  label: string;
  detail?: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  filePath?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface EditorWorkingState {
  active: boolean;
  taskTitle: string;
  currentOperation: string;
  status: 'idle' | 'running' | 'success' | 'failed';
  progress: number;
  inspectedFiles: string[];
  modifiedFiles: string[];
  steps: EditorFeedbackStep[];
  resultSummary?: string;
  error?: string;
  startedAt?: string;
  completedAt?: string;
  lastBuildStatus: 'idle' | 'running' | 'success' | 'failed';
  lastBuildDurationMs?: number;
  lastBuildAt?: string;
  lastBuildSummary?: string;
  previewReady: boolean;
  previewNonce: number;
  streamingReply?: string;
  streamingMode?: EditorAgentMode;
}

export interface EditorChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  isError?: boolean;
  steps?: EditorFeedbackStep[];
  progress?: number;
  modifiedFiles?: string[];
  inspectedFiles?: string[];
  referenceTitles?: string[];
  attachmentNames?: string[];
  buildPassed?: boolean;
  mode?: EditorAgentMode;
}

export interface EditorCredentialStatus {
  presidentKeyConfigured: boolean;
  providerConfigured: boolean;
  providerName: string | null;
  endpointConfigured: boolean;
  modelName: string | null;
  ready: boolean;
  statusMessage: string;
}

export interface EditorSessionSnapshot {
  credentialStatus: EditorCredentialStatus;
  workingState: EditorWorkingState;
  changes: EditorTrackedChange[];
  consoleLogs: EditorConsoleEntry[];
  messages: EditorChatMessage[];
  lastSavedAt?: string;
}
