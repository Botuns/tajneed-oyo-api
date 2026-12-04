import { IAttendance, IGuest, IMeeting, IOfficer } from "../interfaces";
import { AttendanceRepository } from "../repositories/attendance.repository";
import {
  OfficerRepository,
  formatOfficerCode,
} from "../repositories/officer.repository";
import { MeetingRepository } from "../repositories/meeting.repository";
import { GuestRepository } from "../repositories/guest.repository";
import { Attendance } from "../models/attendance.model";
import { Meeting } from "../models/meeting.model";
import { CustomError } from "../utils/custom.error";
import { Logger } from "../utils/logger";
import { normalizePhone } from "../utils/phone";
import {
  addHours,
  formatZoned,
  parseZonedDate,
  startOfZonedDay,
  zonedMonthName,
} from "../utils/time";
import { environmentConfig } from "../configs/environment";
import {
  AttendanceStatus,
  AttendanceType,
  UserType,
  Months,
  isDilaQaidPosition,
  AttendanceRole,
  AuxiliaryType,
  MeetingStatus,
  PositionType,
} from "../enums";

export interface CheckInGuestInput {
  meetingId: string;
  firstName: string;
  lastName: string;
  phoneNumber: string;
  auxiliary: AuxiliaryType;
  email?: string;
  state?: string;
  dila?: string;
  purpose?: string;
}

export interface MulkWalkInInput {
  meetingId: string;
  firstName: string;
  lastName: string;
  phoneNumber: string;
  email?: string;
  position?: string;
  dila?: string;
}

export interface ConsecutiveAbsence {
  officer: IOfficer;
  consecutiveAbsences: number;
  // Oldest first, e.g. ["December 2026", "January 2027", "February 2027"]
  months: string[];
  missedMeetings: { id: string; title: string; date: Date }[];
  lastAttendance: {
    meetingId: string;
    meetingDate: Date;
    status: AttendanceStatus;
  } | null;
}

export interface AbsenteeProcessingResult {
  processed: boolean;
  reason?: string;
  absentOfficers: IOfficer[];
  expectedCount: number;
}

type RoleBuckets<T> = Record<AttendanceRole, T>;

