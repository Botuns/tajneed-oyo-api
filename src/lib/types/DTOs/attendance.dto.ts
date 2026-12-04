import { AuxiliaryType } from "../../../enums";

export class CheckInByUniqueCodeDto {
  meetingId!: string;
  uniqueCode!: string;
}

export class CheckInByFingerprintDto {
  meetingId!: string;
  fingerprint!: string;
}

export class MarkAbsentDto {
  meetingId!: string;
  officerId!: string;
  remarks?: string;
}

// Mulk member shares the Officer schema (Officer.isMulk === true).
// Same payload as the officer endpoints — the service rejects codes
// that belong to a non-mulk officer.
export class CheckInMulkByUniqueCodeDto {
  meetingId!: string;
  uniqueCode!: string;
}

export class CheckInMulkByFingerprintDto {
  meetingId!: string;
  fingerprint!: string;
}

// Mulk (national) officer without a code yet. Registered as a mulk member on
// first visit (matched by phone afterwards) and issued an MKA-OYO code.
export class CheckInMulkWalkInDto {
  meetingId!: string;
  firstName!: string;
  lastName!: string;
  phoneNumber!: string;
  email?: string;
  position?: string; // Office held at Mulk level, e.g. "Mohtamim Tajneed"
  dila?: string;
}

// Walk-in guest: no pre-registration. Only name, phone and auxiliary are
// required; the Guest doc is created inline (or reused by phone number).
export class CheckInGuestDto {
  meetingId!: string;
  firstName!: string;
  lastName!: string;
  phoneNumber!: string;
  auxiliary!: AuxiliaryType;
  email?: string;
  state?: string;
  dila?: string;
  purpose?: string;
}
