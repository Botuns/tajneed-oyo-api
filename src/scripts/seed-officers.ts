/**
 * New-imarah Amila migration. Safe replacement for the old wipe-and-reseed,
 * which deleted every officer (including mulk members and Dila Qaids) and
 * orphaned all past attendance.
 *
 *   npm run seed:officers               dry run: prints the plan, writes nothing
 *   npm run seed:officers -- --apply    applies it (in a transaction)
 *
 * Steps:
 *  1. Officers on the new list who match an active Amila officer by name
 *     (word order and "Abdul"/"Abdus" spacing ignored, or their `formerly`
 *     spelling in data/amila.ts) are updated in place, so their record,
 *     contact details and attendance history carry over.
 *  2. Everyone else on the list is created.
 *  3. Previous Amila officers not on the list are retired: soft-deleted,
 *     tenure ended the day before the imarah, and their code renamed to
 *     RETIRED-<year>-<code>. Their attendance history is kept.
 *  4. Codes are reissued as MKA-OYO-<S/N on the list>. A mulk member or Dila
 *     Qaid already holding one of those codes gets the next free code.
 *  5. Each office's officer list is rebuilt from the officers' office links.
 *  6. Upcoming meetings that listed the old Amila as expected attendees get
 *     the new Amila instead; auto-created monthly meetings saved with the old
 *     date bug (23:59:59, shown as the next day) are corrected.
 *  7. The next monthly meeting (second Saturday) is created if missing.
 *
 * Mulk members and Dila Qaids are never retired.
 */
import mongoose from "mongoose";
import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

import { Officer } from "../models/officer.model";
import { Office } from "../models/office.model";
import { Meeting } from "../models/meeting.model";
import { IOfficer } from "../interfaces";
import {
  isDilaQaidPosition,
  MeetingStatus,
  PositionType,
  UserType,
} from "../enums";
import {
  formatOfficerCode,
  officerCodeSequence,
} from "../repositories/officer.repository";
import { MeetingService } from "../services/meeting.service";
import {
  formatZoned,
  parseZonedDate,
  startOfZonedDay,
  zonedDateTime,
  zonedParts,
} from "../utils/time";
import { AMILA, AmilaEntry, IMARAH } from "./data/amila";

const APPLY = process.argv.includes("--apply");
const PLACEHOLDER_DOMAIN =
  process.env.PLACEHOLDER_EMAIL_DOMAIN || "mkaoyoilaqa.org";

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

const TITLE =
  /^(bro\.?|sis\.?|miss\.?|missionary|mulvi|maulvi|hafidh\.?|hafiz\.?|dr\.?|alhaji|imam)\s+/i;

function stripTitles(name: string): string {
  let s = name.trim();
  while (TITLE.test(s)) s = s.replace(TITLE, "");
  return s.trim();
}

function splitName(fullName: string): { firstName: string; lastName: string } {
  const parts = stripTitles(fullName).split(/\s+/);
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") || "-" };
}

/**
 * Order-insensitive key that treats "Abdul Azeez", "Abdulazeez" and
 * "Abdus Salam" / "Abdusalam" / "Abdulsalam" as the same name.
 */
function nameKey(fullName: string): string {
  const tokens = stripTitles(fullName)
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  const merged: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (/^abd(u[lrs]?)?$/.test(tokens[i]) && i + 1 < tokens.length) {
      merged.push(tokens[i] + tokens[++i]);
    } else {
      merged.push(tokens[i]);
    }
  }

  return merged
    .map((t) => {
      const m = /^abd(u?l?)(.+)$/.exec(t);
      return m ? `abd:${m[2].replace(/^(.)\1/, "$1")}` : t;
    })
    .sort()
    .join(" ");
}

// ---------------------------------------------------------------------------
// Positions and offices
// ---------------------------------------------------------------------------

function positionTypeFor(position: string): PositionType {
  const p = position.toUpperCase();
  if (/STATE QAID|MUTAMAD|MUT'AMAD|MUAVIN QAID/.test(p)) {
    return PositionType.EXECUTIVE;
  }
  if (p.startsWith("NAIB")) return PositionType.ASSISTANT;
  if (p.startsWith("NAZIM")) return PositionType.HEAD;
  // Muhasib, Murabbi Atfal, NYCN, MGQs, CAREC
  return PositionType.SPECIAL;
}

