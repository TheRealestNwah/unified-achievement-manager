// fetch with a time limit. Node's own default is about 5 minutes, long enough
// for one stalled platform request to hold up a whole sync. The limit covers
// reading the body too.
const REQUEST_TIMEOUT_MS = 30_000;

export function fetchWithTimeout(input: string | URL, init: RequestInit = {}): Promise<Response> {
    return fetch(input, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), ...init });
}
