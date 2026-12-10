import nodemailer from "nodemailer";
import { environmentConfig } from "../configs/environment";
import { Logger } from "../utils/logger";
import { IOfficer } from "../interfaces/officer.interface";
import { IMeeting } from "../interfaces";
import { formatZoned } from "../utils/time";
import type { ConsecutiveAbsence } from "./attendance.service";

export interface BulkSendResult {
  success: number;
  failed: number;
  skipped: number; // no real email address on file
}

export type ReminderKind = "week" | "day";

export interface MeetingSummary {
  meeting: IMeeting;
  expectedCount: number;
  presentExpected: number;
  absentOfficers: IOfficer[];
  dilaQaidsPresent: number;
  mulkPresent: number;
  guestsByAuxiliary: Record<string, number>;
}

const SIGNATURE = "Best regards,<br>MKA Oyo Ilaqa — Tajneed Department";
const POLICY_NOTE =
  "Officers must not be absent from meetings for more than three consecutive months.";

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function meetingDate(meeting: IMeeting): string {
  return formatZoned(meeting.date, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function meetingTime(meeting: IMeeting): string {
  const opts: Intl.DateTimeFormatOptions = {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  };
  return `${formatZoned(meeting.startTime, opts)} – ${formatZoned(meeting.endTime, opts)}`;
}

function layout(title: string, color: string, body: string): string {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1f2937;">
      <h2 style="color: ${color};">${title}</h2>
      ${body}
      <p>${SIGNATURE}</p>
    </div>`;
}

export class NotificationService {
  private transporter: nodemailer.Transporter;
  private logger: Logger;
  private warnedNotConfigured = false;

  constructor() {
    this.logger = new Logger("NotificationService");
    this.transporter = nodemailer.createTransport({
      host: environmentConfig.EMAIL.SMTP_HOST,
      port: environmentConfig.EMAIL.SMTP_PORT,
      secure: false,
      auth: {
        user: environmentConfig.EMAIL.SMTP_USER,
        pass: environmentConfig.EMAIL.SMTP_PASS,
      },
    });
  }

  /** False when SMTP credentials are missing; sending is then skipped. */
  isConfigured(): boolean {
    const { SMTP_HOST, SMTP_USER, SMTP_PASS } = environmentConfig.EMAIL;
    const ok = Boolean(SMTP_HOST && SMTP_USER && SMTP_PASS);
    if (!ok && !this.warnedNotConfigured) {
      this.logger.warn("SMTP is not configured - emails will not be sent");
      this.warnedNotConfigured = true;
    }
    return ok;
  }

  /** Real address we can deliver to (not a seeded placeholder). */
  isDeliverable(email?: string | null): boolean {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return false;
    const placeholder = environmentConfig.EMAIL.PLACEHOLDER_EMAIL_DOMAIN;
    return !email.toLowerCase().endsWith(`@${placeholder.toLowerCase()}`);
  }

  private async send(to: string | string[], subject: string, html: string) {
    await this.transporter.sendMail({
      from: environmentConfig.EMAIL.FROM_EMAIL,
      replyTo: environmentConfig.EMAIL.CONTACT_EMAIL,
      to,
      subject,
      html,
    });
  }

  async sendMeetingReminder(
    officer: IOfficer,
    meeting: IMeeting,
    kind: ReminderKind = "week"
  ): Promise<void> {
    const when = kind === "day" ? "tomorrow" : "next week";
    try {
      await this.send(
        officer.email,
        `Reminder: ${meeting.title} — ${meetingDate(meeting)}`,
        layout(
          "Meeting Reminder",
          "#2c3e50",
          `
          <p>Dear ${escapeHtml(officer.firstName)} ${escapeHtml(officer.lastName)},</p>
          <p>This is a reminder that the following meeting holds ${when}:</p>
          <div style="background-color: #f8f9fa; padding: 20px; border-radius: 5px; margin: 20px 0;">
            <h3 style="margin-top: 0; color: #34495e;">${escapeHtml(meeting.title)}</h3>
            <p><strong>Date:</strong> ${meetingDate(meeting)}</p>
            <p><strong>Time:</strong> ${meetingTime(meeting)}</p>
            <p><strong>Location:</strong> ${escapeHtml(meeting.location)}</p>
            ${officer.uniqueCode ? `<p><strong>Your check-in code:</strong> ${escapeHtml(officer.uniqueCode)}</p>` : ""}
          </div>
          <p style="color: #e74c3c; font-weight: bold;">Please note: ${POLICY_NOTE}</p>
          <p>We look forward to your attendance.</p>`
        )
      );
      this.logger.info("Meeting reminder sent", {
        officerId: officer._id,
        meetingId: meeting._id,
      });
    } catch (error: any) {
      this.logger.error("Failed to send meeting reminder", error.stack, {
        officerId: officer._id,
        meetingId: meeting._id,
        error: error.message,
      });
      throw error;
    }
  }

  async sendAbsenceNotification(
    officer: IOfficer,
    meeting: IMeeting
  ): Promise<void> {
    try {
      await this.send(
        officer.email,
        `Absence Notification - ${meeting.title}`,
        layout(
          "Absence Notification",
          "#e74c3c",
          `
          <p>Dear ${escapeHtml(officer.firstName)} ${escapeHtml(officer.lastName)},</p>
          <p>We noticed that you were absent from the following meeting:</p>
          <div style="background-color: #fff3cd; padding: 20px; border-radius: 5px; margin: 20px 0; border-left: 4px solid #ffc107;">
            <h3 style="margin-top: 0; color: #856404;">${escapeHtml(meeting.title)}</h3>
            <p><strong>Date:</strong> ${meetingDate(meeting)}</p>
            <p><strong>Location:</strong> ${escapeHtml(meeting.location)}</p>
          </div>
          <div style="background-color: #f8d7da; padding: 15px; border-radius: 5px; margin: 20px 0; border-left: 4px solid #dc3545;">
            <p style="margin: 0; color: #721c24; font-weight: bold;">Important reminder: ${POLICY_NOTE}</p>
          </div>
          <p>If you were unable to attend due to an emergency or unavoidable circumstance, please contact the Tajneed department to provide an explanation.</p>`
        )
      );
      this.logger.info("Absence notification sent", {
        officerId: officer._id,
        meetingId: meeting._id,
      });
    } catch (error: any) {
      this.logger.error("Failed to send absence notification", error.stack, {
        officerId: officer._id,
        meetingId: meeting._id,
        error: error.message,
      });
      throw error;
    }
  }

  async sendThreeMonthAbsenceWarning(
    officer: IOfficer,
    absence?: Pick<ConsecutiveAbsence, "consecutiveAbsences" | "months">
  ): Promise<void> {
    const count = absence?.consecutiveAbsences ?? 3;
    const months = absence?.months?.length
      ? ` (${absence.months.map(escapeHtml).join(", ")})`
      : "";
    try {
      await this.send(
        officer.email,
        "URGENT: Consecutive Absence Warning",
        layout(
          "⚠️ URGENT: Consecutive Absence Warning",
          "#dc3545",
          `
          <p>Dear ${escapeHtml(officer.firstName)} ${escapeHtml(officer.lastName)},</p>
          <div style="background-color: #f8d7da; padding: 20px; border-radius: 5px; margin: 20px 0; border: 2px solid #dc3545;">
            <p style="margin: 0; color: #721c24; font-size: 16px;"><strong>This is a critical notice regarding your attendance.</strong></p>
            <p style="color: #721c24; margin-top: 15px;">
              Our records show that you have missed the last ${count} consecutive Ilaqa meetings${months}.
              ${POLICY_NOTE}
            </p>
          </div>
          <h3 style="color: #2c3e50;">Required actions</h3>
          <ul style="line-height: 1.8;">
            <li>Contact the administration immediately</li>
            <li>Provide a valid explanation for your absences</li>
            <li>Attend the next scheduled meeting without fail</li>
          </ul>
          <p style="background-color: #fff3cd; padding: 15px; border-radius: 5px; border-left: 4px solid #ffc107;">
            <strong>Note:</strong> Failure to respond to this notice and attend the next meeting may result in
            administrative action regarding your officer status.
          </p>`
        )
      );
      this.logger.info("Consecutive absence warning sent", {
        officerId: officer._id,
      });
    } catch (error: any) {
      this.logger.error(
        "Failed to send consecutive absence warning",
        error.stack,
        { officerId: officer._id, error: error.message }
      );
      throw error;
    }
  }

  /** Sends to each officer with a real address; skips placeholders. */
  private async sendToEach(
    officers: IOfficer[],
    label: string,
    sendOne: (officer: IOfficer) => Promise<void>
  ): Promise<BulkSendResult> {
    const result: BulkSendResult = { success: 0, failed: 0, skipped: 0 };
    if (!this.isConfigured()) {
      result.skipped = officers.length;
      return result;
    }

    for (const officer of officers) {
      if (!this.isDeliverable(officer.email)) {
        result.skipped++;
        continue;
      }
      try {
        await sendOne(officer);
        result.success++;
      } catch {
        result.failed++;
      }
    }

    this.logger.info(`Bulk ${label} finished`, {
      total: officers.length,
      ...result,
    });
    return result;
  }

  sendBulkMeetingReminders(
    officers: IOfficer[],
    meeting: IMeeting,
    kind: ReminderKind = "week"
  ): Promise<BulkSendResult> {
    return this.sendToEach(officers, "meeting reminders", (o) =>
      this.sendMeetingReminder(o, meeting, kind)
    );
  }

  sendBulkAbsenceNotifications(
    officers: IOfficer[],
    meeting: IMeeting
  ): Promise<BulkSendResult> {
    return this.sendToEach(officers, "absence notifications", (o) =>
      this.sendAbsenceNotification(o, meeting)
    );
  }

  sendBulkConsecutiveAbsenceWarnings(
    absences: ConsecutiveAbsence[]
  ): Promise<BulkSendResult> {
    const byId = new Map(absences.map((a) => [String(a.officer._id), a]));
    return this.sendToEach(
      absences.map((a) => a.officer),
      "consecutive absence warnings",
      (o) => this.sendThreeMonthAbsenceWarning(o, byId.get(String(o._id)))
    );
  }

  // ---------------------------------------------------------------------------
  // Admin digests (ADMIN_NOTIFICATION_EMAILS)
  // ---------------------------------------------------------------------------

  private async sendToAdmins(subject: string, html: string): Promise<boolean> {
    const recipients = environmentConfig.EMAIL.ADMIN_NOTIFICATION_EMAILS.filter(
      (email) => this.isDeliverable(email)
    );
    if (!this.isConfigured() || recipients.length === 0) return false;
    try {
      await this.send(recipients, subject, html);
      this.logger.info("Admin email sent", { subject, recipients: recipients.length });
      return true;
    } catch (error: any) {
      this.logger.error("Failed to send admin email", error.stack, {
        subject,
        error: error.message,
      });
      return false;
    }
  }

  private officerRows(officers: IOfficer[]): string {
    return officers
      .map(
        (o) => `<tr>
          <td style="padding: 4px 8px; border-bottom: 1px solid #eee;">${escapeHtml(o.uniqueCode)}</td>
          <td style="padding: 4px 8px; border-bottom: 1px solid #eee;">${escapeHtml(o.firstName)} ${escapeHtml(o.lastName)}</td>
          <td style="padding: 4px 8px; border-bottom: 1px solid #eee;">${escapeHtml(o.position)}</td>
          <td style="padding: 4px 8px; border-bottom: 1px solid #eee;">${escapeHtml(o.dila)}</td>
        </tr>`
      )
      .join("");
  }

  /** Attendance summary to admins once absentees have been marked. */
  async sendMeetingSummaryToAdmins(summary: MeetingSummary): Promise<boolean> {
    const { meeting, expectedCount, presentExpected, absentOfficers } = summary;
    const rate = expectedCount
      ? Math.round((presentExpected / expectedCount) * 100)
      : 0;
    const guests = Object.entries(summary.guestsByAuxiliary)
      .map(([aux, n]) => `${escapeHtml(aux.charAt(0) + aux.slice(1).toLowerCase())}: ${n}`)
      .join(", ");

    return this.sendToAdmins(
      `Attendance summary: ${meeting.title} (${rate}%)`,
      layout(
        "Meeting Attendance Summary",
        "#2c3e50",
        `
        <p><strong>${escapeHtml(meeting.title)}</strong><br>${meetingDate(meeting)}</p>
        <ul style="line-height: 1.8;">
          <li>Officers present: <strong>${presentExpected} of ${expectedCount}</strong> (${rate}%)</li>
          <li>Dila Qaids present: ${summary.dilaQaidsPresent}</li>
          <li>Mulk members present: ${summary.mulkPresent}</li>
          <li>Guests: ${guests || "none"}</li>
        </ul>
        ${
          absentOfficers.length
            ? `<h3 style="color: #e74c3c;">Absent (${absentOfficers.length})</h3>
               <table style="border-collapse: collapse; width: 100%; font-size: 13px;">${this.officerRows(absentOfficers)}</table>`
            : "<p>Every expected officer attended. Alhamdulillah.</p>"
        }`
      )
    );
  }

  /** Monthly list of officers past the consecutive-absence limit. */
  async sendConsecutiveAbsenceReportToAdmins(
    absences: ConsecutiveAbsence[]
  ): Promise<boolean> {
    if (absences.length === 0) return false;
    const rows = absences
      .map(
        (a) => `<tr>
          <td style="padding: 4px 8px; border-bottom: 1px solid #eee;">${escapeHtml(a.officer.firstName)} ${escapeHtml(a.officer.lastName)}</td>
          <td style="padding: 4px 8px; border-bottom: 1px solid #eee;">${escapeHtml(a.officer.position)}</td>
          <td style="padding: 4px 8px; border-bottom: 1px solid #eee;">${a.consecutiveAbsences}</td>
          <td style="padding: 4px 8px; border-bottom: 1px solid #eee;">${a.months.map(escapeHtml).join(", ")}</td>
        </tr>`
      )
      .join("");

    return this.sendToAdmins(
      `${absences.length} officer(s) past the consecutive absence limit`,
      layout(
        "Consecutive Absence Report",
        "#dc3545",
        `
        <p>The following officers have missed their last ${environmentConfig.MEETINGS.CONSECUTIVE_ABSENCE_LIMIT} or more consecutive meetings.</p>
        <table style="border-collapse: collapse; width: 100%; font-size: 13px;">
          <tr><th align="left">Name</th><th align="left">Position</th><th align="left">Missed</th><th align="left">Months</th></tr>
          ${rows}
        </table>`
      )
    );
  }
}
