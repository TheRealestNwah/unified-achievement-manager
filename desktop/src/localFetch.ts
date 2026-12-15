// The server in the installed app only answers requests that carry this run's
// token (see requireLocalToken in the server), so the main process's own
// requests to it have to send it too.
export const LOCAL_TOKEN_HEADER = "x-uam-token";

export function localFetch(url: string): Promise<Response> {
    return fetch(url, { headers: { [LOCAL_TOKEN_HEADER]: process.env.UAM_LOCAL_TOKEN ?? "" } });
}
