import mongoose, { Schema } from "mongoose";
import { IGuest } from "../interfaces";
import { AuxiliaryType } from "../enums";

const GuestSchema = new Schema<IGuest>(
  {
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    phoneNumber: { type: String, required: true, trim: true, index: true },
    auxiliary: {
      type: String,
      enum: Object.values(AuxiliaryType),
      required: true,
    },
    // Optional so a walk-in can be checked in quickly at the desk.
    email: { type: String, trim: true },
    state: { type: String, trim: true },
    dila: { type: String, trim: true },
    purpose: { type: String, trim: true },
    isDeleted: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

export const Guest = mongoose.model<IGuest>("Guest", GuestSchema);
