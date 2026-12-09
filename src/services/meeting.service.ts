import { IMeeting } from "../interfaces";
import { MeetingRepository } from "../repositories/meeting.repository";
import { CustomError } from "../utils/custom.error";
import { Logger } from "../utils/logger";
import { MeetingStatus } from "../enums";
import { OfficeRepository } from "../repositories/office.repository";
import { AttendanceRepository } from "../repositories/attendance.repository";
import { OfficerRepository } from "../repositories";
import { environmentConfig } from "../configs/environment";
import {
  formatZoned,
  parseClock,
  secondSaturdayDay,
  zonedDateTime,
  zonedParts,
} from "../utils/time";

/**
 * Accepts the statuses the dashboard has sent over time ("ongoing",
 * "scheduled", "in progress") and stores the canonical enum value.
 */
function normalizeStatus(status: unknown): MeetingStatus {
  const value = String(status ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  if (value === "ONGOING") return MeetingStatus.IN_PROGRESS;
  if ((Object.values(MeetingStatus) as string[]).includes(value)) {
    return value as MeetingStatus;
  }
  throw new CustomError(
    `Invalid meeting status. Use one of: ${Object.values(MeetingStatus).join(", ")}`,
    400,
  );
}

export class MeetingService {
  private meetingRepository: MeetingRepository;
  private officeRepository: OfficeRepository;
  private attendanceRepository: AttendanceRepository;
  private officerRepository: OfficerRepository;
  private logger: Logger;

  constructor() {
    this.meetingRepository = new MeetingRepository();
    this.officeRepository = new OfficeRepository();
    this.attendanceRepository = new AttendanceRepository();
    this.officerRepository = new OfficerRepository();
    this.logger = new Logger("MeetingService");
  }

  async createMeeting(meetingData: Partial<IMeeting>): Promise<IMeeting> {
    try {
      this.logger.info("Creating new meeting", { title: meetingData.title });

      const meeting = await this.meetingRepository.create({
        ...meetingData,
        status: MeetingStatus.SCHEDULED,
      });

      this.logger.info("Meeting created successfully", {
        meetingId: meeting._id,
      });
      return meeting;
    } catch (error: any) {
      this.logger.error("Meeting creation failed", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  async getAllMeetings(): Promise<IMeeting[]> {
    try {
      this.logger.info("Fetching all meetings");
      const meetings = await this.meetingRepository.findAll();
      this.logger.info("Meetings fetched successfully", {
        count: meetings.length,
      });
      return meetings;
    } catch (error: any) {
      this.logger.error("Failed to fetch meetings", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  async getMeetingById(id: string): Promise<IMeeting> {
    try {
      this.logger.info("Fetching meeting by ID", { meetingId: id });
      const meeting = await this.meetingRepository.findById(id);
      if (!meeting) {
        this.logger.warn("Meeting not found", { meetingId: id });
        throw new CustomError("Meeting not found", 404);
      }

      // Enrich meeting details with the list of officers who have checked in.
      const checkedInAttendances =
        await this.attendanceRepository.findCheckedInOfficersByMeeting(id);

      const expectedIds = (meeting.expectedAttendees ?? []).map(String);
      const officerIds = Array.from(
        new Set([
          ...checkedInAttendances.map((a: any) => String(a.userId)),
          ...expectedIds,
        ]),
      );

      // Include retired officers so past meetings still show who attended.
      const officers = officerIds.length
        ? await this.officerRepository.find({
            _id: { $in: officerIds } as any,
          } as any)
        : [];

      const officersById = new Map(
        (officers as any[]).map((o) => [String(o._id), o]),
      );

      const checkedInOfficers = checkedInAttendances
        .map((attendance: any) => {
          const officer = officersById.get(String(attendance.userId));
          if (!officer) return null;
          return {
            id: officer.id ?? String(officer._id),
            name: `${officer.firstName ?? ""} ${officer.lastName ?? ""}`.trim(),
            email: officer.email,
          };
        })
        .filter(Boolean);

      this.logger.info("Meeting fetched successfully", {
        meetingId: id,
        checkedInOfficers: checkedInOfficers.length,
      });

      // Name details for every expected attendee (incl. retired officers),
      // so rosters of past meetings can show names, not IDs.
      const expectedOfficers = expectedIds
        .map((id) => officersById.get(id))
        .filter(Boolean)
        .map((officer: any) => ({
          id: String(officer._id),
          firstName: officer.firstName,
          lastName: officer.lastName,
          email: officer.email,
          position: officer.position,
          dila: officer.dila,
          uniqueCode: officer.uniqueCode,
          isRetired: !!officer.isDeleted,
        }));

      return {
        ...(meeting.toObject ? meeting.toObject() : (meeting as any)),
        checkedInOfficers,
        totalCheckedIn: checkedInOfficers.length,
        expectedOfficers,
      } as any;
    } catch (error: any) {
      this.logger.error("Failed to fetch meeting", error.stack, {
        meetingId: id,
        error: error.message,
      });
      throw error;
    }
  }

  async getUpcomingMeetings(): Promise<IMeeting[]> {
    try {
      this.logger.info("Fetching upcoming meetings");
      const meetings = await this.meetingRepository.findUpcomingMeetings();
      this.logger.info("Upcoming meetings fetched successfully", {
        count: meetings.length,
      });
      return meetings;
    } catch (error: any) {
      this.logger.error("Failed to fetch upcoming meetings", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  async updateMeeting(
    id: string,
    updateData: Partial<IMeeting>,
  ): Promise<IMeeting> {
    try {
      this.logger.info("Updating meeting", { meetingId: id, updateData });
      if (updateData.status !== undefined) {
        updateData = { ...updateData, status: normalizeStatus(updateData.status) };
      }
      const meeting = await this.meetingRepository.update(id, updateData);
      if (!meeting) {
        this.logger.warn("Meeting not found for update", { meetingId: id });
        throw new CustomError("Meeting not found", 404);
      }
      this.logger.info("Meeting updated successfully", { meetingId: id });
      return meeting;
    } catch (error: any) {
      this.logger.error("Failed to update meeting", error.stack, {
        meetingId: id,
        error: error.message,
      });
      throw error;
    }
  }

  async deleteMeeting(id: string): Promise<void> {
    try {
      this.logger.info("Deleting meeting", { meetingId: id });
      const result = await this.meetingRepository.delete(id);
      if (!result) {
        this.logger.warn("Meeting not found for deletion", { meetingId: id });
        throw new CustomError("Meeting not found", 404);
      }
      this.logger.info("Meeting deleted successfully", { meetingId: id });
    } catch (error: any) {
      this.logger.error("Failed to delete meeting", error.stack, {
        meetingId: id,
        error: error.message,
      });
      throw error;
    }
  }

  async updateMeetingStatus(
    id: string,
    status: MeetingStatus,
  ): Promise<IMeeting> {
    try {
      this.logger.info("Updating meeting status", { meetingId: id, status });
      const meeting = await this.meetingRepository.updateStatus(
        id,
        normalizeStatus(status),
      );
      if (!meeting) {
        this.logger.warn("Meeting not found for status update", {
          meetingId: id,
        });
        throw new CustomError("Meeting not found", 404);
      }
      this.logger.info("Meeting status updated successfully", {
        meetingId: id,
      });
      return meeting;
    } catch (error: any) {
      this.logger.error("Failed to update meeting status", error.stack, {
        meetingId: id,
        error: error.message,
      });
      throw error;
    }
  }

  async addExpectedAttendees(
    meetingId: string,
    officerIds: string[],
  ): Promise<IMeeting> {
    try {
      this.logger.info("Adding expected attendees to meeting", {
        meetingId,
        officerIds,
      });
      const meeting = await this.meetingRepository.addExpectedAttendees(
        meetingId,
        officerIds,
      );
      if (!meeting) {
        this.logger.warn("Meeting not found while adding attendees", {
          meetingId,
        });
        throw new CustomError("Meeting not found", 404);
      }
      this.logger.info("Expected attendees added successfully", { meetingId });
      return meeting;
    } catch (error: any) {
      this.logger.error("Failed to add expected attendees", error.stack, {
        meetingId,
        error: error.message,
      });
      throw error;
    }
  }

  /**
   * Calendar day of the next monthly Ilaqa meeting (second Saturday of the
   * month) in the app timezone. Today counts, so on the meeting day itself
   * this still returns today.
   */
  nextMonthlyMeetingDay(from: Date = new Date()): {
    year: number;
    month: number;
    day: number;
  } {
    const today = zonedParts(from);
    let { year, month } = today;
    let day = secondSaturdayDay(year, month);

    if (today.day > day) {
      month += 1;
      if (month > 11) {
        month = 0;
        year += 1;
      }
      day = secondSaturdayDay(year, month);
    }

    return { year, month, day };
  }

  monthlyMeetingTitle(year: number, month: number): string {
    const label = formatZoned(zonedDateTime(year, month, 15), {
      month: "long",
      year: "numeric",
    });
    return `Monthly Ilaqa Meeting - ${label}`;
  }

  /**
   * Makes sure the next monthly meeting exists, creating it if needed.
   * Idempotent: a meeting already on that day, or one with the monthly title
   * in any status (so a cancelled meeting is not recreated), counts as
   * existing.
   */
  async ensureMonthlyMeeting(
    organizerId?: string,
    from: Date = new Date(),
  ): Promise<{ meeting: IMeeting; created: boolean }> {
    const { year, month, day } = this.nextMonthlyMeetingDay(from);
    const dayStart = zonedDateTime(year, month, day);
    const dayEnd = zonedDateTime(year, month, day + 1);
    const title = this.monthlyMeetingTitle(year, month);

    const existing = await this.meetingRepository.findOne({
      isDeleted: { $ne: true },
      $or: [{ date: { $gte: dayStart, $lt: dayEnd } }, { title }],
    } as any);

    if (existing) {
      this.logger.info("Monthly meeting already exists", {
        meetingId: existing._id,
        date: dayStart,
      });
      return { meeting: existing, created: false };
    }

    const organizer = organizerId || (await this.findDefaultOrganizerId());
    if (!organizer) {
      throw new CustomError(
        "Cannot create monthly meeting - no admin officer found",
        400,
      );
    }

    const { DEFAULT_START_TIME, DEFAULT_END_TIME, DEFAULT_LOCATION } =
      environmentConfig.MEETINGS;
    const start = parseClock(DEFAULT_START_TIME, { hour: 18, minute: 0 });
    const end = parseClock(DEFAULT_END_TIME, { hour: 20, minute: 0 });
    const members = await this.officerRepository.findMeetingMembers();

    const meeting = await this.createMeeting({
      title,
      description:
        "Monthly Ilaqa meeting held on the second Saturday of the month",
      date: dayStart,
      startTime: zonedDateTime(year, month, day, start.hour, start.minute),
      endTime: zonedDateTime(year, month, day, end.hour, end.minute),
      location: DEFAULT_LOCATION,
      organizer,
      expectedAttendees: members.map((m) => String(m._id)),
    });

    this.logger.info("Monthly meeting created", {
      meetingId: meeting._id,
      date: dayStart,
      expectedAttendees: members.length,
    });

    return { meeting, created: true };
  }

  async createMonthlyMeeting(organizerId: string): Promise<IMeeting> {
    try {
      const { meeting } = await this.ensureMonthlyMeeting(organizerId);
      return meeting;
    } catch (error: any) {
      this.logger.error("Failed to create monthly meeting", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  // Attendance is a Tajneed responsibility, so the Nazim Tajneed organises
  // auto-created meetings; any other admin officer is the fallback.
  private async findDefaultOrganizerId(): Promise<string | null> {
    const admins = await this.officerRepository.find({
      isAdmin: true,
      isDeleted: false,
    } as any);
    const tajneed = admins.find(
      (o) => /tajn(ee|i)d/i.test(o.position) && !/^naib/i.test(o.position),
    );
    const chosen = tajneed ?? admins[0];
    return chosen ? String(chosen._id) : null;
  }
}
