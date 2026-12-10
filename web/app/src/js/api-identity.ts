import type { Auth, User } from 'firebase/auth';
import type { AppCheck } from 'firebase/app-check';
import { getApiConfiguration } from './api-config';

type Identity = {
  auth: Auth;
  signIn: () => Promise<User>;
  appCheckToken: (forceRefresh: boolean) => Promise<string>;
};
type Credentials = { identityToken: string; appCheckToken: string };
/** Grace window before resetting an unsettled credential/init promise that never settled. */
export const CREDENTIAL_HANG_RESET_MS = 45_000;
let initialization: Promise<Identity> | undefined;
let initializationStartedAt = 0;
let initializationResolved = false;
let acquisition: Promise<Credentials> | undefined;
let acquisitionStartedAt = 0;
let refreshNext = false;
let appCheckInstance: AppCheck | undefined;
async function initializeIdentity(): Promise<Identity> {
  const { identity } = getApiConfiguration(import.meta.env, import.meta.env.PROD);
  if (!identity) throw new Error('This configuration sends no credentials.');
  const runtime: object = globalThis;
  if (import.meta.env.PROD && 'FIREBASE_APPCHECK_DEBUG_TOKEN' in runtime && runtime.FIREBASE_APPCHECK_DEBUG_TOKEN) {
    throw new Error('Debug app verification is disabled in production. Saved content is still available.');
  }
  // The SDK and the reCAPTCHA loader stay out of the entry bundle: reading the library needs neither.
  const [{ getApps, initializeApp }, { getAuth, signInAnonymously }, { getToken, initializeAppCheck, ReCaptchaEnterpriseProvider }] =
    await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/app-check')]);
  const app = getApps().find(candidate => candidate.name === 'protected-api') ??
    initializeApp(identity.firebase, 'protected-api');
  // Retry auth initialization without creating a second App Check instance.
  const appCheck = appCheckInstance ??= initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(identity.siteKey),
    isTokenAutoRefreshEnabled: true,
  });
  const auth = getAuth(app);
  // Startup restores the persisted user and drops it when Firebase no longer has it.
  await auth.authStateReady();
  const signIn = async () => (await signInAnonymously(auth)).user;
  if (!auth.currentUser) await signIn();
  return { auth, signIn, appCheckToken: async forceRefresh => (await getToken(appCheck, forceRefresh)).token };
}

/** Firebase's code for a user it no longer has: deleted, for example after 30 days unused. */
function isRemovedUser(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'auth/user-token-expired';
}

/**
 * The current anonymous user's ID token. The SDK signs out a user that Firebase
 * removed while this page was open; only then is a new anonymous user created.
 * API rejections and quotas never replace the identity.
 */
async function identityToken({ auth, signIn }: Identity, forceRefresh: boolean): Promise<string> {
  const user = auth.currentUser ?? await signIn();
  try {
    return await user.getIdToken(forceRefresh);
  } catch (error) {
    if (!isRemovedUser(error)) throw error;
    return (await signIn()).getIdToken();
  }
}

function credentials(): Promise<Credentials> {
  const now = Date.now();
  if (acquisition && now - acquisitionStartedAt >= CREDENTIAL_HANG_RESET_MS) {
    acquisition = undefined;
    if (initialization && !initializationResolved && now - initializationStartedAt >= CREDENTIAL_HANG_RESET_MS) {
      initialization = undefined;
    }
  }
  if (acquisition) return acquisition;
  if (!initialization) {
    initializationStartedAt = now;
    initializationResolved = false;
    const init = initializeIdentity().then(identity => {
      if (initialization === init) initializationResolved = true;
      return identity;
    }, error => {
      if (initialization === init) initialization = undefined;
      throw error;
    });
    initialization = init;
  }
  const forceRefresh = refreshNext;
  refreshNext = false;
  const pending = initialization.then(async identity => {
    const [token, appCheck] = await Promise.all([
      identityToken(identity, forceRefresh), identity.appCheckToken(forceRefresh),
    ]);
    return { identityToken: token, appCheckToken: appCheck };
  });
  acquisition = pending;
  acquisitionStartedAt = now;
  // Clearing only our own promise prevents late completion from overwriting newer state.
  void pending.then(() => {
    if (acquisition === pending) acquisition = undefined;
  }, () => {
    if (acquisition === pending) acquisition = undefined;
  });
  return pending;
}
export function invalidateApiCredentials(): void {
  // SDK-persisted anonymous identity is never replaced to evade a quota or rejection;
  // only Firebase removing the user leads to a new one (identityToken).
  acquisition = undefined;
  refreshNext = true;
}

export function getApiCredentials(signal?: AbortSignal): Promise<Credentials> {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  // Validate before starting SDK work so missing config has actionable, controlled guidance.
  try { getApiConfiguration(import.meta.env, import.meta.env.PROD); }
  catch (error) { return Promise.reject(error); }
  // Keep the ES2022/Safari baseline: Promise.withResolvers requires newer browsers.
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    };
    const abort = () => { cleanup(); reject(new DOMException('Aborted', 'AbortError')); };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Verification timed out. Check your connection and verification-script settings, then try again. Saved content is still available.'));
    }, 15_000);
    signal?.addEventListener('abort', abort, { once: true });
    // Cancellation/timeouts stop only this caller's wait, not another caller's sign-in.
    credentials().then(result => {
      cleanup();
      resolve(result);
    }, () => {
      cleanup();
      reject(new Error('Could not verify this browser or session. Check your connection and allow verification scripts, then try again. Saved content is still available.'));
    });
  });
}
