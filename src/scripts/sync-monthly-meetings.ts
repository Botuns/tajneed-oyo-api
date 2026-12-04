/**
 * Moves upcoming monthly Ilaqa meetings to the configured meeting time
 * (MEETING_DEFAULT_START_TIME / MEETING_DEFAULT_END_TIME, Lagos time),
 * keeping each meeting's date. Use after changing the default time.
 *
 *   npm run meetings:sync              dry run
 *   npm run meetings:sync -- --apply   apply
 */
import mongoose from "mongoose";
import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

import { Meeting } from "../models/meeting.model";
import { MeetingStatus } from "../enums";
import { environmentConfig } from "../configs/environment";
import { formatZoned, parseClock, zonedDateTime, zonedParts } from "../utils/time";

const APPLY = process.argv.includes("--apply");

async function main() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) throw new Error("MONGODB_URI environment variable is not set");

  const { DEFAULT_START_TIME, DEFAULT_END_TIME } = environmentConfig.MEETINGS;
  const start = parseClock(DEFAULT_START_TIME, { hour: 18, minute: 0 });
  const end = parseClock(DEFAULT_END_TIME, { hour: 20, minute: 0 });

  console.log(APPLY ? "MODE: APPLY" : "MODE: DRY RUN (nothing will be written)");
  console.log(`Monthly meeting time: ${DEFAULT_START_TIME}-${DEFAULT_END_TIME} (${environmentConfig.MEETINGS.TIMEZONE})`);
  await mongoose.connect(mongoUri);

  const meetings = await Meeting.find({
    title: /^Monthly Ilaqa Meeting/,
    isDeleted: { $ne: true },
    status: { $in: [MeetingStatus.SCHEDULED, MeetingStatus.IN_PROGRESS] },
    endTime: { $gte: new Date() },
  })
    .sort({ date: 1 })
    .exec();

  const fmt = (d: Date) =>
    formatZoned(d, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

  let changed = 0;
  for (const meeting of meetings) {
    const day = zonedParts(new Date(meeting.date));
    const startTime = zonedDateTime(day.year, day.month, day.day, start.hour, start.minute);
    const endTime = zonedDateTime(day.year, day.month, day.day, end.hour, end.minute);
    const same =
      meeting.startTime.getTime() === startTime.getTime() &&
      meeting.endTime.getTime() === endTime.getTime();

    console.log(
      `  ${meeting.title}: ${fmt(meeting.startTime)} -> ${same ? "unchanged" : `${fmt(startTime)} to ${formatZoned(endTime, { hour: "numeric", minute: "2-digit", hour12: true })}`}`
    );
    if (same) continue;
    changed++;
    if (APPLY) {
      await Meeting.updateOne({ _id: meeting._id }, { $set: { startTime, endTime } });
    }
  }

  console.log(
    APPLY
      ? `\n${changed} meeting(s) updated.`
      : `\n${changed} meeting(s) would change. Re-run with --apply.`
  );
}

main()
  .catch((error) => {
    console.error("Sync failed:", error.message ?? error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
