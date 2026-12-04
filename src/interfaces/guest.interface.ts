import { AuxiliaryType } from "../enums";
import { BaseEntity } from "./base.inteface";

export interface IGuest extends BaseEntity {
  firstName: string;
  lastName: string;
  phoneNumber: string;
  auxiliary: AuxiliaryType;
  email?: string;
  state?: string;
  dila?: string; // Dila / local Jama'at the guest comes from
  purpose?: string; // Role held or reason for attending
}
