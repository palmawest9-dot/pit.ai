import express, { type Express } from "express";
import cors, { type CorsOptions } from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import pinoHttp from "pino-http";
import path from "path";
import { existsSync } from "fs";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

// ── Trust proxy ─────────────────────────────────────────────────────────────
// Trust the single Replit edge proxy (dev) / deployment proxy (prod) sitting
// in front of us. This makes `req.ip`, `req.protocol`, and `req.secure`
// reflect the real client values from `X-Forwarded-*` headers — but ONLY
// from one hop, so a malicious client can't inject a fake header to spoof
// their IP. All app code reads `req.ip` via `lib/client-ip.ts` and never
// touches `x-forwarded-for` directly.
app.set("trust proxy", 1);

// ── Security headers ────────────────────────────────────────────────────────
// Helmet adds a sensible baseline: HSTS, X-Content-Type-Options: nosniff,
// X-Frame-Options: SAMEORIGIN, Referrer-Policy, X-XSS-Protection: 0, etc.
//
// Two defaults are turned OFF on purpose:
//   - contentSecurityPolicy: the SPA's static build inlines hashed scripts/
//     styles via Vite — adding a CSP without auditing every script source
//     would break the production page. Tracked as a follow-up.
//   - crossOriginEmbedderPolicy: `require-corp` breaks third-party assets
//     (avatar URLs, embedded media) and the Vite HMR client during dev.
//     Other COOP/CORP defaults remain enabled.
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  }),
);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

// ── CORS ────────────────────────────────────────────────────────────────────
// In production the React SPA is served from the same Express origin (see
// the static-serve block below) so cross-origin requests should be the
// exception, not the default. The previous `cors({ credentials: true })`
// reflected ANY Origin back as `Access-Control-Allow-Origin` while also
// allowing credentials — the textbook footgun: a malicious site could
// trigger credentialed requests against this API on a logged-in user's
// behalf.
//
// New behaviour:
//   - No `Origin` header (curl, server-to-server, same-origin top-level
//     navigations): allowed.
//   - Origin in `ALLOWED_ORIGINS` (comma-separated env): allowed, with
//     credentials.
//   - In dev (NODE_ENV !== "production"): also allow localhost/127.0.0.1
//     on any port and Replit dev domains — covers the Vite dev server,
//     workspace previews, and quick external testing.
//   - Anything else: rejected (no `Access-Control-Allow-Origin` header,
//     so the browser blocks the response).
const ENV_ALLOWED = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
const allowedOrigins = new Set<string>(ENV_ALLOWED);
const isDev = process.env.NODE_ENV !== "production";

function isDevOrigin(origin: string): boolean {
  // Hostname-based checks tolerate any port and the http/https scheme.
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  const host = url.hostname;
  if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") return true;
  // Replit's dev/prod domains. We're permissive here ONLY in dev mode —
  // production deploys must list their canonical origin in ALLOWED_ORIGINS.
  if (host.endsWith(".replit.dev")) return true;
  if (host.endsWith(".repl.co")) return true;
  if (host.endsWith(".replit.app")) return true;
  return false;
}

const corsOptions: CorsOptions = {
  credentials: true,
  origin(origin, cb) {
    if (!origin) return cb(null, true);
    if (allowedOrigins.has(origin)) return cb(null, true);
    if (isDev && isDevOrigin(origin)) return cb(null, true);
    // Deny by passing `false` (NOT an Error). With `false`, the cors
    // package omits the `Access-Control-Allow-Origin` header entirely,
    // which is exactly what we want: the request still reaches the
    // route, but a credentialed browser fetch will reject the response
    // because the header is missing. Throwing an Error here would
    // bubble up as a 500 and leak our policy to non-browser clients.
    cb(null, false);
  },
};

app.use(cors(corsOptions));
app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

// In production, serve the React frontend from the claude-bot build output.
// This keeps everything on a single origin so cookies and routing work without
// any proxy layer — regardless of where (or on whose account) the app is deployed.
if (process.env.NODE_ENV === "production") {
  const frontendDist = path.resolve(__dirname, "../../claude-bot/dist/public");

  if (existsSync(frontendDist)) {
    app.use(express.static(frontendDist));

    // SPA fallback: any route not matched by /api or a static file returns index.html
    // Using app.use (no path) avoids path-to-regexp wildcard syntax issues in Express 5.
    app.use((_req, res) => {
      res.sendFile(path.join(frontendDist, "index.html"));
    });

    logger.info({ frontendDist }, "[app] Serving React frontend from dist");
  } else {
    logger.warn(
      { frontendDist },
      "[app] Production mode but frontend dist not found — did you run the frontend build?",
    );
  }
}

export default app;