// Statuses that count as having attended (EXCUSED is not held against them).
const ATTENDED_STATUSES = [
  AttendanceStatus.PRESENT,
  AttendanceStatus.LATE,
  AttendanceStatus.EXCUSED,
];
const PRESENT_STATUSES = [AttendanceStatus.PRESENT, AttendanceStatus.LATE];

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export class AttendanceService {
  private attendanceRepository: AttendanceRepository;
  private officerRepository: OfficerRepository;
  private meetingRepository: MeetingRepository;
  private guestRepository: GuestRepository;
  private logger: Logger;

  constructor() {
    this.attendanceRepository = new AttendanceRepository();
    this.officerRepository = new OfficerRepository();
    this.meetingRepository = new MeetingRepository();
    this.guestRepository = new GuestRepository();
    this.logger = new Logger("AttendanceService");
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  // The month an attendance record belongs to is the meeting's month, not
  // the month the record happened to be written.
  private meetingMonth(meeting: IMeeting): Months {
    return zonedMonthName(meeting.date) as Months;
  }

  private classifyOfficer(officer: IOfficer): AttendanceRole {
    if (officer.isMulk) return AttendanceRole.MULK;
    if (isDilaQaidPosition(officer.position)) return AttendanceRole.DILA_QAID;
    return AttendanceRole.OFFICER;
  }

  private officerSummary(officer: IOfficer) {
    return {
      _id: String(officer._id),
      firstName: officer.firstName,
      lastName: officer.lastName,
      email: officer.email,
      uniqueCode: officer.uniqueCode,
      position: officer.position,
      dila: officer.dila,
      isMulk: !!officer.isMulk,
    };
  }

  private guestSummary(guest: IGuest) {
    return {
      _id: String(guest._id),
      firstName: guest.firstName,
      lastName: guest.lastName,
      phoneNumber: guest.phoneNumber,
      auxiliary: guest.auxiliary,
      dila: guest.dila,
      purpose: guest.purpose,
    };
  }

  private toPlain(doc: any) {
    return doc?.toObject ? doc.toObject() : doc;
  }

  /** Accepts "42", "042", "mka-oyo-42" or a full legacy code. */
  private normalizeCode(code: string): string {
    const raw = clean(code).toUpperCase();
    if (/^\d+$/.test(raw)) return formatOfficerCode(parseInt(raw, 10));
    const match = /^MKA-?OYO-?(\d+)$/.exec(raw);
    return match ? formatOfficerCode(parseInt(match[1], 10)) : raw;
  }

  private async loadOpenMeeting(meetingId: string): Promise<IMeeting> {
    const meeting = await this.meetingRepository.findById(meetingId);
    if (!meeting || meeting.isDeleted) {
      throw new CustomError("Meeting not found", 404);
    }
    if (meeting.status === MeetingStatus.CANCELLED) {
      throw new CustomError("This meeting was cancelled", 400);
    }
    return meeting;
  }

  // The first check-in on (or after) the meeting day marks it in progress.
  private async markMeetingInProgress(meeting: IMeeting): Promise<void> {
    if (
      meeting.status === MeetingStatus.SCHEDULED &&
      Date.now() >= startOfZonedDay(meeting.date).getTime()
    ) {
      await this.meetingRepository.updateStatus(
        String(meeting._id),
        MeetingStatus.IN_PROGRESS
      );
    }
  }

  /**
   * Records an officer (or mulk member) as present. A person already marked
   * ABSENT (e.g. by the scheduler) who turns up late is switched to PRESENT
   * instead of being rejected.
   */
  private async recordOfficerPresence(
    meeting: IMeeting,
    officer: IOfficer,
    attendanceType: AttendanceType
  ) {
    const meetingId = String(meeting._id);
    const userId = String(officer._id);
    const now = new Date();

    const existing = await this.attendanceRepository.findOne({
      meetingId,
      userId,
      isDeleted: false,
    });

    let attendance: IAttendance | null;
    if (existing) {
      if (existing.status !== AttendanceStatus.ABSENT) {
        const at = formatZoned(existing.checkInTime, {
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
        });
        throw new CustomError(
          `${officer.firstName} ${officer.lastName} already checked in for this meeting at ${at}`,
          400
        );
      }
      attendance = await this.attendanceRepository.update(String(existing._id), {
        status: AttendanceStatus.PRESENT,
        attendanceType,
        checkInTime: now,
        verified: true,
        remarks: "Checked in after being marked absent",
      } as Partial<IAttendance>);
    } else {
      attendance = await this.attendanceRepository.create({
        meetingId,
        userId,
        userType: UserType.OFFICER,
        attendanceType,
        meetingDate: meeting.date,
        checkInTime: now,
        month: this.meetingMonth(meeting),
        verified: true,
        status: AttendanceStatus.PRESENT,
      });
    }

    await this.markMeetingInProgress(meeting);

    return {
      ...this.toPlain(attendance),
      officer: this.officerSummary(officer),
    } as IAttendance;
  }

  private async placeholderEmail(
    firstName: string,
    lastName: string
  ): Promise<string> {
    const domain = environmentConfig.EMAIL.PLACEHOLDER_EMAIL_DOMAIN;
    const part = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "") || "x";
    const base = `${part(firstName)}.${part(lastName)}`;
    for (let n = 1; ; n++) {
      const email = `${base}${n === 1 ? "" : n}@${domain}`;
      const taken = await this.officerRepository.findOne({ email } as any);
      if (!taken) return email;
    }
  }

  // ---------------------------------------------------------------------------
  // Check-in
  // ---------------------------------------------------------------------------

  async checkInByUniqueCode(
    meetingId: string,
    uniqueCode: string
  ): Promise<IAttendance> {
    try {
      const code = this.normalizeCode(uniqueCode);
      this.logger.info("Check-in by unique code", { meetingId, code });

      const meeting = await this.loadOpenMeeting(meetingId);
      const officer = await this.officerRepository.findOne({
        uniqueCode: code,
        isDeleted: false,
      });
      if (!officer) {
        throw new CustomError(`No officer found with code ${code}`, 404);
      }

      const attendance = await this.recordOfficerPresence(
        meeting,
        officer,
        AttendanceType.UNIQUE_CODE
      );

      this.logger.info("Check-in successful", {
        attendanceId: attendance._id,
        officerId: officer._id,
      });
      return attendance;
    } catch (error: any) {
      this.logger.error("Check-in failed", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  async checkInByFingerprint(
    meetingId: string,
    fingerprint: string
  ): Promise<IAttendance> {
    try {
      this.logger.info("Check-in by fingerprint", { meetingId });

      const meeting = await this.loadOpenMeeting(meetingId);
      const officer = await this.officerRepository.findOne({
        fingerprint,
        isDeleted: false,
      });
      if (!officer) {
        throw new CustomError("Officer not found with this fingerprint", 404);
      }

      const attendance = await this.recordOfficerPresence(
        meeting,
        officer,
        AttendanceType.FINGERPRINT
      );

      this.logger.info("Check-in by fingerprint successful", {
        attendanceId: attendance._id,
        officerId: officer._id,
      });
      return attendance;
    } catch (error: any) {
      this.logger.error("Check-in by fingerprint failed", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  async checkInMulkByUniqueCode(
    meetingId: string,
    uniqueCode: string
  ): Promise<IAttendance> {
    try {
      const code = this.normalizeCode(uniqueCode);
      this.logger.info("Mulk check-in by unique code", { meetingId, code });

      const meeting = await this.loadOpenMeeting(meetingId);
      const officer = await this.officerRepository.findOne({
        uniqueCode: code,
        isDeleted: false,
      });
      if (!officer) {
        throw new CustomError(`No mulk member found with code ${code}`, 404);
      }
      if (!officer.isMulk) {
        throw new CustomError(
          `${code} belongs to ${officer.firstName} ${officer.lastName}, an Ilaqa officer. Use the Officer tab.`,
          400
        );
      }

      const attendance = await this.recordOfficerPresence(
        meeting,
        officer,
        AttendanceType.UNIQUE_CODE
      );
      this.logger.info("Mulk check-in successful", {
        attendanceId: attendance._id,
        officerId: officer._id,
      });
      return attendance;
    } catch (error: any) {
      this.logger.error("Mulk check-in failed", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  async checkInMulkByFingerprint(
    meetingId: string,
    fingerprint: string
  ): Promise<IAttendance> {
    try {
      this.logger.info("Mulk check-in by fingerprint", { meetingId });

      const meeting = await this.loadOpenMeeting(meetingId);
      const officer = await this.officerRepository.findOne({
        fingerprint,
        isDeleted: false,
      });
      if (!officer) {
        throw new CustomError("No mulk member found with this fingerprint", 404);
      }
      if (!officer.isMulk) {
        throw new CustomError(
          "This fingerprint belongs to an officer, not a mulk member",
          400
        );
      }

      const attendance = await this.recordOfficerPresence(
        meeting,
        officer,
        AttendanceType.FINGERPRINT
      );
      this.logger.info("Mulk check-in by fingerprint successful", {
        attendanceId: attendance._id,
        officerId: officer._id,
      });
      return attendance;
    } catch (error: any) {
      this.logger.error("Mulk check-in by fingerprint failed", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  /**
   * Checks in a mulk (national) officer who has no code yet. They are
   * registered as a mulk member on first visit (matched by phone afterwards)
   * and get an MKA-OYO code they can use next time.
   */
  async checkInMulkWalkIn(input: MulkWalkInInput): Promise<IAttendance> {
    try {
      const firstName = clean(input.firstName);
      const lastName = clean(input.lastName);
      const rawPhone = clean(input.phoneNumber);
      const phone = normalizePhone(rawPhone);
      const email = clean(input.email).toLowerCase();

      const missing = [
        !firstName && "first name",
        !lastName && "last name",
        !phone && "phone number",
      ].filter(Boolean);
      if (missing.length) {
        throw new CustomError(`Missing ${missing.join(", ")}`, 400);
      }

      this.logger.info("Mulk walk-in check-in", {
        meetingId: input.meetingId,
        phone,
      });

      const meeting = await this.loadOpenMeeting(input.meetingId);

      let officer = await this.officerRepository.findOne({
        isMulk: true,
        isDeleted: { $ne: true },
        phoneNumber: { $in: Array.from(new Set([phone, rawPhone])) },
      } as any);

      let usableEmail = email;
      if (!officer && email) {
        const byEmail = await this.officerRepository.findOne({ email } as any);
        if (byEmail && !byEmail.isDeleted) {
          if (!byEmail.isMulk) {
            throw new CustomError(
              `${email} belongs to ${byEmail.firstName} ${byEmail.lastName} (${byEmail.position}). Check them in with code ${byEmail.uniqueCode}.`,
              400
            );
          }
          officer = byEmail;
        } else if (byEmail) {
          usableEmail = ""; // held by a retired record; use a placeholder
        }
      }

      let registered = false;
      if (!officer) {
        officer = await this.officerRepository.create({
          firstName,
          lastName,
          email: usableEmail || (await this.placeholderEmail(firstName, lastName)),
          phoneNumber: phone,
          position: clean(input.position) || "Mulk Officer",
          positionType: PositionType.SPECIAL,
          dila: clean(input.dila) || "Mulk",
          offices: [],
          userType: UserType.OFFICER,
          isAdmin: false,
          isMulk: true,
          tenureStart: new Date(),
          uniqueCode: await this.officerRepository.nextUniqueCode(),
        });
        registered = true;
        this.logger.info("Registered new mulk member at check-in", {
          officerId: officer._id,
          uniqueCode: officer.uniqueCode,
        });
      }

      const attendance = await this.recordOfficerPresence(
        meeting,
        officer,
        AttendanceType.MANUAL
      );
      return { ...attendance, registered } as unknown as IAttendance;
    } catch (error: any) {
      this.logger.error("Mulk walk-in check-in failed", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  /**
   * Walk-in guest from another auxiliary (Ansarullah, Lajna, Atfal, Jama'at)
   * or Khuddam not on the Amila. Only name, phone and auxiliary are required;
   * returning guests are recognised by phone and their details refreshed.
   */
  async checkInGuest(input: CheckInGuestInput): Promise<IAttendance> {
    try {
      const firstName = clean(input.firstName);
      const lastName = clean(input.lastName);
      const phone = normalizePhone(clean(input.phoneNumber));
      const auxiliary = clean(input.auxiliary).toUpperCase() as AuxiliaryType;

      const missing = [
        !firstName && "first name",
        !lastName && "last name",
        !phone && "phone number",
      ].filter(Boolean);
      if (missing.length) {
        throw new CustomError(`Missing ${missing.join(", ")}`, 400);
      }
      if (!Object.values(AuxiliaryType).includes(auxiliary)) {
        throw new CustomError(
          `Auxiliary must be one of: ${Object.values(AuxiliaryType).join(", ")}`,
          400
        );
      }

      this.logger.info("Guest walk-in check-in", {
        meetingId: input.meetingId,
        phone,
      });

      const meeting = await this.loadOpenMeeting(input.meetingId);

      // A registered officer should be checked in as an officer, otherwise
      // they would also be marked absent. Skip placeholder numbers (000...).
      if (/[1-9]/.test(phone)) {
        const officer = await this.officerRepository.findOne({
          phoneNumber: {
            $in: Array.from(new Set([phone, clean(input.phoneNumber)])),
          },
          isDeleted: { $ne: true },
        } as any);
        if (officer) {
          const tab = officer.isMulk ? "Mulk Member" : "Officer";
          throw new CustomError(
            `This number belongs to ${officer.firstName} ${officer.lastName}. Use the ${tab} tab with code ${officer.uniqueCode}.`,
            400
          );
        }
      }

      const details: Partial<IGuest> = {
        firstName,
        lastName,
        phoneNumber: phone,
        auxiliary,
      };
      const optional = {
        email: clean(input.email).toLowerCase(),
        state: clean(input.state),
        dila: clean(input.dila),
        purpose: clean(input.purpose),
      };
      for (const [key, value] of Object.entries(optional)) {
        if (value) (details as any)[key] = value;
      }

      const existingGuest = await this.guestRepository.findByPhone(phone);
      const guest = existingGuest
        ? (await this.guestRepository.update(
            String(existingGuest._id),
            details
          )) ?? existingGuest
        : await this.guestRepository.create(details);

      const existingAttendance = await this.attendanceRepository.findOne({
        meetingId: String(meeting._id),
        userId: String(guest._id),
        isDeleted: false,
      });
      if (existingAttendance) {
        throw new CustomError(
          `${guest.firstName} ${guest.lastName} has already checked in for this meeting`,
          400
        );
      }

      const attendance = await this.attendanceRepository.create({
        meetingId: String(meeting._id),
        userId: String(guest._id),
        userType: UserType.GUEST,
        attendanceType: AttendanceType.GUEST_DETAILS,
        meetingDate: meeting.date,
        checkInTime: new Date(),
        month: this.meetingMonth(meeting),
        verified: true,
        status: AttendanceStatus.PRESENT,
      });

      await this.markMeetingInProgress(meeting);

      this.logger.info("Guest check-in successful", {
        attendanceId: attendance._id,
        guestId: guest._id,
      });
      return {
        ...this.toPlain(attendance),
        guest: this.guestSummary(guest),
      } as IAttendance;
    } catch (error: any) {
      this.logger.error("Guest check-in failed", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  async checkOut(attendanceId: string): Promise<IAttendance> {
    try {
      this.logger.info("Check-out", { attendanceId });

      const attendance = await this.attendanceRepository.checkOut(attendanceId);
      if (!attendance) {
        throw new CustomError("Attendance record not found", 404);
      }

      this.logger.info("Check-out successful", { attendanceId });
      return attendance;
    } catch (error: any) {
      this.logger.error("Check-out failed", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // Reporting
  // ---------------------------------------------------------------------------

  async getAttendanceByMeeting(meetingId: string): Promise<IAttendance[]> {
    try {
      this.logger.info("Fetching attendance by meeting", { meetingId });
      const attendances = await this.attendanceRepository.findByMeeting(
        meetingId
      );
      this.logger.info("Attendance records fetched successfully", {
        count: attendances.length,
      });
      return attendances;
    } catch (error: any) {
      this.logger.error("Failed to fetch attendance", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  /**
   * Officers expected at a meeting: its explicit expectedAttendees list (minus
   * retired officers and mulk visitors), or, when the list is empty, every
   * meeting member whose tenure had started by the meeting.
   */
  async resolveExpectedOfficers(
    meeting: IMeeting,
    members?: IOfficer[]
  ): Promise<IOfficer[]> {
    const explicit = (meeting.expectedAttendees ?? []).map(String);
    if (explicit.length > 0) {
      const officers = await this.officerRepository.findActiveByIds(explicit);
      return officers.filter((o) => !o.isMulk);
    }

    const pool = members ?? (await this.officerRepository.findMeetingMembers());
    const meetingEnd = new Date(meeting.endTime ?? meeting.date).getTime();
    return pool.filter(
      (o) => !o.tenureStart || new Date(o.tenureStart).getTime() <= meetingEnd
    );
  }

  async getMeetingStats(meetingId: string) {
    try {
      this.logger.info("Fetching meeting statistics", { meetingId });

      const meeting = await this.meetingRepository.findById(meetingId);
      if (!meeting) {
        throw new CustomError("Meeting not found", 404);
      }

      const [records, expected] = await Promise.all([
        this.attendanceRepository.findByMeeting(meetingId),
        this.resolveExpectedOfficers(meeting),
      ]);

      const stats = { present: 0, absent: 0, late: 0, excused: 0 };
      for (const record of records) {
        const key = record.status.toLowerCase() as keyof typeof stats;
        if (key in stats) stats[key] += 1;
      }

      const expectedIds = new Set(expected.map((o) => String(o._id)));
      const attendedExpected = records.filter(
        (r) =>
          expectedIds.has(String(r.userId)) &&
          PRESENT_STATUSES.includes(r.status)
      ).length;

      return {
        ...stats,
        totalExpected: expectedIds.size,
        presentExpected: attendedExpected,
        attendanceRate: expectedIds.size
          ? Math.round((attendedExpected / expectedIds.size) * 100)
          : 0,
      };
    } catch (error: any) {
      this.logger.error("Failed to fetch meeting statistics", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  async markAbsent(
    meetingId: string,
    officerId: string,
    remarks?: string
  ): Promise<IAttendance> {
    try {
      this.logger.info("Marking officer as absent", { meetingId, officerId });

      const meeting = await this.meetingRepository.findById(meetingId);
      if (!meeting) {
        throw new CustomError("Meeting not found", 404);
      }

      const officer = await this.officerRepository.findById(officerId);
      if (!officer || officer.isDeleted) {
        throw new CustomError("Officer not found", 404);
      }

      const existing = await this.attendanceRepository.findOne({
        meetingId,
        userId: officerId,
        isDeleted: false,
      });
      if (existing) {
        if (existing.status === AttendanceStatus.PRESENT) {
          throw new CustomError(
            "Officer has already checked in as PRESENT for this meeting",
            400
          );
        }
        throw new CustomError(
          "Officer has already been marked for this meeting",
          400
        );
      }

      const attendance = await this.attendanceRepository.create({
        meetingId,
        userId: officerId,
        userType: UserType.OFFICER,
        attendanceType: AttendanceType.MANUAL,
        meetingDate: meeting.date,
        checkInTime: new Date(),
        month: this.meetingMonth(meeting),
        verified: true,
        status: AttendanceStatus.ABSENT,
        remarks: remarks || "Did not attend meeting",
      });

      this.logger.info("Officer marked as absent", {
        attendanceId: attendance._id,
      });
      return attendance;
    } catch (error: any) {
      this.logger.error("Failed to mark officer as absent", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  /**
   * After a meeting, records every expected officer with no attendance as
   * ABSENT and marks the meeting COMPLETED. Skips meetings with no check-ins
   * at all (not held, or check-in was not used) so nobody is wrongly marked
   * absent. Safe to call repeatedly and from several servers: the meeting is
   * claimed atomically before any record is written.
   */
  async processMeetingAbsentees(
    meeting: IMeeting
  ): Promise<AbsenteeProcessingResult> {
    const meetingId = String(meeting._id);
    const records = await this.attendanceRepository.findByMeeting(meetingId);
    const presentCount = records.filter((r) =>
      PRESENT_STATUSES.includes(r.status)
    ).length;

    if (presentCount === 0) {
      return {
        processed: false,
        reason: "No check-ins recorded for this meeting",
        absentOfficers: [],
        expectedCount: 0,
      };
    }

    const claimed = await Meeting.findOneAndUpdate(
      { _id: meetingId, absenteesProcessedAt: { $exists: false } },
      { $set: { absenteesProcessedAt: new Date() } },
      { new: true }
    );
    if (!claimed) {
      return {
        processed: false,
        reason: "Already processed",
        absentOfficers: [],
        expectedCount: 0,
      };
    }

    const expected = await this.resolveExpectedOfficers(meeting);
    const recorded = new Set(records.map((r) => String(r.userId)));
    const absentOfficers = expected.filter((o) => !recorded.has(String(o._id)));

    if (absentOfficers.length > 0) {
      const now = new Date();
      await Attendance.insertMany(
        absentOfficers.map((officer) => ({
          meetingId,
          userId: String(officer._id),
          userType: UserType.OFFICER,
          attendanceType: AttendanceType.MANUAL,
          meetingDate: meeting.date,
          checkInTime: now,
          month: this.meetingMonth(meeting),
          verified: true,
          status: AttendanceStatus.ABSENT,
          remarks: "Marked absent automatically after the meeting",
        }))
      );
    }

    if (meeting.status !== MeetingStatus.COMPLETED) {
      await this.meetingRepository.updateStatus(
        meetingId,
        MeetingStatus.COMPLETED
      );
    }

    return { processed: true, absentOfficers, expectedCount: expected.length };
  }

  async getMeetingBreakdown(meetingId: string) {
    try {
      this.logger.info("Fetching meeting breakdown", { meetingId });

      const meeting = await this.meetingRepository.findById(meetingId);
      if (!meeting) {
        throw new CustomError("Meeting not found", 404);
      }

      const records = await this.attendanceRepository.findByMeetingPopulated(
        meetingId
      );

      const buckets: RoleBuckets<IAttendance[]> = {
        [AttendanceRole.OFFICER]: [],
        [AttendanceRole.DILA_QAID]: [],
        [AttendanceRole.MULK]: [],
        [AttendanceRole.GUEST]: [],
      };

      for (const record of records) {
        if (record.userType === UserType.GUEST) {
          buckets[AttendanceRole.GUEST].push(record);
          continue;
        }
        const officer = record.userId as unknown as IOfficer | null;
        if (!officer) continue;
        buckets[this.classifyOfficer(officer)].push(record);
      }

      return {
        officers: buckets[AttendanceRole.OFFICER],
        dilaQaids: buckets[AttendanceRole.DILA_QAID],
        mulk: buckets[AttendanceRole.MULK],
        guests: buckets[AttendanceRole.GUEST],
      };
    } catch (error: any) {
      this.logger.error("Failed to fetch meeting breakdown", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  async getMeetingStatsBreakdown(meetingId: string) {
    try {
      this.logger.info("Fetching meeting stats breakdown", { meetingId });

      const meeting = await this.meetingRepository.findById(meetingId);
      if (!meeting) {
        throw new CustomError("Meeting not found", 404);
      }

      const records = await this.attendanceRepository.findByMeetingPopulated(
        meetingId
      );

      const emptyCounts = () => ({
        present: 0,
        absent: 0,
        late: 0,
        excused: 0,
        total: 0,
      });

      const byRole: Record<AttendanceRole, ReturnType<typeof emptyCounts>> = {
        [AttendanceRole.OFFICER]: emptyCounts(),
        [AttendanceRole.DILA_QAID]: emptyCounts(),
        [AttendanceRole.MULK]: emptyCounts(),
        [AttendanceRole.GUEST]: emptyCounts(),
      };
      const totals = emptyCounts();
      // Guests per auxiliary (Ansarullah, Lajna, ...).
      const guestsByAuxiliary: Record<string, number> = {};

      for (const record of records) {
        let role: AttendanceRole;
        if (record.userType === UserType.GUEST) {
          role = AttendanceRole.GUEST;
          const guest = record.userId as unknown as IGuest | null;
          const auxiliary = guest?.auxiliary ?? AuxiliaryType.OTHERS;
          guestsByAuxiliary[auxiliary] = (guestsByAuxiliary[auxiliary] ?? 0) + 1;
        } else {
          const officer = record.userId as unknown as IOfficer | null;
          if (!officer) continue;
          role = this.classifyOfficer(officer);
        }

        const key = record.status.toLowerCase() as keyof ReturnType<
          typeof emptyCounts
        >;
        if (key in byRole[role]) {
          byRole[role][key] += 1;
          byRole[role].total += 1;
          totals[key] += 1;
          totals.total += 1;
        }
      }

      return {
        officers: byRole[AttendanceRole.OFFICER],
        dilaQaids: byRole[AttendanceRole.DILA_QAID],
        mulk: byRole[AttendanceRole.MULK],
        guests: byRole[AttendanceRole.GUEST],
        guestsByAuxiliary,
        totals,
      };
    } catch (error: any) {
      this.logger.error("Failed to fetch meeting stats breakdown", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  async getOfficerAttendanceHistory(
    officerId: string,
    startDate?: Date,
    endDate?: Date
  ): Promise<IAttendance[]> {
    try {
      this.logger.info("Fetching officer attendance history", {
        officerId,
        startDate,
        endDate,
      });

      const query: any = {
        userId: officerId,
        isDeleted: false,
      };

      if (startDate || endDate) {
        query.meetingDate = {};
        if (startDate) query.meetingDate.$gte = startDate;
        if (endDate) query.meetingDate.$lte = endDate;
      }

      const attendances = await this.attendanceRepository.find(query);

      this.logger.info("Officer attendance history fetched successfully", {
        officerId,
        count: attendances.length,
      });
      return attendances;
    } catch (error: any) {
      this.logger.error(
        "Failed to fetch officer attendance history",
        error.stack,
        {
          error: error.message,
        }
      );
      throw error;
    }
  }

  /**
   * Officers who missed the last N (default 3) consecutive meetings they were
   * expected at. Only meetings that actually held count (at least one person
   * checked in), only meetings since the current imarah started count, and a
   * meeting before an officer's tenure started never counts against them.
   */
  async getOfficersAbsentForThreeMonths(): Promise<ConsecutiveAbsence[]> {
    try {
      const {
        CONSECUTIVE_ABSENCE_LIMIT,
        IMARAH_START_DATE,
        ABSENCE_GRACE_HOURS,
      } = environmentConfig.MEETINGS;
      const limit = Math.max(1, CONSECUTIVE_ABSENCE_LIMIT);
      const imarahStart = parseZonedDate(IMARAH_START_DATE);

      this.logger.info("Checking consecutive absences", {
        limit,
        since: imarahStart,
      });

      // Meetings since the imarah began that have finished (with grace so a
      // meeting still in progress is never counted).
      const meetings = await Meeting.find({
        isDeleted: { $ne: true },
        status: { $ne: MeetingStatus.CANCELLED },
        date: { $gte: imarahStart },
        endTime: { $lte: addHours(new Date(), -ABSENCE_GRACE_HOURS) },
      })
        .sort({ date: -1 })
        .exec();

      if (meetings.length < limit) return [];

      const records = await Attendance.find(
        {
          meetingId: { $in: meetings.map((m) => String(m._id)) },
          isDeleted: false,
        },
        { meetingId: 1, userId: 1, status: 1 }
      )
        .lean()
        .exec();

      const attendedByMeeting = new Map<string, Set<string>>();
      const heldMeetingIds = new Set<string>();
      for (const r of records) {
        const meetingId = String(r.meetingId);
        if (PRESENT_STATUSES.includes(r.status)) heldMeetingIds.add(meetingId);
        if (ATTENDED_STATUSES.includes(r.status)) {
          if (!attendedByMeeting.has(meetingId)) {
            attendedByMeeting.set(meetingId, new Set());
          }
          attendedByMeeting.get(meetingId)!.add(String(r.userId));
        }
      }

      const heldMeetings = meetings.filter((m) =>
        heldMeetingIds.has(String(m._id))
      );
      if (heldMeetings.length < limit) return [];

      const members = await this.officerRepository.findMeetingMembers();
      const expectedByMeeting = new Map<string, Set<string>>();
      for (const meeting of heldMeetings) {
        const expected = await this.resolveExpectedOfficers(meeting, members);
        expectedByMeeting.set(
          String(meeting._id),
          new Set(expected.map((o) => String(o._id)))
        );
      }

      const flagged: ConsecutiveAbsence[] = [];
      for (const officer of members) {
        const officerId = String(officer._id);
        const missed: IMeeting[] = [];

        // Newest first: count misses until the most recent attendance.
        for (const meeting of heldMeetings) {
          const meetingId = String(meeting._id);
          if (!expectedByMeeting.get(meetingId)?.has(officerId)) continue;
          if (attendedByMeeting.get(meetingId)?.has(officerId)) break;
          missed.push(meeting);
        }

        if (missed.length >= limit) {
          const oldestFirst = [...missed].reverse();
          flagged.push({
            officer,
            consecutiveAbsences: missed.length,
            months: oldestFirst.map((m) =>
              formatZoned(m.date, { month: "long", year: "numeric" })
            ),
            missedMeetings: oldestFirst.map((m) => ({
              id: String(m._id),
              title: m.title,
              date: m.date,
            })),
            lastAttendance: null,
          });
        }
      }

      // Last time each flagged officer actually attended, across all time.
      if (flagged.length > 0) {
        const last = await Attendance.aggregate([
          {
            $match: {
              userId: { $in: flagged.map((f) => String(f.officer._id)) },
              status: { $in: PRESENT_STATUSES },
              isDeleted: false,
            },
          },
          { $sort: { meetingDate: -1 } },
          {
            $group: {
              _id: "$userId",
              meetingId: { $first: "$meetingId" },
              meetingDate: { $first: "$meetingDate" },
              status: { $first: "$status" },
            },
          },
        ]);
        const lastById = new Map(last.map((l: any) => [String(l._id), l]));
        for (const entry of flagged) {
          const l = lastById.get(String(entry.officer._id));
          entry.lastAttendance = l
            ? {
                meetingId: l.meetingId,
                meetingDate: l.meetingDate,
                status: l.status,
              }
            : null;
        }
      }

      flagged.sort((a, b) => b.consecutiveAbsences - a.consecutiveAbsences);

      this.logger.info("Consecutive absence check complete", {
        flagged: flagged.length,
        heldMeetings: heldMeetings.length,
      });
      return flagged;
    } catch (error: any) {
      this.logger.error(
        "Failed to fetch officers absent for three months",
        error.stack,
        {
          error: error.message,
        }
      );
      throw error;
    }
  }
}
