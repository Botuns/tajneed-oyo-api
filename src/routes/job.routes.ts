import crypto from "crypto";
import { Request, Response, Router } from "express";
import { environmentConfig } from "../configs/environment";
import { SchedulerService } from "../services/scheduler.service";
import { ApiResponse } from "../utils/api.response";
import { Logger } from "../utils/logger";

/**
 * Scheduled jobs over HTTP, for hosts with no long-running process.
 *
 * Vercel Cron calls GET /v1/jobs/<name> at the times in vercel.json and
 * sends "Authorization: Bearer <CRON_SECRET>". Anything without that exact
 * header is refused, and if CRON_SECRET is not configured every call is
 * refused, so the jobs can never be triggered by the public.
 */
export function createJobRouter(scheduler: SchedulerService): Router {
  const router = Router();
  const logger = new Logger("JobRoutes");

  const authorised = (req: Request): boolean => {
    const secret = environmentConfig.SECURITY.CRON_SECRET;
    if (!secret) return false;
    const given = Buffer.from(req.headers.authorization ?? "");
    const expected = Buffer.from(`Bearer ${secret}`);
    return (
      given.length === expected.length &&
      crypto.timingSafeEqual(given, expected)
    );
  };

  const run = async (req: Request, res: Response): Promise<void> => {
    if (!environmentConfig.SECURITY.CRON_SECRET) {
      res.status(503).json(ApiResponse.error("CRON_SECRET is not configured"));
      return;
    }
    if (!authorised(req)) {
      res.status(401).json(ApiResponse.error("Unauthorized"));
      return;
    }

    const job = req.params.job;
    if (!scheduler.isJob(job)) {
      res
        .status(404)
        .json(
          ApiResponse.error(
            `Unknown job. Available: ${scheduler.jobNames().join(", ")}`
          )
        );
      return;
    }

    const startedAt = Date.now();
    try {
      await scheduler.runJob(job);
      const durationMs = Date.now() - startedAt;
      logger.info("Job finished", { job, durationMs });
      res.status(200).json(ApiResponse.success({ job, durationMs }, "Job finished"));
    } catch (error: any) {
      logger.error("Job failed", error?.stack, { job, error: error?.message });
      res.status(500).json(ApiResponse.error(`Job failed: ${error?.message}`));
    }
  };

  router.route("/:job").get(run).post(run);
  return router;
}
