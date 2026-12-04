import { IOfficer } from "../interfaces";
import { Officer } from "../models/officer.model";
import { BaseRepository } from "./base/BaseRepository";
import mongoose from "mongoose";
import { isDilaQaidPosition } from "../enums";

export const OFFICER_CODE_PREFIX = "MKA-OYO-";
const OFFICER_CODE_PAD = 3;
const OFFICER_CODE_PATTERN = /^MKA-OYO-(\d+)$/i;

export function formatOfficerCode(sequence: number): string {
  return `${OFFICER_CODE_PREFIX}${String(sequence).padStart(OFFICER_CODE_PAD, "0")}`;
}

export function officerCodeSequence(code?: string | null): number | null {
  const match = code ? OFFICER_CODE_PATTERN.exec(code) : null;
  return match ? parseInt(match[1], 10) : null;
}

// methods to create --- find by uniquecpode, find by fingerprint, addtooffice
export class OfficerRepository extends BaseRepository<IOfficer> {
  constructor() {
    super(Officer);
  }

  async findByUniqueCode(uniqueCode: string): Promise<IOfficer | null> {
    return this.model.findOne({ uniqueCode, isDeleted: false }).exec();
  }

  async findByFingerprint(fingerprint: string): Promise<IOfficer | null> {
    return this.model.findOne({ fingerprint, isDeleted: false }).exec();
  }
  async addToOffice(
    officerId: string,
    officeId: string,
    session?: mongoose.ClientSession,
  ): Promise<IOfficer | null> {
    return await this.model.findOneAndUpdate(
      { _id: officerId, isDeleted: false },
      {
        $addToSet: { offices: officeId },
      },
      { new: true, session },
    );
  }

  async removeFromOffice(
    officerId: string,
    officeId: string,
    session?: mongoose.ClientSession,
  ): Promise<IOfficer | null> {
    return await this.model.findOneAndUpdate(
      { _id: officerId, isDeleted: false },
      {
        $pull: { offices: officeId },
      },
      { new: true, session },
    );
  }
  /**
   * Officers expected at Ilaqa meetings: every active Amila member and Dila
   * Qaid. Mulk members are visitors and are never counted absent.
   */
  async findMeetingMembers(): Promise<IOfficer[]> {
    return this.model
      .find({ isDeleted: { $ne: true }, isMulk: { $ne: true } })
      .exec();
  }

  async findActiveByIds(ids: string[]): Promise<IOfficer[]> {
    if (ids.length === 0) return [];
    return this.model
      .find({ _id: { $in: ids }, isDeleted: { $ne: true } })
      .exec();
  }

  isDilaQaid(officer: Pick<IOfficer, "position">): boolean {
    return isDilaQaidPosition(officer.position);
  }

  /**
   * Next attendance code in the human-friendly MKA-OYO-### sequence, so
   * check-in only needs the trailing number. Uses the highest number held by
   * any officer record (including soft-deleted ones) plus one.
   */
  async nextUniqueCode(): Promise<string> {
    const officers = await this.model
      .find({ uniqueCode: { $regex: OFFICER_CODE_PATTERN } }, { uniqueCode: 1 })
      .lean()
      .exec();

    let next =
      officers.reduce(
        (max, o) => Math.max(max, officerCodeSequence(o.uniqueCode) ?? 0),
        0
      ) + 1;

    // Guard against a concurrent insert taking the same number.
    for (;;) {
      const code = formatOfficerCode(next);
      const taken = await this.model.exists({ uniqueCode: code });
      if (!taken) return code;
      next++;
    }
  }

  async count(query: Record<string, any> = {}): Promise<number> {
    try {
      const count = await this.model.countDocuments(query).exec();

      return count;
    } catch (error: any) {
      throw error;
    }
  }
  // async find(
  //   query: Partial<IOfficer>,
  //   options?: {
  //     skip?: number;
  //     limit?: number;
  //     sort?: { [key: string]: number };
  //   }
  // ): Promise<IOfficer[]> {
  //   return this.model
  //     .find(query)
  //     .skip(options?.skip || 0)
  //     .limit(options?.limit || 10)
  //     .sort(options?.sort || {})
  //     .exec();
  // }
}
