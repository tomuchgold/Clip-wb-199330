import { cmd } from "../../shared/lib/ipc";

export interface OnlineStatus {
  onlineActive: boolean;
  onlineMode: string;
  loggedIn: boolean;
  email: string;
  message: string;
}

export interface LicenseStatus {
  active: boolean;
  permanent: boolean;
  activated: boolean;
  trialDaysLeft: number;
  expiresAt: number;
  message: string;
  /** 状态来源：trial / local-code / online（旧接口可能没有） */
  source?: string;
  /** 在线授权详情（旧接口可能没有） */
  online?: OnlineStatus;
}

export interface OnlineConfig {
  apiBase: string;
  deviceId: string;
  email: string;
}

export const licenseApi = {
  /** 旧接口：仅本地状态，保留兼容 */
  status: () => cmd<LicenseStatus>("license_status"),
  activate: (code: string) => cmd<LicenseStatus>("license_activate", { code }),
  /** 新接口：本地 + 在线合并状态 */
  statusV2: () => cmd<LicenseStatus>("license_status_v2"),
  configGet: () => cmd<OnlineConfig>("online_config_get"),
  configSet: (apiBase: string) => cmd<OnlineConfig>("online_config_set", { api_base: apiBase }),
  test: () => cmd<string>("online_test"),
  register: (email: string, password: string) =>
    cmd<LicenseStatus>("online_register", { email, password }),
  login: (email: string, password: string) =>
    cmd<LicenseStatus>("online_login", { email, password }),
  activateOnline: (licenseKey: string) =>
    cmd<LicenseStatus>("online_activate", { license_key: licenseKey }),
  logout: () => cmd<LicenseStatus>("online_logout"),
};
