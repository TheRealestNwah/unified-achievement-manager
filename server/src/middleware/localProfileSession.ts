import { Request, Response, NextFunction } from "express";
import { getLocalProfile } from "../auth/localProfile";
import { csrfTokensMatch } from "./csrf";

// Signs a session-less request in as the local profile (see #393), so every
// route behind requireAuth works without a sign-in page. Only safe because
// the server listens on 127.0.0.1 and requireLocalHost turns away anything
// addressed to another host name.
export async function signInLocalProfile(req: Request, _res: Response, next: NextFunction) {
    if (req.isAuthenticated()) return next();
    try {
        const profile = await getLocalProfile();
        if (!profile) return next();
        // No stored session: the desktop shell polls without a cookie every few
        // seconds, and each stored login would add a row to the session table.
        req.login(profile, { session: false }, next);
    } catch (err) {
        next(err);
    }
}

// Listening on 127.0.0.1 keeps other machines out, but not a web page in the
// user's own browser that points its own domain at 127.0.0.1 (DNS rebinding):
// the browser would treat it as that site's own origin and, with nobody
// having to sign in, hand it the whole app. Such a request still names the
// attacker's host, so only the app's own host names are served.
export function requireLocalHost(port: number) {
    const allowed = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
    return (req: Request, res: Response, next: NextFunction) => {
        if (allowed.has((req.headers.host ?? "").toLowerCase())) return next();
        res.status(421).json({ error: "This server only answers requests addressed to 127.0.0.1." });
    };
}

// The installed app's window and its main process send a token made fresh at
// each launch (UAM_LOCAL_TOKEN), so another program or Windows user on the same
// computer can't just open http://127.0.0.1:<port> and be signed in as the
// profile. Not set when running from source, where the dashboard is opened in
// an ordinary browser. The health checks stay open: they reveal nothing.
export function requireLocalToken(token: string | undefined) {
    return (req: Request, res: Response, next: NextFunction) => {
        if (!token || req.path === "/healthz" || req.path === "/readyz") return next();
        if (csrfTokensMatch(token, req.get("x-uam-token"))) return next();
        res.status(403).json({ error: "This server only answers the Unified Achievement Manager app." });
    };
}
