import cron, { ScheduledTask } from "node-cron";
import { Logger } from "../utils/logger";
import { MeetingService } from "./meeting.service";
import { AttendanceService } from "./attendance.service";
import { NotificationService, ReminderKind } from "./notification.service";
import { Meeting } from "../models/meeting.model";
import { MeetingStatus } from "../enums";
import { environmentConfig } from "../configs/environment";
import {
  APP_TIMEZONE,
  addDays,
  addHours,
  zonedDayStartPlus,
} from "../utils/time";

export type JobName =
  | "ensure-monthly-meeting"
  | "weekly-reminders"
  | "day-before-reminders"
  | "process-absentees"
  | "consecutive-absence-check";

interface JobDefinition {
  cron: string; // in APP_TIMEZONE
  description: string;
  run: () => Promise<void>;
}

/**
 * Background jobs. Every cron expression is evaluated in APP_TIMEZONE
 * (Africa/Lagos), not the server clock, which is UTC on Azure.
 *
 *  - Daily 00:05       ensure the next monthly meeting (2nd Saturday) exists
 *  - Saturdays 09:00   one-week reminder for meetings 2-7 days away
 *  - Daily 18:00       day-before reminder for tomorrow's meetings
 *  - Daily 09:00       mark absentees for meetings that ended (plus grace
 *                      hours) - e.g. Sunday morning after a Saturday 6pm
 *                      meeting - email them, and send admins a summary
 *  - 1st of month 10:00 consecutive-absence check, warnings + admin report
 *
 * On startup the meeting and absentee jobs also run once, so work missed
 * while the server was asleep or restarting is caught up.
 */
export class SchedulerService {
  private logger: Logger;
  private meetingService: MeetingService;
  private attendanceService: AttendanceService;
  private notificationService: NotificationService;
  private tasks: ScheduledTask[] = [];

  constructor() {
    this.logger = new Logger("SchedulerService");
    this.meetingService = new MeetingService();
    this.attendanceService = new AttendanceService();
    this.notificationService = new NotificationService();
  }

  /**
   * Every scheduled job, with its time in APP_TIMEZONE. On a normal server
   * node-cron runs them in-process (see start()). On Vercel there is no
   * long-running process, so Vercel Cron calls GET /v1/jobs/<name> instead;
   * vercel.json lists the same times converted to UTC.
   */
  private readonly jobs: Record<JobName, JobDefinition> = {
    "ensure-monthly-meeting": {
      cron: "5 0 * * *",
      description: "Ensure next monthly meeting exists (daily 00:05)",
      run: () => this.ensureMonthlyMeeting(),
    },
    "weekly-reminders": {
      cron: "0 9 * * 6",
      description: "One-week meeting reminders (Saturdays 09:00)",
      run: () => this.sendReminders("week"),
    },
    "day-before-reminders": {
      cron: "0 18 * * *",
      description: "Day-before meeting reminders (daily 18:00)",
      run: () => this.sendReminders("day"),
    },
    "process-absentees": {
      cron: "0 9 * * *",
      description: "Mark absentees for ended meetings (daily 09:00)",
      run: () => this.processEndedMeetings(),
    },
    "consecutive-absence-check": {
      cron: "0 10 1 * *",
      description: "Consecutive absence check (1st of each month 10:00)",
      run: () => this.runConsecutiveAbsenceCheck(),
    },
  };

  /** Starts the in-process timers. Not used on serverless hosts. */
  start() {
    for (const [name, job] of Object.entries(this.jobs)) {
      this.schedule(name, job.cron, job.run, job.description);
    }

    void this.catchUp();
    this.logger.info("All scheduled tasks started", { timezone: APP_TIMEZONE });
  }

  isJob(name: string): name is JobName {
    return Object.prototype.hasOwnProperty.call(this.jobs, name);
  }

  jobNames(): JobName[] {
    return Object.keys(this.jobs) as JobName[];
  }

  /** Runs one job now (used by the HTTP job endpoint). Errors propagate. */
  async runJob(name: JobName): Promise<void> {
    this.logger.info(`Running job: ${this.jobs[name].description}`);
    await this.jobs[name].run();
  }

  private schedule(
    name: string,
    expression: string,
    job: () => Promise<void>,
    description: string
  ) {
    const task = cron.schedule(
      expression,
      async () => {
        try {
          this.logger.info(`Running scheduled task: ${description}`);
          await job();
        } catch (error: any) {
          this.logger.error(`Scheduled task failed: ${name}`, error.stack, {
            error: error.message,
          });
        }
      },
      { name, timezone: APP_TIMEZONE, noOverlap: true }
    );
    this.tasks.push(task);
    this.logger.info(`Scheduled: ${description} [${APP_TIMEZONE}]`);
  }

