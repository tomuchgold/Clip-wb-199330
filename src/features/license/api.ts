import { cmd } from "../../shared/lib/ipc";

export interface LicenseStatus {
  active: boolean;
  permanent: boolean;
  activated: boolean;
  trialDaysLeft: number;
  expiresAt: number;
  message: string;
}

export const licenseApi = {
  status: () => cmd<LicenseStatus>("license_status"),
  activate: (code: string) => cmd<LicenseStatus>("license_activate", { code }),
};
