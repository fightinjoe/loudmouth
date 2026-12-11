import { SCHEMA_VERSION, validatePhrasebookResponse, validateBreakdownRequest, validateBreakdownResponse, validateContextResult, validateTopicsRequest, validateTopicsResponse, validatePhrasebookImageRequest, validatePhrasebookImageResponse } from '@catchphrase/card-schema';
import type { Lang, BreakdownRequest, BreakdownGenerationContext, BreakdownResponse, PhrasebookResponse, ContextResponse, TopicsRequest, TopicsResponse, PhrasebookImageRequest, PhrasebookImageResponse } from '@catchphrase/card-schema';

import { getApiConfiguration } from './api-config';
import { getApiCredentials, invalidateApiCredentials } from './api-identity';
export type Ability = BreakdownGenerationContext['ability'];
export interface GenerationRequest {
  seed: string; language: Lang; ability: Ability; answers: Record<string,string>; checklist: string[];
}
export class ApiError extends Error {
  constructor(message: string, public readonly status: number,
    public readonly code?: string, public readonly retryAfterSeconds?: number,
    /** The API's `X-Request-Id`, which names the request in its logs. */
    public readonly requestId?: string) { super(message); }
}
function record(value: unknown): value is Record<string,unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
async function post(path: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
  const { apiUrl, identity } = getApiConfiguration(import.meta.env, import.meta.env.PROD);
  const credentials = identity ? await getApiCredentials(signal) : null;
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  let res: Response;
  try {
    res = await fetch(`${apiUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(credentials && {
          Authorization: `Bearer ${credentials.identityToken}`,
          'X-Firebase-AppCheck': credentials.appCheckToken,
        }),
      },
      body: JSON.stringify(body), signal,
      // A followed 307 or 308 would re-send the POST and its tokens to another URL.
      redirect: 'manual',
    });
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
    // Responses the gateway generates itself, such as a JWT 401, carry no CORS headers, so the
    // browser reports them as network errors. Refresh tokens on the next attempt in case of that.
    if (credentials) invalidateApiCredentials();
    throw new ApiError('The connection was lost. Generation may already have consumed your allowance. Check your library before choosing to try again.', 0, 'NETWORK_UNCERTAIN');
  }
  if (res.type === 'opaqueredirect') {
    throw new ApiError('Online generation was redirected to another address, so the request was stopped. Saved content is still available.', 0, 'REDIRECT_REFUSED');
  }
  if (!res.ok) {
    let message = `${path} failed (${res.status})`;
    let code: string | undefined;
    let retryAfterSeconds: number | undefined;
    const retry = res.headers?.get('Retry-After');
    if (retry && /^\d+$/.test(retry) && Number.isSafeInteger(Number(retry))) retryAfterSeconds = Number(retry);
    try {
      const value: unknown = await res.json();
      if (record(value)) {
        if (typeof value.error === 'string' && value.error) message = value.error;
        if (typeof value.code === 'string') code = value.code;
        if (typeof value.retryAfterSeconds === 'number' && Number.isSafeInteger(value.retryAfterSeconds) && value.retryAfterSeconds >= 0) {
          retryAfterSeconds = value.retryAfterSeconds;
        }
      }
    } catch { /* Gateways can reject with a non-JSON response. */ }
    const retryGuidance = retryAfterSeconds === undefined
      ? 'Please try again later.'
      : `Please wait ${retryAfterSeconds} seconds before trying again.`;
    if (res.status === 401 || res.status === 403) invalidateApiCredentials();
    if (res.status === 401) message = 'Your session could not be verified. Check your connection, then try again. Saved content is still available.';
    if (res.status === 403) message = 'This browser could not be verified or is not supported. Allow verification scripts, then try again. Saved content is still available.';
    if (res.status === 429) message = `Your generation allowance or active-request limit has been reached. ${retryGuidance}`;
    if (res.status === 503) message = `${code === 'GENERATION_PAUSED' ? 'Online generation is paused.' : 'Online generation is temporarily unavailable.'} ${retryGuidance} Saved content is still available.`;
    else if (res.status >= 500) message = `${/[.!?]$/.test(message) ? message : `${message}.`} Generation may already have consumed your allowance. Check your library before choosing to try again.`;
    // The short reference lets a reported failure be found in the API logs and the local request view.
    const requestId = res.headers?.get('X-Request-Id') || undefined;
    if (requestId) message = `${message} Reference: ${requestId.slice(0, 8)}.`;
    throw new ApiError(message, res.status, code, retryAfterSeconds, requestId);
  }
  try {
    return await res.json();
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
    throw new ApiError('The generation response could not be received. Generation may already have consumed your allowance. Check your library before choosing to try again.', res.status, 'RESPONSE_UNCERTAIN');
  }
}
export async function getContext({seed,language,ability,signal}: {
  seed:string; language:Lang; ability?:Ability; signal?:AbortSignal;
}): Promise<ContextResponse> {
  return validateContextResult(await post('/context', {seed,language,ability}, signal));
}
export async function getTopics({seed,language,ability,answers,draftTopics,signal}: TopicsRequest & {
  signal?:AbortSignal;
}): Promise<TopicsResponse> {
  const request = validateTopicsRequest({seed,language,ability,answers,draftTopics});
  return validateTopicsResponse(await post('/topics', request, signal));
}
export async function generatePhrasebook({seed,language,ability,answers,checklist,signal}: GenerationRequest & {
  signal?:AbortSignal;
}): Promise<PhrasebookResponse> {
  const submittedChecklist = checklist.map(item => item.trim());
  const result = validatePhrasebookResponse(await post('/phrasebook', {seed,language,ability,answers,checklist:submittedChecklist}, signal));
  if (result.groups.length !== submittedChecklist.length || result.groups.some((group, index) => group.title !== submittedChecklist[index])) {
    throw new Error('Phrasebook topics do not match the requested checklist');
  }
  return result;
}
/** One stamp sheet for the subjects /context planned; the response carries the cut sprite and its layout. */
export async function generatePhrasebookImage({stamps,token,signal}: PhrasebookImageRequest & {
  signal?:AbortSignal;
}): Promise<PhrasebookImageResponse> {
  const request = validatePhrasebookImageRequest({stamps, ...(token === undefined ? {} : {token})});
  return validatePhrasebookImageResponse(await post('/phrasebook-image', request, signal));
}
export async function getPhrasebookTitle({seed,signal}: {seed:string;signal?:AbortSignal}): Promise<{title:string}> {
  const value = await post('/phrasebook-title', {seed}, signal);
  if (!record(value) || typeof value.title !== 'string' || !value.title.trim()) throw new Error('Invalid phrasebook title response');
  return {title:value.title};
}
export async function getPhraseBreakdown({source,context,signal}: Omit<BreakdownRequest,'schemaVersion'> & {
  signal?:AbortSignal;
}): Promise<BreakdownResponse> {
  const request = validateBreakdownRequest({schemaVersion:SCHEMA_VERSION, source, ...(context === undefined ? {} : {context})});
  return validateBreakdownResponse(await post('/phrase-breakdown', request, signal), request);
}