  private async catchUp() {
    try {
      await this.ensureMonthlyMeeting();
      await this.processEndedMeetings();
    } catch (error: any) {
      this.logger.error("Startup catch-up failed", error.stack, {
        error: error.message,
      });
    }
  }

  async ensureMonthlyMeeting(): Promise<void> {
    if (!environmentConfig.MEETINGS.AUTO_CREATE_MONTHLY) return;
    const { meeting, created } =
      await this.meetingService.ensureMonthlyMeeting();
    if (created) {
      this.logger.info("Created next monthly meeting", {
        meetingId: meeting._id,
        title: meeting.title,
        date: meeting.date,
      });
    }
  }

  /**
   * "week": meetings 2-7 days from today (the Saturday run reaches the next
   * Saturday). "day": meetings tomorrow. The ranges never overlap, so nobody
   * gets two reminders on the same day.
   */
  async sendReminders(
    kind: ReminderKind,
    now: Date = new Date()
  ): Promise<void> {
    const from = zonedDayStartPlus(now, kind === "day" ? 1 : 2);
    const to = zonedDayStartPlus(now, kind === "day" ? 2 : 8);

    const meetings = await Meeting.find({
      date: { $gte: from, $lt: to },
      status: MeetingStatus.SCHEDULED,
      isDeleted: { $ne: true },
    }).exec();

    for (const meeting of meetings) {
      try {
        const officers =
          await this.attendanceService.resolveExpectedOfficers(meeting);
        const result = await this.notificationService.sendBulkMeetingReminders(
          officers,
          meeting,
          kind
        );
        this.logger.info("Meeting reminders processed", {
          kind,
          meetingId: meeting._id,
          ...result,
        });
      } catch (error: any) {
        this.logger.error("Failed to send reminders for meeting", error.stack, {
          meetingId: meeting._id,
          error: error.message,
        });
      }
    }
  }

  /**
   * Meetings that ended at least ABSENCE_GRACE_HOURS ago (within the last
   * week) and have not been processed yet: mark absentees, email them, and
   * send the admins a summary. Meetings with no check-ins are left alone.
   */
  async processEndedMeetings(now: Date = new Date()): Promise<void> {
    const graceHours = environmentConfig.MEETINGS.ABSENCE_GRACE_HOURS;

    const meetings = await Meeting.find({
      isDeleted: { $ne: true },
      status: { $ne: MeetingStatus.CANCELLED },
      absenteesProcessedAt: { $exists: false },
      endTime: { $lte: addHours(now, -graceHours), $gte: addDays(now, -7) },
    }).exec();

    for (const meeting of meetings) {
      try {
        const result =
          await this.attendanceService.processMeetingAbsentees(meeting);
        if (!result.processed) {
          this.logger.info("Skipped absentee processing", {
            meetingId: meeting._id,
            reason: result.reason,
          });
          continue;
        }

        const emails =
          await this.notificationService.sendBulkAbsenceNotifications(
            result.absentOfficers,
            meeting
          );

        const meetingId = String(meeting._id);
        const [stats, breakdown] = await Promise.all([
          this.attendanceService.getMeetingStats(meetingId),
          this.attendanceService.getMeetingStatsBreakdown(meetingId),
        ]);

        await this.notificationService.sendMeetingSummaryToAdmins({
          meeting,
          expectedCount: stats.totalExpected,
          presentExpected: stats.presentExpected,
          absentOfficers: result.absentOfficers,
          dilaQaidsPresent: breakdown.dilaQaids.present + breakdown.dilaQaids.late,
          mulkPresent: breakdown.mulk.present + breakdown.mulk.late,
          guestsByAuxiliary: breakdown.guestsByAuxiliary,
        });

        this.logger.info("Absentees processed", {
          meetingId,
          absent: result.absentOfficers.length,
          expected: result.expectedCount,
          emails,
        });
      } catch (error: any) {
        this.logger.error("Failed to process absentees for meeting", error.stack, {
          meetingId: meeting._id,
          error: error.message,
        });
      }
    }
  }

  async runConsecutiveAbsenceCheck(): Promise<void> {
    const flagged =
      await this.attendanceService.getOfficersAbsentForThreeMonths();
    if (flagged.length === 0) {
      this.logger.info("No officers past the consecutive absence limit");
      return;
    }

    const result =
      await this.notificationService.sendBulkConsecutiveAbsenceWarnings(flagged);
    const adminNotified =
      await this.notificationService.sendConsecutiveAbsenceReportToAdmins(
        flagged
      );

    this.logger.info("Consecutive absence check complete", {
      flagged: flagged.length,
      adminNotified,
      ...result,
    });
  }

  stopAllTasks() {
    this.tasks.forEach((task) => task.stop());
    this.logger.info("All scheduled tasks stopped");
  }
}
