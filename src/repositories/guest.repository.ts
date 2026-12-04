import { IGuest } from "../interfaces";
import { Guest } from "../models/guest.model";
import { normalizePhone } from "../utils/phone";
import { BaseRepository } from "./base/BaseRepository";

export class GuestRepository extends BaseRepository<IGuest> {
  constructor() {
    super(Guest);
  }

  /**
   * Finds a returning guest by phone. Matches the normalised number and the
   * raw input, so guests saved before normalisation are still recognised.
   */
  async findByPhone(phoneNumber: string): Promise<IGuest | null> {
    const candidates = Array.from(
      new Set([normalizePhone(phoneNumber), phoneNumber.trim()].filter(Boolean))
    );
    return this.model
      .findOne({ phoneNumber: { $in: candidates }, isDeleted: { $ne: true } })
      .exec();
  }
}
