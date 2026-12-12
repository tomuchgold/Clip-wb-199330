import { useEffect, useState } from "react";
import { useToast } from "../../../app/providers";
import Modal from "../../../shared/ui/Modal";
import { libraryApi } from "../../library/api";
import { platformApi } from "../../platform/api";
import { settingsApi } from "../api";
import {
  licenseApi,
  type LicenseStatus,
  type OnlineConfig,
} from "../../license/api";
import { normalizeBuyPageUrl } from "../../license/buyUrl";

/** 购买页覆盖地址存这里；留空表示跟随授权服务器自动生成 */
const BUY_PAGE_SETTING_KEY = "license.buyPageUrl";
/** 官网地址：发码/发货通知在这里公布，购买流程提示用户时刻关注 */
const OFFICIAL_SITE_URL = "https://gooli.fun";

export default function PreferencesDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [msg, setMsg] = useState("");
  const { showError } = useToast();

  // 授权状态（本地 + 在线合并）
  const [license, setLicense] = useState<LicenseStatus | null>(null);
  const [code, setCode] = useState("");

  // 在线授权表单
  const [cfg, setCfg] = useState<OnlineConfig | null>(null);
  const [apiBase, setApiBase] = useState("");
  const [buyPageOverride, setBuyPageOverride] = useState("");
  const [savedBuyPageOverride, setSavedBuyPageOverride] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [vtKey, setVtKey] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [busy, setBusy] = useState(false);

  const refresh = () => {
    void licenseApi.statusV2().then(setLicense).catch((e) => showError(String(e)));
  };

  useEffect(() => {
    if (!open) return;
    refresh();
    void licenseApi.configGet().then((c) => {
      setCfg(c);
      setApiBase(c.apiBase);
      setEmail(c.email ?? "");
    }).catch((e) => showError(String(e)));
    void settingsApi.get(BUY_PAGE_SETTING_KEY).then((v) => {
      setBuyPageOverride(v ?? "");
      setSavedBuyPageOverride(v ?? "");
    }).catch((e) => showError(String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, showError]);

  const applyLocal = async () => {
    try {
      const s = await licenseApi.activate(code.trim());
      setLicense(s);
      setMsg("本地激活码成功：" + s.message);
      setCode("");
    } catch (e) {
      showError(String(e));
    }
  };

  const saveApiBase = async () => {
    setBusy(true);
    try {
      const c = await licenseApi.configSet(apiBase.trim());
      setCfg(c);
      setApiBase(c.apiBase);
      setMsg(`授权服务器已设为 ${c.apiBase}`);
    } catch (e) {
      showError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const testConnection = async () => {
    setBusy(true);
    try {
      const r = await licenseApi.test();
      setMsg(r);
    } catch (e) {
      showError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const login = async () => {
    setBusy(true);
    try {
      const s = await licenseApi.login(email.trim(), password);
      setLicense(s);
      setPassword("");
      setMsg("登录成功：" + (s.online?.message ?? s.message));
    } catch (e) {
      showError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const register = async () => {
    setBusy(true);
    try {
      const s = await licenseApi.register(email.trim(), password);
      setLicense(s);
      setPassword("");
      setAuthMode("login");
      setMsg("注册成功，已自动登录。请到购买页用此邮箱登录并发付款截图，随后时刻关注官网 gooli.fun 的发货通知，收到授权码回来激活。");
    } catch (e) {
      showError(String(e));
    } finally {
      setBusy(false);
    }
  };

  /** 实际打开的购买页：单独配置优先，否则跟随当前服务器地址；无论来源都保证补上 buy.php */
  const buyPageUrl = () =>
    normalizeBuyPageUrl(buyPageOverride.trim() || (cfg?.apiBase ?? apiBase));

  const saveBuyPage = async () => {
    const value = buyPageOverride.trim();
    if (value) {
      try {
        const parsed = new URL(value);
        if (!/^https?:$/.test(parsed.protocol)) throw new Error("只支持 http/https");
      } catch {
        showError("购买页地址无效，请填完整 http(s) 地址");
        return;
      }
    }
    try {
      await settingsApi.set(BUY_PAGE_SETTING_KEY, value.trim());
      setBuyPageOverride(value.trim());
      setSavedBuyPageOverride(value);
      setMsg(value ? `购买页已设为 ${normalizeBuyPageUrl(value)}` : `购买页将跟随服务器：${normalizeBuyPageUrl(cfg?.apiBase ?? apiBase)}`);
    } catch (e) {
      showError(String(e));
    }
  };

  const openBuyPage = () => {
    const url = buyPageUrl();
    if (!url) {
      showError("请先保存授权服务器地址，或单独填写购买页地址");
      return;
    }
    void platformApi.openUrl(url).catch((e) => showError(String(e)));
  };

  const activateOnline = async () => {
    setBusy(true);
    try {
      const s = await licenseApi.activateOnline(vtKey.trim());
      setLicense(s);
      setVtKey("");
      setMsg("在线激活：" + (s.online?.message ?? s.message));
    } catch (e) {
      showError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    setBusy(true);
    try {
      const s = await licenseApi.logout();
      setLicense(s);
      setMsg("已退出在线账号");
    } catch (e) {
      showError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const clearAll = async () => {
    try {
      const n = await libraryApi.clear();
      setMsg(`已清空 ${n} 条原料（不影响已插入文档的块）`);
      setConfirmClear(false);
    } catch (e) {
      showError(String(e));
    }
  };

  const online = license?.online;
  const onlineActive = !!online?.onlineActive;

  return (
    <Modal open={open} title="设置" onClose={onClose}>
      <div className="flex max-h-[78vh] flex-col gap-3 overflow-auto pr-1 text-sm">
        {/* 授权状态总览 */}
        <div className="rounded-lg border border-[var(--line)] p-3">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-semibold text-[var(--head)]">授权</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] ${
                license?.active
                  ? "bg-[var(--green)]/15 text-[var(--green)]"
                  : "bg-[var(--danger-bg)] text-[var(--danger)]"
              }`}
            >
              {license ? license.message : "读取中…"}
            </span>
          </div>
          {license && (
            <p className="mb-1 text-xs leading-relaxed text-[var(--dim)]">
              {license.permanent
                ? "永久授权"
                : license.activated
                  ? `已激活，到期 ${new Date(license.expiresAt).toLocaleDateString()}`
                  : `30 天试用，剩余约 ${license.trialDaysLeft} 天`}
              {license.source && ` · 来源：${license.source}`}
            </p>
          )}
        </div>

        {/* 在线授权（catchnovel） */}
        <div className="rounded-lg border border-[var(--line)] p-3">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-semibold text-[var(--head)]">在线授权</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] ${
                onlineActive
                  ? "bg-[var(--green)]/15 text-[var(--green)]"
                  : "bg-[var(--panel2)] text-[var(--muted)]"
              }`}
            >
              {online?.loggedIn
                ? onlineActive
                  ? "已授权"
                  : online.onlineMode || "已登录"
                : "未登录"}
            </span>
          </div>
          <p className="mb-2 text-xs leading-relaxed text-[var(--dim)]">
            可以直接在本软件注册账号，付款后到购买页用同一邮箱登录并发付款截图，收到授权码回来激活即可。授权码绑定设备，可远程续费/吊销。本软件只保存登录令牌。
            <span className="font-semibold text-[var(--accent)]"> 付款/留言后请时刻关注官网（gooli.fun）的发货通知</span>，管理员在那里公布授权码。
          </p>
          <div className="mb-1 flex gap-2">
            <button
              onClick={openBuyPage}
              title={buyPageUrl()}
              className="min-w-0 flex-1 rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3 py-1.5 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent)]/20"
            >
              🌐 打开购买页 / 留言发付款截图
            </button>
            <button
              onClick={() => void platformApi.openUrl(OFFICIAL_SITE_URL).catch((e) => showError(String(e)))}
              title={`打开官网 ${OFFICIAL_SITE_URL} 查看发货通知`}
              className="shrink-0 rounded-md border border-[var(--line)] px-3 py-1.5 text-xs text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              官网
            </button>
          </div>
          <p className="mb-2 truncate text-[10px] text-[var(--dim)]" title={buyPageUrl()}>
            购买页：{buyPageUrl() || "（未设置）"}
          </p>

          {/* 服务器地址 + 设备号 */}
          <div className="mb-2 flex gap-2">
            <input
              value={apiBase}
              onChange={(e) => setApiBase(e.target.value)}
              placeholder="https://bookmark.ambook.vip"
              className="min-w-0 flex-1 rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 font-mono text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
            <button
              onClick={() => void testConnection()}
              disabled={busy || !apiBase.trim()}
              className="shrink-0 rounded-md border border-[var(--line)] px-3 py-1.5 text-xs text-[var(--muted)] disabled:opacity-40"
              title="测试能否连上授权服务器"
            >
              测试
            </button>
            <button
              onClick={() => void saveApiBase()}
              disabled={busy || !apiBase.trim() || apiBase.trim() === cfg?.apiBase}
              className="shrink-0 rounded-md border border-[var(--line)] px-3 py-1.5 text-xs text-[var(--muted)] disabled:opacity-40"
            >
              保存
            </button>
          </div>
          {cfg && (
            <p className="mb-2 truncate text-[10px] text-[var(--dim)]" title={cfg.deviceId}>
              本机设备号：{cfg.deviceId}
            </p>
          )}

          {/* 购买页覆盖地址：留空则自动跟随服务器地址 */}
          <div className="mb-2 flex gap-2">
            <input
              value={buyPageOverride}
              onChange={(e) => setBuyPageOverride(e.target.value)}
              placeholder={`购买页地址（留空自动用 ${normalizeBuyPageUrl(cfg?.apiBase ?? apiBase) || "服务器地址/buy.php"}）`}
              className="min-w-0 flex-1 rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 font-mono text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
            <button
              onClick={() => void saveBuyPage()}
              disabled={buyPageOverride.trim() === savedBuyPageOverride}
              className="shrink-0 rounded-md border border-[var(--line)] px-3 py-1.5 text-xs text-[var(--muted)] disabled:opacity-40"
              title="保存购买页地址；清空后恢复自动跟随服务器"
            >
              保存购买页
            </button>
          </div>
          <p className="mb-2 text-[10px] leading-relaxed text-[var(--dim)]">
            留空时自动跟随服务器地址；填写时会自动补成 /buy.php（兼容误填 api.php）。打开购买页前会显示实际地址，付款后请时刻关注官网 gooli.fun 的发货通知。
          </p>

          {online?.loggedIn ? (
            <div className="flex flex-col gap-2">
              <p className="text-xs text-[var(--muted)]">已登录：{online.email || "（邮箱未记录）"}</p>
              <div className="flex gap-2">
                <input
                  value={vtKey}
                  onChange={(e) => setVtKey(e.target.value)}
                  placeholder="输入官网授权码 VT-XXXX-XXXX-XXXX-XXXX"
                  className="min-w-0 flex-1 rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 font-mono text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  onClick={() => void activateOnline()}
                  disabled={busy || !vtKey.trim()}
                  className="shrink-0 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--on-accent)] disabled:opacity-40"
                >
                  激活
                </button>
              </div>
              <button
                onClick={() => void logout()}
                disabled={busy}
                className="self-start rounded-md border border-[var(--line)] px-3 py-1.5 text-xs text-[var(--muted)] disabled:opacity-40"
              >
                退出在线账号
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex gap-1">
                <button
                  onClick={() => setAuthMode("login")}
                  className={`flex-1 rounded-md px-2 py-1 text-xs ${
                    authMode === "login"
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "border border-[var(--line)] text-[var(--muted)]"
                  }`}
                >
                  登录
                </button>
                <button
                  onClick={() => setAuthMode("register")}
                  className={`flex-1 rounded-md px-2 py-1 text-xs ${
                    authMode === "register"
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "border border-[var(--line)] text-[var(--muted)]"
                  }`}
                >
                  注册新账号
                </button>
              </div>
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="邮箱（注册后即为此账号）"
                className="w-full rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
              <div className="flex gap-2">
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={authMode === "register" ? "密码（至少 6 位）" : "密码"}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && email.trim() && password) {
                      void (authMode === "register" ? register() : login());
                    }
                  }}
                  className="min-w-0 flex-1 rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  onClick={() => void (authMode === "register" ? register() : login())}
                  disabled={busy || !email.trim() || (authMode === "register" ? password.length < 6 : !password)}
                  className="shrink-0 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--on-accent)] disabled:opacity-40"
                >
                  {authMode === "register" ? "注册" : "登录"}
                </button>
              </div>
              <p className="text-[10px] leading-relaxed text-[var(--dim)]">
                {authMode === "register"
                  ? "注册后立即登录。接着点上方「打开购买页」，付款并用此邮箱留言发截图；付款后请时刻关注官网 gooli.fun 的发货通知，收到码回来激活。"
                  : "已有账号直接登录。还没有账号？切到「注册新账号」在这里就能注册。"}
              </p>
            </div>
          )}
        </div>

        {/* 本地激活码（旧方式，保留兼容） */}
        <div className="rounded-lg border border-[var(--line)] p-3">
          <div className="mb-1 font-semibold text-[var(--head)]">本地激活码（旧版兼容）</div>
          <p className="mb-2 text-xs leading-relaxed text-[var(--dim)]">
            如果你手上是旧版 CLIP.… 激活码，仍可在此输入，离线生效。
          </p>
          <div className="flex gap-2">
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="输入激活码 CLIP.…"
              className="min-w-0 flex-1 rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 font-mono text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
            <button
              onClick={() => void applyLocal()}
              disabled={!code.trim()}
              className="shrink-0 rounded-md border border-[var(--line)] px-3 py-1.5 text-xs text-[var(--muted)] disabled:opacity-40"
            >
              激活
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-[var(--line)] p-3">
          <div className="mb-1 font-semibold text-[var(--head)]">原料保存</div>
          <p className="text-xs leading-relaxed text-[var(--dim)]">
            捕获的原料会自动保存到本机数据库，关掉软件或关机重启后依然保留。原料、页面、导出设置都存在应用数据目录，不会上传任何服务器。
          </p>
          <p className="mt-2 text-xs text-[var(--green)]">● 自动保存始终开启（无需设置，不会自动清空）</p>
        </div>

        <div className="rounded-lg border border-[var(--line)] p-3">
          <div className="mb-1 font-semibold text-[var(--head)]">清空原料</div>
          <p className="mb-2 text-xs leading-relaxed text-[var(--dim)]">
            手动清空左侧所有原料。已插入文档的内容不受影响，此操作不可撤销。
          </p>
          {!confirmClear ? (
            <button
              onClick={() => setConfirmClear(true)}
              className="rounded-md border border-[var(--line)] px-3 py-1.5 text-xs text-[var(--muted)] transition hover:border-[var(--danger)] hover:text-[var(--danger)]"
            >
              清空全部原料…
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                onClick={() => void clearAll()}
                className="rounded-md bg-[var(--danger)] px-3 py-1.5 text-xs text-white"
              >
                确认清空
              </button>
              <button
                onClick={() => setConfirmClear(false)}
                className="rounded-md border border-[var(--line)] px-3 py-1.5 text-xs"
              >
                取消
              </button>
            </div>
          )}
        </div>

        {msg && <p className="text-xs text-[var(--accent)]">{msg}</p>}
      </div>
    </Modal>
  );
}
