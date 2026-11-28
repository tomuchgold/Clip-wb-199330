import { cmd } from "../../shared/lib/ipc";

export const settingsApi = {
  get: (key: string) => cmd<string | null>("settings_get", { key }),
  set: (key: string, value: string) => cmd<void>("settings_set", { key, value }),
};
