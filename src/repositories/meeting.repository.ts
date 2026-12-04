import { MeetingStatus } from "../enums";
import { IMeeting } from "../interfaces";
import { Meeting } from "../models/meeting.model";
import { BaseRepository } from "./base/BaseRepository";

export class MeetingRepository extends BaseRepository<IMeeting> {
  constructor() {
    super(Meeting);
  }

  // A meeting stays "upcoming" until it has ended, so today's meeting is
  // still listed while it is in progress.
  async findUpcomingMeetings(): Promise<IMeeting[]> {
    const now = new Date();
    return await this.model
      .find({
        $or: [{ endTime: { $gte: now } }, { date: { $gte: now } }],
        status: { $nin: [MeetingStatus.CANCELLED, MeetingStatus.COMPLETED] },
        isDeleted: { $ne: true },
      })
      .sort({ date: 1 });
  }

  async addExpectedAttendees(
    meetingId: string,
    officerIds: string[]
  ): Promise<IMeeting | null> {
    return await this.model.findOneAndUpdate(
      { _id: meetingId, isDeleted: false },
      { $addToSet: { expectedAttendees: { $each: officerIds } } },
      { new: true }
    );
  }

  async updateStatus(
    meetingId: string,
    status: MeetingStatus
  ): Promise<IMeeting | null> {
    return await this.model.findOneAndUpdate(
      { _id: meetingId, isDeleted: false },
      { $set: { status } },
      { new: true }
    );
  }
}