// Office email for a position, checked in order (first match wins). Offices
// are created by seed-offices.ts; run it first if a position is unlinked.
const OFFICE_RULES: Array<[RegExp, string]> = [
  [/waqfu jaidid|waqf-?e-?jadid/i, "waqfejadid@mkaoyoilaqa.org"],
  [/waqfu nau|waqf-?e-?nau/i, "waqfenau@mkaoyoilaqa.org"],
  [/nycn/i, "nycn@mkaoyoilaqa.org"],
  [/mgqs?/i, "mgqs@mkaoyoilaqa.org"],
  [/carec/i, "carec@mkaoyoilaqa.org"],
  [/^state qaid$/i, "oyoilaqaqaid@gmail.com"],
  [/naib state qaid \(admin/i, "nsqaoyoilaqa@gmail.com"],
  [/mutamad|mut'amad|muavin qaid/i, "mkaoyoilaqa@gmail.com"],
  [/khidmat/i, "khidmatekhalqoyoilaqa@gmail.com"],
  [/tarbiy/i, "tarbiyyaoyoilaqa@gmail.com"],
  [/taleem|ta'?lim/i, "talimoyoilaqa@gmail.com"],
  [/atfal/i, "atfaloyoilaqa@gmail.com"],
  [/tajneed|tajnid/i, "tajnidoyoilaqa@gmail.com"],
  [/san'?at/i, "sanatotijaratoyoilaqa@gmail.com"],
  [/umumi|umoomi/i, "umoomioyoilaqa@gmail.com"],
  [/umur.?(e )?talab/i, "omooretalabaoyoilaqa@gmail.com"],
  [/nau mubai|nao mubain/i, "naomubainoyoilaqa@gmail.com"],
  [/wakariamo|waqar/i, "waqareammaloyoilaqa@gmail.com"],
  [/tabligh/i, "tablighoyoilaqa@gmail.com"],
  [/muhasib/i, "muhasiboyoilaqa@gmail.com"],
  [/tahri[qk]/i, "tahrikejadidoyoilaqa@gmail.com"],
  [/maal/i, "maaloyoilaqa@gmail.com"],
  [/isha'?at \(audio/i, "samiawabasiraoyoilaqa@gmail.com"],
  [/isha'?at/i, "ishaatoyoilaqa@gmail.com"],
  [/sehat|sihat/i, "sihatejismanioyoilaqa@gmail.com"],
];
// The two Naib State Qaid (Special Duties) take SD1 then SD2.
const SPECIAL_DUTIES_OFFICES = [
  "naibstateqaidsd1@gmail.com",
  "naibstateqaidsd2@gmail.com",
];

function officeEmailsFor(entry: AmilaEntry, specialDutiesIndex: number): string[] {
  if (/naib state qaid \(special/i.test(entry.position)) {
    const email = SPECIAL_DUTIES_OFFICES[specialDutiesIndex];
    return email ? [email] : [];
  }
  const rule = OFFICE_RULES.find(([pattern]) => pattern.test(entry.position));
  return rule ? [rule[1]] : [];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const fullName = (o: Pick<IOfficer, "firstName" | "lastName">) =>
  `${o.firstName} ${o.lastName}`.trim();

const isDilaQaid = (o: IOfficer) => isDilaQaidPosition(o.position);

function emailFor(firstName: string, lastName: string, taken: Set<string>) {
  const part = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "") || "x";
  const base = `${part(firstName)}.${part(lastName)}`;
  for (let n = 1; ; n++) {
    const email = `${base}${n === 1 ? "" : n}@${PLACEHOLDER_DOMAIN}`;
    if (!taken.has(email)) {
      taken.add(email);
      return email;
    }
  }
}

// Monthly meetings created by the old scheduler saved `date` as 23:59:59.999
// on the meeting day (server clock), which shows as the next day in Lagos.
function buggyMonthlyDate(date: Date): { utcClock: boolean } | null {
  const tail =
    date.getUTCMinutes() === 59 &&
    date.getUTCSeconds() === 59 &&
    date.getUTCMilliseconds() === 999;
  if (!tail) return null;
  if (date.getUTCHours() === 23) return { utcClock: true };
  if (zonedParts(date).hour === 23) return { utcClock: false };
  return null;
}

async function inTransaction(
  work: (session?: mongoose.ClientSession) => Promise<void>
) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(() => work(session));
  } catch (error: any) {
    if (/replica set|Transaction numbers/i.test(error?.message ?? "")) {
      console.warn("Transactions unsupported here; applying without one.");
      await work(undefined);
    } else {
      throw error;
    }
  } finally {
    await session.endSession();
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) throw new Error("MONGODB_URI environment variable is not set");

  console.log(APPLY ? "MODE: APPLY" : "MODE: DRY RUN (nothing will be written)");
  console.log(`Imarah ${IMARAH.label}, starting ${IMARAH.startDate}`);
  await mongoose.connect(mongoUri);

  const imarahStart = parseZonedDate(IMARAH.startDate);
  const tenureEndOfPrevious = new Date(imarahStart.getTime() - 1);
  const retiredPrefix = `RETIRED-${zonedParts(imarahStart).year}-`;

  const allOfficers = await Officer.find({}).exec();
  const active = allOfficers.filter((o) => !o.isDeleted);
  const activeAmila = active.filter((o) => !o.isMulk && !isDilaQaid(o));
  const activeDilaQaids = active.filter((o) => !o.isMulk && isDilaQaid(o));
  const activeMulk = active.filter((o) => o.isMulk);

  // 1-2. Match returning officers by name. Dila Qaids are candidates too (a
  // Dila Qaid appointed to the Amila keeps their record), mulk members not.
  const byKey = new Map<string, IOfficer[]>();
  for (const o of [...activeAmila, ...activeDilaQaids]) {
    const key = nameKey(fullName(o));
    byKey.set(key, [...(byKey.get(key) ?? []), o]);
  }
  const claimed = new Set<string>();
  const plan = AMILA.map((entry) => {
    const findUnique = (name?: string) => {
      if (!name) return undefined;
      const candidates = (byKey.get(nameKey(name)) ?? []).filter(
        (o) => !claimed.has(String(o._id))
      );
      return candidates.length === 1 ? candidates[0] : undefined;
    };
    const match = findUnique(entry.name) ?? findUnique(entry.formerly);
    if (match) claimed.add(String(match._id));
    return { entry, match, code: formatOfficerCode(entry.sn) };
  });

  // 3. Previous Amila not on the new list. Dila Qaids are never retired.
  const retiring = activeAmila.filter((o) => !claimed.has(String(o._id)));
  const retiringIds = new Set(retiring.map((o) => String(o._id)));
  // Active records this migration leaves in place (mulk + other Dila Qaids).
  const activeOthers = active.filter(
    (o) => !claimed.has(String(o._id)) && !retiringIds.has(String(o._id))
  );

  // 4. Code conflicts with the S/N codes.
  const targetCodes = new Set(plan.map((p) => p.code));
  const conflictingOthers = activeOthers.filter((o) => targetCodes.has(o.uniqueCode));
  const retiredHoldingTargets = allOfficers.filter(
    (o) => o.isDeleted && targetCodes.has(o.uniqueCode)
  );
  const reservedSeqs = new Set<number>(plan.map((p) => p.entry.sn));
  for (const o of activeOthers) {
    if (conflictingOthers.includes(o)) continue;
    const seq = officerCodeSequence(o.uniqueCode);
    if (seq) reservedSeqs.add(seq);
  }
  let nextSeq = Math.max(0, ...reservedSeqs) + 1;
  const reassigned = conflictingOthers.map((o) => {
    while (reservedSeqs.has(nextSeq)) nextSeq++;
    reservedSeqs.add(nextSeq);
    return { officer: o, from: o.uniqueCode, to: formatOfficerCode(nextSeq) };
  });

  // Offices
  const offices = await Office.find({ isDeleted: { $ne: true } }).exec();
  const officeIdByEmail = new Map(offices.map((o) => [o.email, String(o._id)]));
  const unlinkedPositions = new Set<string>();
  let specialDutiesIndex = 0;
  const officeIdsByEntry = new Map<number, string[]>();
  for (const { entry } of plan) {
    const emails = officeEmailsFor(entry, specialDutiesIndex);
    if (/naib state qaid \(special/i.test(entry.position)) specialDutiesIndex++;
    const ids = emails
      .map((email) => officeIdByEmail.get(email))
      .filter((id): id is string => Boolean(id));
    if (ids.length === 0) unlinkedPositions.add(entry.position);
    officeIdsByEntry.set(entry.sn, ids);
  }

  // Meetings
  const todayStart = startOfZonedDay();
  const upcoming = await Meeting.find({
    isDeleted: { $ne: true },
    status: { $nin: [MeetingStatus.CANCELLED, MeetingStatus.COMPLETED] },
    $or: [{ date: { $gte: todayStart } }, { endTime: { $gte: new Date() } }],
  })
    .sort({ date: 1 })
    .exec();
  const meetingsToRefresh = upcoming.filter((m) =>
    (m.expectedAttendees ?? []).some((id) => retiringIds.has(String(id)))
  );
  const meetingsToFixDate = upcoming
    .filter((m) => /^Monthly Ilaqa Meeting/.test(m.title))
    .map((m) => ({ meeting: m, bug: buggyMonthlyDate(new Date(m.date)) }))
    .filter((x) => x.bug !== null);

  // ---- Report --------------------------------------------------------------
  const created = plan.filter((p) => !p.match);
  const updated = plan.filter((p) => p.match);
  console.log(`\nDatabase: ${allOfficers.length} officer records; active: ${activeAmila.length} Amila, ${activeDilaQaids.length} Dila Qaids, ${activeMulk.length} mulk`);
  console.log(`New list: ${plan.length} officers -> ${updated.length} returning (updated in place), ${created.length} new`);

  console.log(`\nReturning officers (${updated.length}):`);
  for (const p of updated) {
    console.log(
      `  ${p.code}  ${p.entry.name.padEnd(30)} <- ${fullName(p.match!)} (was ${p.match!.position}, ${p.match!.uniqueCode ?? "no code"})`
    );
  }
  console.log(`\nNew officers (${created.length}):`);
  for (const p of created) {
    console.log(`  ${p.code}  ${p.entry.name.padEnd(30)} ${p.entry.position}`);
  }
  console.log(`\nRetiring (${retiring.length}) - soft-deleted, history kept:`);
  for (const o of retiring) {
    console.log(`  ${(o.uniqueCode ?? "-").padEnd(12)} ${fullName(o).padEnd(30)} ${o.position}`);
  }
  const keptDilaQaids = activeOthers.filter(isDilaQaid);
  console.log(`\nDila Qaids kept (${keptDilaQaids.length}):`);
  for (const o of keptDilaQaids) {
    console.log(`  ${(o.uniqueCode ?? "-").padEnd(12)} ${fullName(o).padEnd(30)} ${o.dila}`);
  }
  if (reassigned.length) {
    console.log(`\nMulk/Dila Qaid codes moved off the S/N range (${reassigned.length}) - give them their new code:`);
    for (const r of reassigned) {
      console.log(`  ${r.from} -> ${r.to}  ${fullName(r.officer)} (${r.officer.isMulk ? "mulk" : "Dila Qaid"})`);
    }
  }
  if (retiredHoldingTargets.length) {
    console.log(`\nPreviously retired records whose codes are freed: ${retiredHoldingTargets.length}`);
  }
  if (unlinkedPositions.size) {
    console.log(`\nPositions with no matching office (left unlinked): ${[...unlinkedPositions].join(", ")}`);
  }
  console.log(`\nUpcoming meetings: ${upcoming.length}`);
  const dayLabel = (d: Date) =>
    formatZoned(d, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  for (const m of upcoming) {
    const fix = meetingsToFixDate.find((x) => x.meeting === m);
    const notes = [
      meetingsToRefresh.includes(m) && "expected attendees -> new Amila",
      fix &&
        `date currently shows as ${dayLabel(m.date)} (old scheduler bug); will be corrected to ${dayLabel(
          (() => {
            const d = new Date(m.date);
            const day = fix.bug!.utcClock
              ? { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate() }
              : zonedParts(d);
            return zonedDateTime(day.year, day.month, day.day);
          })()
        )}`,
    ].filter(Boolean);
    console.log(`  ${dayLabel(m.date)}  ${m.title} [${m.status}] ${notes.length ? `-> ${notes.join("; ")}` : ""}`);
  }

  const meetingService = new MeetingService();
  const next = meetingService.nextMonthlyMeetingDay();
  console.log(
    `\nNext monthly meeting (2nd Saturday): ${formatZoned(zonedDateTime(next.year, next.month, next.day), { weekday: "long", day: "numeric", month: "long", year: "numeric" })}`
  );

  if (!APPLY) {
    console.log("\nDry run complete. Re-run with --apply to make these changes.");
    return;
  }

  // ---- Apply ---------------------------------------------------------------
  const takenEmails = new Set(allOfficers.map((o) => o.email));

  await inTransaction(async (session) => {
    const opts = session ? { session } : {};

    // Free codes first (uniqueCode is a unique index).
    for (const o of [...retiring, ...retiredHoldingTargets]) {
      await Officer.updateOne(
        { _id: o._id },
        {
          $set: {
            isDeleted: true,
            uniqueCode: o.uniqueCode?.startsWith("RETIRED-")
              ? o.uniqueCode
              : `${retiredPrefix}${o.uniqueCode ?? String(o._id)}`,
            ...(retiringIds.has(String(o._id))
              ? { tenureEnd: tenureEndOfPrevious }
              : {}),
          },
        },
        opts
      );
    }
    const unsetIds = [
      ...updated.map((p) => p.match!._id),
      ...reassigned.map((r) => r.officer._id),
    ];
    if (unsetIds.length) {
      await Officer.updateMany(
        { _id: { $in: unsetIds } },
        { $unset: { uniqueCode: 1 } },
        opts
      );
    }

    // Returning officers: new role and the official list's spelling, same
    // record and history. Contact details are left alone in case real ones
    // were captured.
    for (const p of updated) {
      const positionType = positionTypeFor(p.entry.position);
      const { firstName, lastName } = splitName(p.entry.name);
      await Officer.updateOne(
        { _id: p.match!._id },
        {
          $set: {
            firstName,
            lastName,
            position: p.entry.position,
            positionType,
            dila: p.entry.dila,
            offices: officeIdsByEntry.get(p.entry.sn) ?? [],
            isAdmin:
              positionType === PositionType.EXECUTIVE ||
              positionType === PositionType.HEAD,
            tenureStart: imarahStart,
            uniqueCode: p.code,
            userType: UserType.OFFICER,
            isDeleted: false,
          },
          $unset: { tenureEnd: 1 },
        },
        opts
      );
    }

    // New officers.
    if (created.length) {
      await Officer.insertMany(
        created.map((p) => {
          const { firstName, lastName } = splitName(p.entry.name);
          const positionType = positionTypeFor(p.entry.position);
          return {
            firstName,
            lastName,
            email: emailFor(firstName, lastName, takenEmails),
            phoneNumber: "000-000-0000",
            position: p.entry.position,
            positionType,
            dila: p.entry.dila,
            offices: officeIdsByEntry.get(p.entry.sn) ?? [],
            userType: UserType.OFFICER,
            isAdmin:
              positionType === PositionType.EXECUTIVE ||
              positionType === PositionType.HEAD,
            isMulk: false,
            tenureStart: imarahStart,
            uniqueCode: p.code,
          };
        }),
        opts
      );
    }

    for (const r of reassigned) {
      await Officer.updateOne(
        { _id: r.officer._id },
        { $set: { uniqueCode: r.to } },
        opts
      );
    }

    // Rebuild office membership from the officers' own links.
    for (const office of offices) {
      const members = await Officer.find(
        { isDeleted: { $ne: true }, offices: office._id },
        { _id: 1 },
        opts
      ).exec();
      await Office.updateOne(
        { _id: office._id },
        {
          $set: {
            officers: members.map((m) => m._id),
            totalOfficers: members.length,
          },
        },
        opts
      );
    }

    // Upcoming meetings built from the old Amila.
    if (meetingsToRefresh.length) {
      const members = await Officer.find(
        { isDeleted: { $ne: true }, isMulk: { $ne: true } },
        { _id: 1 },
        opts
      ).exec();
      const memberIds = members.map((m) => String(m._id));
      for (const m of meetingsToRefresh) {
        const kept = (m.expectedAttendees ?? [])
          .map(String)
          .filter((id) => !retiringIds.has(id));
        const expected = Array.from(new Set([...kept, ...memberIds]));
        await Meeting.updateOne(
          { _id: m._id },
          { $set: { expectedAttendees: expected } },
          opts
        );
      }
    }

    // Monthly meetings saved with the old 23:59:59 date bug.
    for (const { meeting, bug } of meetingsToFixDate) {
      const date = new Date(meeting.date);
      const day = bug!.utcClock
        ? { year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate() }
        : zonedParts(date);
      const set: Record<string, Date> = {
        date: zonedDateTime(day.year, day.month, day.day),
      };
      // On a UTC server, start/end were saved as 10:00/12:00 UTC (11:00/13:00
      // in Lagos); reinterpret that wall-clock time as Lagos time.
      if (bug!.utcClock) {
        for (const field of ["startTime", "endTime"] as const) {
          const t = new Date(meeting[field]);
          set[field] = zonedDateTime(day.year, day.month, day.day, t.getUTCHours(), t.getUTCMinutes());
        }
      }
      await Meeting.updateOne({ _id: meeting._id }, { $set: set }, opts);
    }
  });

  console.log("\nOfficers, offices and meetings updated.");

  const { meeting, created: meetingCreated } =
    await meetingService.ensureMonthlyMeeting();
  console.log(
    meetingCreated
      ? `Created "${meeting.title}" with ${meeting.expectedAttendees.length} expected attendees.`
      : `Next monthly meeting already exists: "${meeting.title}".`
  );

  console.log("\nDone. Regenerate the code sheet with: npm run generate:pdf");
}

main()
  .catch((error) => {
    console.error("Amila migration failed:", error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
