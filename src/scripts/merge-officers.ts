/**
 * Merge a duplicate officer record into the person's original record.
 *
 * Use when the same person ended up with two records, e.g. the Amila
 * migration retired their old record and created a new one because their
 * name or Dila changed. The ORIGINAL record (with the attendance history) is
 * kept and takes over the duplicate's current role, code, Dila and offices;
 * the duplicate is retired.
 *
 *   npm run merge:officers -- --original RETIRED-2026-MKA-OYO-030 --duplicate MKA-OYO-064
 *   npm run merge:officers -- --original ... --duplicate ... --apply
 *
 * Records can be given by attendance code (current or RETIRED-...) or id.
 */
import mongoose from "mongoose";
import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

import { Officer } from "../models/officer.model";
import { Office } from "../models/office.model";
import { Meeting } from "../models/meeting.model";
import { Attendance } from "../models/attendance.model";
import { IOfficer } from "../interfaces";
import { AttendanceStatus } from "../enums";

const APPLY = process.argv.includes("--apply");
const PLACEHOLDER_DOMAIN =
  process.env.PLACEHOLDER_EMAIL_DOMAIN || "mkaoyoilaqa.org";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function findOfficer(ref: string): Promise<IOfficer | null> {
  if (mongoose.isValidObjectId(ref)) {
    const byId = await Officer.findById(ref).exec();
    if (byId) return byId;
  }
  return Officer.findOne({ uniqueCode: ref.trim().toUpperCase() }).exec();
}

const describe = (o: IOfficer) =>
  `${o.firstName} ${o.lastName} | ${o.position} | ${o.dila} | ${o.uniqueCode ?? "no code"} | ${o.isDeleted ? "retired" : "active"} | ${o._id}`;

const isPlaceholderEmail = (email?: string) =>
  !email || email.toLowerCase().endsWith(`@${PLACEHOLDER_DOMAIN}`);
const isPlaceholderPhone = (phone?: string) => !phone || !/[1-9]/.test(phone);

async function main() {
  const originalRef = arg("original");
  const duplicateRef = arg("duplicate");
  if (!originalRef || !duplicateRef) {
    throw new Error("Usage: --original <code|id> --duplicate <code|id> [--apply]");
  }
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) throw new Error("MONGODB_URI environment variable is not set");

  console.log(APPLY ? "MODE: APPLY" : "MODE: DRY RUN (nothing will be written)");
  await mongoose.connect(mongoUri);

  const original = await findOfficer(originalRef);
  const duplicate = await findOfficer(duplicateRef);
  if (!original) throw new Error(`Original not found: ${originalRef}`);
  if (!duplicate) throw new Error(`Duplicate not found: ${duplicateRef}`);
  if (String(original._id) === String(duplicate._id)) {
    throw new Error("Original and duplicate are the same record");
  }

  const originalId = String(original._id);
  const duplicateId = String(duplicate._id);

  const [dupAttendance, origAttendance, meetings, offices] = await Promise.all([
    Attendance.find({ userId: duplicateId, isDeleted: false }).exec(),
    Attendance.find({ userId: originalId, isDeleted: false }).exec(),
    Meeting.countDocuments({ expectedAttendees: duplicate._id }),
    Office.find({ officers: duplicate._id }).exec(),
  ]);
  const origByMeeting = new Map(origAttendance.map((a) => [a.meetingId, a]));

  const takeEmail =
    isPlaceholderEmail(original.email) && !isPlaceholderEmail(duplicate.email);
  const takePhone =
    isPlaceholderPhone(original.phoneNumber) &&
    !isPlaceholderPhone(duplicate.phoneNumber);

  console.log(`\nKeep (original):   ${describe(original)}`);
  console.log(`Merge (duplicate): ${describe(duplicate)}`);
  console.log(`\nOriginal takes over: name "${duplicate.firstName} ${duplicate.lastName}", ${duplicate.position}, ${duplicate.dila}, code ${duplicate.uniqueCode}`);
  console.log(`Contact details: ${takeEmail ? "email from duplicate" : "keeps own email"}, ${takePhone ? "phone from duplicate" : "keeps own phone"}`);
  console.log(`Attendance history kept: ${origAttendance.length} record(s); moving ${dupAttendance.length} from duplicate`);
  console.log(`Meetings expecting the duplicate: ${meetings}; offices listing it: ${offices.map((o) => o.name).join(", ") || "none"}`);

  if (!APPLY) {
    console.log("\nDry run complete. Re-run with --apply to merge.");
    return;
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const opts = { session };

      // Attendance: move the duplicate's records; where both have a record
      // for the same meeting, keep the better one on the original.
      for (const record of dupAttendance) {
        const existing = origByMeeting.get(record.meetingId);
        if (!existing) {
          await Attendance.updateOne({ _id: record._id }, { $set: { userId: originalId } }, opts);
          continue;
        }
        const dupAttended = [AttendanceStatus.PRESENT, AttendanceStatus.LATE].includes(record.status);
        if (dupAttended && existing.status === AttendanceStatus.ABSENT) {
          await Attendance.updateOne(
            { _id: existing._id },
            { $set: { status: record.status, checkInTime: record.checkInTime, attendanceType: record.attendanceType } },
            opts
          );
        }
        await Attendance.updateOne({ _id: record._id }, { $set: { isDeleted: true } }, opts);
      }

      // Expected attendee lists and office membership point at the original.
      await Meeting.updateMany(
        { expectedAttendees: duplicate._id },
        { $addToSet: { expectedAttendees: original._id } },
        opts
      );
      await Meeting.updateMany(
        { expectedAttendees: duplicate._id },
        { $pull: { expectedAttendees: duplicate._id } },
        opts
      );
      await Office.updateMany({ officers: duplicate._id }, { $addToSet: { officers: original._id } }, opts);
      await Office.updateMany({ officers: duplicate._id }, { $pull: { officers: duplicate._id } }, opts);
      await Office.updateMany({}, [{ $set: { totalOfficers: { $size: "$officers" } } }], opts);

      // Retire the duplicate first so its code (and email) are free.
      await Officer.updateOne(
        { _id: duplicate._id },
        {
          $set: {
            isDeleted: true,
            tenureEnd: new Date(),
            ...(takeEmail ? { email: `merged-${duplicateId}@${PLACEHOLDER_DOMAIN}` } : {}),
          },
          $unset: { uniqueCode: 1 },
        },
        opts
      );

      await Officer.updateOne(
        { _id: original._id },
        {
          $set: {
            firstName: duplicate.firstName,
            lastName: duplicate.lastName,
            position: duplicate.position,
            positionType: duplicate.positionType,
            dila: duplicate.dila,
            offices: duplicate.offices,
            isAdmin: duplicate.isAdmin,
            isMulk: !!duplicate.isMulk,
            userType: duplicate.userType,
            tenureStart: duplicate.tenureStart,
            uniqueCode: duplicate.uniqueCode,
            isDeleted: false,
            ...(takeEmail ? { email: duplicate.email } : {}),
            ...(takePhone ? { phoneNumber: duplicate.phoneNumber } : {}),
          },
          $unset: { tenureEnd: 1 },
        },
        opts
      );
    });
  } finally {
    await session.endSession();
  }

  const merged = await Officer.findById(original._id).exec();
  console.log(`\nMerged. Active record: ${describe(merged!)}`);
}

main()
  .catch((error) => {
    console.error("Merge failed:", error.message ?? error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
