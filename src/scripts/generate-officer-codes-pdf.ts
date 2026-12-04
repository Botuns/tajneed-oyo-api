/**
 * Generates the attendance code sheet for the State Aamila and Dila Qaids,
 * with a cover memo explaining how the codes and check-in work.
 *
 *   npm run generate:pdf
 *
 * Officers are listed in the order of the official Aamila list (State Qaid
 * and Naib State Qaids first), using the names as printed on that list.
 * Output: output/MKA-OYO-Attendance-Codes-<year>.pdf
 */
import mongoose from "mongoose";
import dotenv from "dotenv";
import path from "path";
import fs from "fs";
import PDFDocument = require("pdfkit");

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

import { Officer } from "../models/officer.model";
import { Meeting } from "../models/meeting.model";
import { IOfficer } from "../interfaces";
import { isDilaQaidPosition, MeetingStatus } from "../enums";
import { officerCodeSequence } from "../repositories/officer.repository";
import { environmentConfig } from "../configs/environment";
import { formatZoned, parseClock } from "../utils/time";
import { AMILA, IMARAH } from "./data/amila";

const NAVY = "#1F3864";
const ROW_SHADE = "#F2F5FA";
const RULE = "#C9D1E3";
const TEXT = "#1A1A1A";
const MUTED = "#555555";
const LEFT = 50;
const WIDTH = 495;

// ---------------------------------------------------------------------------
// Display helpers
// ---------------------------------------------------------------------------

