import type { IncomingMessage, ServerResponse } from "http";
import { App } from "./app";

/**
 * Entry point on Vercel (see api/index.js and vercel.json).
 *
 * There is no long-running server there: each instance builds the Express
 * app once (connecting to MongoDB), reuses it for later requests, and is
 * frozen between them. Scheduled jobs are triggered by Vercel Cron through
 * GET /v1/jobs/<name> rather than in-process timers.
 */
let appPromise: Promise<App> | null = null;

function getApp(): Promise<App> {
  if (!appPromise) {
    appPromise = App.create().catch((error) => {
      appPromise = null; // try again on the next request
      throw error;
    });
  }
  return appPromise;
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  try {
    const { app } = await getApp();
    app(req as any, res as any);
  } catch (error: any) {
    console.error("API failed to start:", error?.message ?? error);
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        status: "error",
        message: "The service is temporarily unavailable. Please try again.",
      })
    );
  }
}
