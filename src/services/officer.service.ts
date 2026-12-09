import { IOfficer } from "../interfaces";
import { CreateOfficerDto } from "../lib/types/DTOs/officer.dto";
import { OfficerRepository } from "../repositories";
import { OfficeRepository } from "../repositories/office.repository";
import { CustomError } from "../utils/custom.error";
import { Logger } from "../utils/logger";
import crypto from "crypto";
import mongoose from "mongoose";
import { environmentConfig } from "../configs/environment";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

/** Turns MongoDB duplicate-key errors into a readable 400. */
function friendlyDuplicateError(error: any): any {
  if (error?.code !== 11000) return error;
  const field = Object.keys(error.keyValue ?? error.keyPattern ?? {})[0] ?? "value";
  const label = field === "uniqueCode" ? "attendance code" : field;
  return new CustomError(`That ${label} is already used by another officer`, 400);
}

export class OfficerService {
  private officerRepository: OfficerRepository;
  private officeRepository: OfficeRepository;
  private logger: Logger;

  constructor() {
    this.officerRepository = new OfficerRepository();
    this.officeRepository = new OfficeRepository();
    this.logger = new Logger("OfficerService");
  }

  async createOfficer(createOfficerDto: CreateOfficerDto): Promise<IOfficer> {
    try {
      this.logger.info("Creating new officer", {
        email: createOfficerDto.email,
      });

      if (createOfficerDto.offices && createOfficerDto.offices.length > 0) {
        const existingOffices = await this.officeRepository.findByIds(
          createOfficerDto.offices,
        );
        const existingOfficeIds = existingOffices.map((office) =>
          office._id.toString(),
        );
        const invalidOfficeIds = createOfficerDto.offices.filter(
          (id) => !existingOfficeIds.includes(id),
        );

        if (invalidOfficeIds.length > 0) {
          this.logger.warn("Officer creation failed - invalid office IDs", {
            invalidOfficeIds,
          });
          throw new CustomError(
            `Invalid office IDs: ${invalidOfficeIds.join(", ")}`,
            400,
          );
        }
      }

      createOfficerDto.email = await this.claimEmail(createOfficerDto.email);

      const uniqueCode = await this.officerRepository.nextUniqueCode();

      const officeIds = createOfficerDto.offices ?? [];

      // Best-effort atomic create + bidirectional linkage.
      let session: mongoose.ClientSession | null = null;
      try {
        session = await mongoose.startSession();
        session.startTransaction();

        const officer = await this.officerRepository.create({
          ...createOfficerDto,
          uniqueCode,
        });

        for (const officeId of officeIds) {
          await this.officeRepository.addOfficer(
            officeId,
            String(officer._id),
            session,
          );
        }

        await session.commitTransaction();

        this.logger.info("Officer created successfully", {
          officerId: officer._id,
        });
        return officer;
      } catch (txError: any) {
        if (session) {
          try {
            await session.abortTransaction();
          } catch {
            // ignore
          }
        }

        this.logger.warn(
          "Transaction failed; falling back to sequential updates",
          {
            error: txError?.message,
          },
        );

        const officer = await this.officerRepository.create({
          ...createOfficerDto,
          uniqueCode,
        });

        const updatedOfficeIds: string[] = [];
        try {
          for (const officeId of officeIds) {
            await this.officeRepository.addOfficer(
              officeId,
              String(officer._id),
            );
            updatedOfficeIds.push(officeId);
          }
        } catch (linkError: any) {
          // Roll back to avoid leaving drift in either direction.
          for (const officeId of updatedOfficeIds) {
            try {
              await this.officeRepository.removeOfficer(
                officeId,
                String(officer._id),
              );
            } catch {
              // ignore
            }
          }
          try {
            await this.officerRepository.delete(String(officer._id));
          } catch {
            // ignore
          }
          throw linkError;
        }

        this.logger.info("Officer created successfully (sequential)", {
          officerId: officer._id,
        });
        return officer;
      } finally {
        if (session) {
          session.endSession();
        }
      }
    } catch (error: any) {
      this.logger.error("Officer creation failed", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  async getAllOfficers(): Promise<IOfficer[]> {
    try {
      this.logger.info("Fetching all officers");
      const officers = await this.officerRepository.find({ isDeleted: false });
      this.logger.info("Officers fetched successfully", {
        count: officers.length,
      });
      return officers;
    } catch (error: any) {
      this.logger.error("Failed to fetch officers", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  async getOfficerById(id: string): Promise<IOfficer> {
    try {
      this.logger.info("Fetching officer by ID", { officerId: id });
      const officer = await this.officerRepository.findById(id);
      if (!officer) {
        this.logger.warn("Officer not found", { officerId: id });
        throw new CustomError("Officer not found", 404);
      }
      this.logger.info("Officer fetched successfully", { officerId: id });
      return officer;
    } catch (error: any) {
      this.logger.error("Failed to fetch officer", error.stack, {
        officerId: id,
        error: error.message,
      });
      throw error;
    }
  }

  async updateOfficer(
    id: string,
    updateData: Partial<IOfficer>,
  ): Promise<IOfficer> {
    try {
      this.logger.info("Updating officer", { officerId: id, updateData });
      if (typeof updateData.email === "string") {
        updateData = {
          ...updateData,
          email: await this.claimEmail(updateData.email, id),
        };
      }
      const officer = await this.officerRepository
        .update(id, updateData)
        .catch((error) => {
          throw friendlyDuplicateError(error);
        });
      if (!officer) {
        this.logger.warn("Officer not found for update", { officerId: id });
        throw new CustomError("Officer not found", 404);
      }
      this.logger.info("Officer updated successfully", { officerId: id });
      return officer;
    } catch (error: any) {
      this.logger.error("Failed to update officer", error.stack, {
        officerId: id,
        error: error.message,
      });
      throw error;
    }
  }

  async deleteOfficer(id: string): Promise<void> {
    try {
      this.logger.info("Deleting officer", { officerId: id });
      const result = await this.officerRepository.delete(id);
      if (!result) {
        this.logger.warn("Officer not found for deletion", { officerId: id });
        throw new CustomError("Officer not found", 404);
      }
      this.logger.info("Officer deleted successfully", { officerId: id });
    } catch (error: any) {
      this.logger.error("Failed to delete officer", error.stack, {
        officerId: id,
        error: error.message,
      });
      throw error;
    }
  }

  async registerFingerprint(
    officerId: string,
    fingerprintData: string,
  ): Promise<IOfficer> {
    try {
      this.logger.info("Registering fingerprint", { officerId });

      const officer = await this.officerRepository.findById(officerId);
      if (!officer) {
        throw new CustomError("Officer not found", 404);
      }

      const hashedFingerprint = crypto
        .createHash("sha256")
        .update(fingerprintData)
        .digest("hex");

      const updatedOfficer = await this.officerRepository.update(officerId, {
        fingerprint: hashedFingerprint,
      });

      if (!updatedOfficer) {
        throw new CustomError("Failed to update officer fingerprint", 500);
      }

      this.logger.info("Fingerprint registered successfully", { officerId });
      return updatedOfficer;
    } catch (error: any) {
      this.logger.error("Failed to register fingerprint", error.stack, {
        officerId,
        error: error.message,
      });
      throw error;
    }
  }

  async getOfficerByUniqueCode(uniqueCode: string): Promise<IOfficer> {
    try {
      this.logger.info("Fetching officer by unique code", { uniqueCode });
      const officer = await this.officerRepository.findOne({
        uniqueCode,
        isDeleted: false,
      });
      if (!officer) {
        this.logger.warn("Officer not found with unique code", { uniqueCode });
        throw new CustomError("Officer not found with this unique code", 404);
      }
      this.logger.info("Officer fetched successfully by unique code");
      return officer;
    } catch (error: any) {
      this.logger.error("Failed to fetch officer by unique code", error.stack, {
        error: error.message,
      });
      throw error;
    }
  }

  /**
   * Normalises an email and makes sure it can be given to `officerId` (or to
   * a new officer). Emails are unique across all officer records, retired
   * ones included: a retired record holding the address gives it up; an
   * active officer holding it is a clear error naming who has it.
   */
  private async claimEmail(rawEmail: string, officerId?: string): Promise<string> {
    const email = (rawEmail ?? "").trim().toLowerCase();
    if (!EMAIL_PATTERN.test(email)) {
      throw new CustomError("Enter a valid email address", 400);
    }

    const holder = await this.officerRepository.findOne({
      email: { $regex: `^${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
    } as any);
    if (!holder || String(holder._id) === officerId) return email;

    if (holder.isDeleted) {
      const placeholder = environmentConfig.EMAIL.PLACEHOLDER_EMAIL_DOMAIN;
      await this.officerRepository.update(String(holder._id), {
        email: `retired-${holder._id}@${placeholder}`,
      } as any);
      this.logger.info("Released email held by a retired officer", {
        retiredOfficerId: holder._id,
      });
      return email;
    }

    const role = [holder.position, holder.uniqueCode].filter(Boolean).join(", ");
    throw new CustomError(
      `This email is already used by ${holder.firstName} ${holder.lastName}${role ? ` (${role})` : ""}. Change that officer's email first.`,
      400,
    );
  }
}
