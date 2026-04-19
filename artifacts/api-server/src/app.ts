import express, { type Express } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import path from "path";
import { existsSync } from "fs";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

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
app.use(cors({ credentials: true }));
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