function titleCase(value: string): string {
  return value
    .trim()
    .split(/\s+/)
    .map((w) => (w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

const DILA_SPELLING: Record<string, string> = {
  cocacola: "Coca-Cola",
  asipa: "Ashipa",
  omiadio: "Omi-Adio",
};

function displayDila(dila: string): string {
  const key = dila.toLowerCase().replace(/[^a-z]/g, "");
  return DILA_SPELLING[key] ?? titleCase(dila);
}

function displayName(officer: IOfficer): string {
  return titleCase(`${officer.firstName} ${officer.lastName}`);
}

/** Name as printed on the official list, when this record is that entry. */
function officialName(officer: IOfficer): string {
  const seq = officerCodeSequence(officer.uniqueCode);
  const entry = AMILA.find((e) => e.sn === seq);
  return entry && entry.position === officer.position
    ? entry.name
    : displayName(officer);
}

function clock12(value: string, fallback: { hour: number; minute: number }) {
  const { hour, minute } = parseClock(value, fallback);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`;
}

const bySequence = (a: IOfficer, b: IOfficer) =>
  (officerCodeSequence(a.uniqueCode) ?? Infinity) -
  (officerCodeSequence(b.uniqueCode) ?? Infinity);

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function generateOfficerCodesPDF() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) throw new Error("MONGODB_URI environment variable is not set");

  console.log("Connecting to MongoDB...");
  await mongoose.connect(mongoUri);

  const active = await Officer.find({
    isDeleted: false,
    isMulk: { $ne: true },
  }).exec();
  const aamila = active.filter((o) => !isDilaQaidPosition(o.position)).sort(bySequence);
  const dilaQaids = active.filter((o) => isDilaQaidPosition(o.position)).sort(bySequence);

  if (aamila.length === 0) {
    console.log("No officers found. Run the Amila migration first.");
    return;
  }

  const nextMeeting = await Meeting.findOne({
    isDeleted: { $ne: true },
    status: { $in: [MeetingStatus.SCHEDULED, MeetingStatus.IN_PROGRESS] },
    endTime: { $gte: new Date() },
  })
    .sort({ date: 1 })
    .exec();

  const meetingTime = clock12(environmentConfig.MEETINGS.DEFAULT_START_TIME, {
    hour: 18,
    minute: 0,
  });
  const today = formatZoned(new Date(), { day: "numeric", month: "long", year: "numeric" });
  const exampleCode = aamila.find((o) => /tajneed/i.test(o.position))?.uniqueCode ?? aamila[0].uniqueCode;
  const exampleNumber = String(officerCodeSequence(exampleCode) ?? 1);

  const outputDir = path.resolve(process.cwd(), "output");
  fs.mkdirSync(outputDir, { recursive: true });
  const outputPath = path.join(
    outputDir,
    `MKA-OYO-Attendance-Codes-${IMARAH.label.replace("/", "-")}.pdf`
  );

  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 50, bottom: 50, left: LEFT, right: LEFT },
    bufferPages: true,
    info: {
      Title: `MKA Oyo State - Attendance Codes, ${IMARAH.label} MKAN Year`,
      Author: "MKA Oyo State - Department of Tajneed",
    },
  });
  const writeStream = fs.createWriteStream(outputPath);
  doc.pipe(writeStream);

  const pageBottom = () => doc.page.height - 65;
  const ensureSpace = (height: number) => {
    if (doc.y + height > pageBottom()) doc.addPage();
  };

  const heading = (text: string) => {
    ensureSpace(60);
    doc.moveDown(0.7);
    doc.font("Helvetica-Bold").fontSize(11).fillColor(NAVY).text(text, LEFT, doc.y, { width: WIDTH });
    doc.moveDown(0.25);
  };

  const paragraph = (text: string) => {
    doc.font("Helvetica").fontSize(10).fillColor(TEXT)
      .text(text, LEFT, doc.y, { width: WIDTH, align: "justify", lineGap: 2 });
  };

  const bullets = (items: string[]) => {
    for (const item of items) {
      ensureSpace(30);
      const y = doc.y;
      doc.font("Helvetica").fontSize(10).fillColor(NAVY).text("•", LEFT + 6, y, { lineBreak: false });
      doc.fillColor(TEXT).text(item, LEFT + 20, y, { width: WIDTH - 20, lineGap: 2 });
      doc.moveDown(0.3);
    }
  };

  type Column = {
    header: string;
    width: number;
    bold?: boolean;
    color?: string;
    align?: "left" | "center";
    noWrap?: boolean; // codes must stay on one line
  };

  const table = (columns: Column[], rows: string[][]) => {
    const padX = 5;
    const padY = 5;
    let y = doc.y;

    const drawHeader = () => {
      const h = 20;
      doc.rect(LEFT, y, WIDTH, h).fill(NAVY);
      let x = LEFT;
      doc.font("Helvetica-Bold").fontSize(9).fillColor("white");
      for (const c of columns) {
        doc.text(c.header, x + padX, y + 6, { width: c.width - 2 * padX, align: c.align ?? "left", lineBreak: false });
        x += c.width;
      }
      y += h;
    };

    drawHeader();
    rows.forEach((row, i) => {
      const height =
        Math.max(
          ...row.map((cell, j) => {
            doc.font(columns[j].bold ? "Helvetica-Bold" : "Helvetica").fontSize(9);
            if (columns[j].noWrap) return doc.currentLineHeight();
            return doc.heightOfString(cell, { width: columns[j].width - 2 * padX });
          })
        ) + 2 * padY;

      if (y + height > pageBottom()) {
        doc.addPage();
        y = doc.page.margins.top;
        drawHeader();
      }

      if (i % 2 === 1) doc.rect(LEFT, y, WIDTH, height).fill(ROW_SHADE);
      doc.moveTo(LEFT, y + height).lineTo(LEFT + WIDTH, y + height).lineWidth(0.5).strokeColor(RULE).stroke();

      let x = LEFT;
      row.forEach((cell, j) => {
        const c = columns[j];
        doc.font(c.bold ? "Helvetica-Bold" : "Helvetica").fontSize(9).fillColor(c.color ?? TEXT)
          .text(cell, x + padX, y + padY, {
            width: c.width - 2 * padX,
            align: c.align ?? "left",
            lineBreak: !c.noWrap,
          });
        x += c.width;
      });
      y += height;
    });

    doc.x = LEFT;
    doc.y = y + 8;
  };

  // ---- Cover memo ------------------------------------------------------------
  doc.font("Helvetica-Oblique").fontSize(9).fillColor(MUTED)
    .text("In the name of Allah, the Gracious, the Ever Merciful", LEFT, 50, { width: WIDTH, align: "center" });
  doc.moveDown(0.6);
  doc.font("Helvetica-Bold").fontSize(15).fillColor(NAVY)
    .text("MAJLIS KHUDDAMUL AHMADIYYA NIGERIA", { width: WIDTH, align: "center" });
  doc.font("Helvetica-Bold").fontSize(12).text("OYO STATE", { width: WIDTH, align: "center" });
  doc.font("Helvetica").fontSize(9).fillColor(MUTED)
    .text("(Ahmadiyya Muslim Youth Organisation)", { width: WIDTH, align: "center" });
  doc.moveDown(0.6);
  doc.moveTo(LEFT, doc.y).lineTo(LEFT + WIDTH, doc.y).lineWidth(1.5).strokeColor(NAVY).stroke();
  doc.moveDown(0.8);

  doc.font("Helvetica-Bold").fontSize(14).fillColor(TEXT)
    .text("ATTENDANCE CODES FOR ILAQA MEETINGS", LEFT, doc.y, { width: WIDTH, align: "center" });
  doc.font("Helvetica").fontSize(10).fillColor(MUTED)
    .text(`State Aamila and Dila Qaids, ${IMARAH.label} MKAN Year`, { width: WIDTH, align: "center" });
  doc.moveDown(1);

  const memo: [string, string][] = [
    ["To:", "The State Qaid and Members of the State Aamila"],
    ["From:", "Department of Tajneed"],
    ["Date:", today],
    ["Subject:", "Attendance codes and check-in at monthly Ilaqa meetings"],
  ];
  for (const [label, value] of memo) {
    const y = doc.y;
    doc.font("Helvetica-Bold").fontSize(10).fillColor(TEXT).text(label, LEFT, y, { width: 60 });
    doc.font("Helvetica").text(value, LEFT + 62, y, { width: WIDTH - 62 });
    doc.moveDown(0.2);
  }
  doc.moveDown(0.3);
  doc.moveTo(LEFT, doc.y).lineTo(LEFT + WIDTH, doc.y).lineWidth(0.5).strokeColor(RULE).stroke();

  heading("1. Purpose");
  paragraph(
    "Attendance at the monthly Ilaqa meetings is recorded with the Tajneed attendance system. " +
      "With the start of the new imarah in November 2026, the system has been updated with the new State Aamila, " +
      "and every officer has been given a personal attendance code. The list in Part A follows the order of the " +
      "official Aamila list, beginning with the State Qaid and the Naib State Qaids, and the number in each code " +
      "is the officer's serial number on that list. The Dila Qaids' codes are listed in Part B."
  );

  heading("2. Monthly meetings");
  paragraph(
    `The monthly Ilaqa meeting holds on the second Saturday of every month at ${meetingTime}.` +
      (nextMeeting
        ? ` The next meeting is on ${formatZoned(nextMeeting.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} at ${formatZoned(nextMeeting.startTime, { hour: "numeric", minute: "2-digit", hour12: true })}, ${nextMeeting.location}.`
        : "")
  );

  heading("3. Signing attendance");
  bullets([
    `Give your code at the check-in desk. Only the number is needed: for code ${exampleCode}, the desk types ${exampleNumber}.`,
    "If you have forgotten your code, the desk can find you by name.",
    "Sign in only for yourself. Signing in on behalf of another officer is not allowed.",
    "Dila Qaids sign in the same way with the codes in Part B. Some codes have changed for the new imarah, so please use the code on this list.",
  ]);

  heading("4. Mulk members and guests");
  bullets([
    "Mulk officers visiting the meeting are registered at their first visit and given a code to use at later meetings.",
    "Members of Ansarullah, Lajna Imaillah and Atfal, Jama'at officials and missionaries, and other guests sign in with their name, phone number and auxiliary.",
  ]);

  heading("5. Attendance policy");
  paragraph(
    "After each meeting, officers who did not sign in are recorded as absent. An officer must not be absent " +
      "from meetings for more than three consecutive months. The system flags any officer who misses three " +
      "consecutive meetings, and the Tajneed department will follow up. Meetings held before the start of the " +
      "new imarah are not counted."
  );

  heading("6. Reminders and corrections");
  paragraph(
    "Officers with an email address on record receive a reminder a week before and a day before each meeting. " +
      "To receive reminders, please send your phone number and email address to the Tajneed department. " +
      "Please also report any error in a name, portfolio or Dila."
  );

  // ---- Part A: State Aamila --------------------------------------------------
  doc.addPage();
  doc.font("Helvetica-Bold").fontSize(13).fillColor(NAVY)
    .text("PART A: STATE AAMILA", LEFT, doc.page.margins.top, { width: WIDTH });
  doc.font("Helvetica").fontSize(9).fillColor(MUTED)
    .text(`${aamila.length} officers, in the order of the official Aamila list`, { width: WIDTH });
  doc.moveDown(0.6);

  table(
    [
      { header: "S/N", width: 30, align: "center" },
      { header: "NAME", width: 140 },
      { header: "PORTFOLIO", width: 160 },
      { header: "DILA", width: 88 },
      { header: "CODE", width: 77, bold: true, color: NAVY, noWrap: true },
    ],
    aamila.map((o) => [
      String(officerCodeSequence(o.uniqueCode) ?? "-"),
      officialName(o),
      o.position,
      displayDila(o.dila),
      o.uniqueCode ?? "-",
    ])
  );

  // ---- Part B: Dila Qaids ----------------------------------------------------
  if (dilaQaids.length > 0) {
    ensureSpace(140);
    doc.moveDown(1);
    doc.font("Helvetica-Bold").fontSize(13).fillColor(NAVY).text("PART B: DILA QAIDS", LEFT, doc.y, { width: WIDTH });
    doc.font("Helvetica").fontSize(9).fillColor(MUTED).text(`${dilaQaids.length} Dila Qaids`, { width: WIDTH });
    doc.moveDown(0.6);
    table(
      [
        { header: "S/N", width: 32, align: "center" },
        { header: "NAME", width: 213 },
        { header: "DILA", width: 160 },
        { header: "CODE", width: 90, bold: true, color: NAVY, noWrap: true },
      ],
      dilaQaids.map((o, i) => [String(i + 1), displayName(o), displayDila(o.dila), o.uniqueCode ?? "-"])
    );
  }

  // ---- Signature -------------------------------------------------------------
  ensureSpace(110);
  doc.moveDown(2);
  const sigY = doc.y;
  doc.moveTo(LEFT, sigY + 30).lineTo(LEFT + 200, sigY + 30).lineWidth(0.75).strokeColor(TEXT).stroke();
  doc.moveTo(LEFT + 295, sigY + 30).lineTo(LEFT + WIDTH, sigY + 30).stroke();
  doc.font("Helvetica-Bold").fontSize(10).fillColor(TEXT).text("Nazim Tajneed", LEFT, sigY + 36, { width: 200 });
  doc.font("Helvetica").fontSize(9).fillColor(MUTED).text("MKA Oyo State", LEFT, doc.y, { width: 200 });
  doc.font("Helvetica-Bold").fontSize(10).fillColor(TEXT).text("Date", LEFT + 295, sigY + 36, { width: 200 });

  // ---- Footer on every page ----------------------------------------------------
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const bottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const y = doc.page.height - 38;
    doc.moveTo(LEFT, y - 6).lineTo(LEFT + WIDTH, y - 6).lineWidth(0.5).strokeColor(RULE).stroke();
    doc.font("Helvetica").fontSize(8).fillColor(MUTED)
      .text(`MKA Oyo State - Attendance Codes, ${IMARAH.label} MKAN Year`, LEFT, y, { width: WIDTH, align: "left", lineBreak: false });
    doc.text(`Page ${i + 1} of ${range.count}`, LEFT, y, { width: WIDTH, align: "right", lineBreak: false });
    doc.page.margins.bottom = bottomMargin;
  }

  doc.end();
  await new Promise<void>((resolve, reject) => {
    writeStream.on("finish", resolve);
    writeStream.on("error", reject);
  });

  console.log(`PDF generated: ${outputPath}`);
  console.log(`  ${range.count} pages; ${aamila.length} Aamila, ${dilaQaids.length} Dila Qaids`);
}

generateOfficerCodesPDF()
  .catch((error) => {
    console.error("Error generating PDF:", error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
