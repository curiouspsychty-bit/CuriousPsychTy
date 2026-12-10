import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app: FirebaseApp = initializeApp(firebaseConfig);

// CRITICAL: Always bind the provisioned named Firestore database ID from firebase-applet-config.json.
// Auto-detect long polling prevents 10s WebChannel streaming timeouts behind proxies, mobile networks, and iframes.
function createResilientFirestore(): Firestore {
  const databaseId = firebaseConfig.firestoreDatabaseId || undefined;
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
      },
      databaseId
    );
  } catch {
    return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
  }
}

export const db: Firestore = createResilientFirestore();
export const auth: Auth = getAuth(app);

// Spark-plan mode: Firebase Storage is disabled; binary files stay in local per-user IndexedDB.
export const FIREBASE_STORAGE_ENABLED = false;

export const firebaseProjectInfo = {
  projectId: firebaseConfig.projectId,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
  authDomain: firebaseConfig.authDomain,
  firebaseStorageEnabled: FIREBASE_STORAGE_ENABLED,
};

export const googleProvider = new GoogleAuthProvider();
googleProvider.addScope('https://www.googleapis.com/auth/youtube.readonly');
googleProvider.addScope('https://www.googleapis.com/auth/yt-analytics.readonly');
// Always show Google account picker so users can choose their CuriousPsychty account
googleProvider.setCustomParameters({
  prompt: 'select_account',
  include_granted_scopes: 'true',
});

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isFirestoreQuotaError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  return /quota exceeded|resource-exhausted|resource_exhausted/i.test(msg);
}

export function isFirestorePermissionError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  return /permission[-_\s]?denied|missing or insufficient permissions/i.test(msg);
}

export const YOUTUBE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
] as const;

let cachedYouTubeAccessToken: string | null = null;

export function getCachedYouTubeAccessToken(): string | null {
  return cachedYouTubeAccessToken;
}

export function clearCachedYouTubeAccessToken(): void {
  cachedYouTubeAccessToken = null;
}

export async function signInFirebaseWithGoogleAndYouTube(): Promise<{
  user: User;
  accessToken: string | null;
}> {
  const result = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken?.trim() || null;
  if (accessToken) {
    cachedYouTubeAccessToken = accessToken;
  }
  return { user: result.user, accessToken };
}

export async function signInFirebaseWithGooglePopup(): Promise<User> {
  const { user } = await signInFirebaseWithGoogleAndYouTube();
  return user;
}

/**
 * Authorizes YouTube Data API v3 + YouTube Analytics API v2 via Firebase Auth Google popup.
 * Keeps the OAuth access token in memory only (never stored in localStorage/sessionStorage).
 */
export async function signInFirebaseYouTubeOAuth(options?: {
  forceAccountSelect?: boolean;
}): Promise<{ user: User; accessToken: string }> {
  const ytProvider = new GoogleAuthProvider();
  for (const scope of YOUTUBE_OAUTH_SCOPES) {
    ytProvider.addScope(scope);
  }
  ytProvider.setCustomParameters({
    prompt: options?.forceAccountSelect ? 'select_account consent' : 'select_account',
    include_granted_scopes: 'true',
  });

  const result = await signInWithPopup(auth, ytProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken?.trim() || '';
  if (!accessToken) {
    throw new Error('Google sign-in succeeded, but no YouTube access token was returned. Please grant YouTube permission and try again.');
  }
  cachedYouTubeAccessToken = accessToken;
  return { user: result.user, accessToken };
}

export async function signOutFirebase(): Promise<void> {
  cachedYouTubeAccessToken = null;
  await signOut(auth);
}

let connectionTested = false;

/**
 * Startup connectivity check against Firestore to detect misconfiguration early.
 * Runs once per browser session without polling.
 */
export async function testFirestoreConnection(): Promise<boolean> {
  if (connectionTested) return true;
  connectionTested = true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Permission denied on /test/connection is expected under default-deny rules and confirms reachable Firestore
    return true;
  }
}

if (typeof window !== 'undefined') {
  void testFirestoreConnection();
}
