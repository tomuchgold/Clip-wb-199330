/**
 * 把「服务器地址」或「购买页地址」统一规范化为可打开的购买页 URL。
 *
 * 背景： CatchNovel 的购买页固定为站点根目录下的 buy.php。用户可能把它填成：
 *   - 裸域名 https://bookmark.ambook.vip
 *   - 带尾斜杠 https://bookmark.ambook.vip/
 *   - 误填成 API 地址 https://bookmark.ambook.vip/api.php
 *   - 带子路径 https://new.example.com/sub/
 * 这些都要自动补成 .../buy.php，避免「点打开购买页却打开首页、没加 buy.php」。
 *
 * 规则（按顺序）：
 *   1. 空 → 空
 *   2. 已是 xxx/buy.php（可带 ?query / #hash）→ 原样保留
 *   3. 以 xxx/api.php（可带 query）结尾 → 换成 xxx/buy.php
 *   4. 其它明确的 *.php 页面（如自部署的 pay.php）→ 尊重用户输入，不强改
 *   5. 以 /api 结尾 → 去掉 /api
 *   6. 其余情况 → 去掉尾部斜杠后拼 /buy.php
 */
export function normalizeBuyPageUrl(raw: string | null | undefined): string {
  let v = (raw ?? "").trim();
  if (!v) return "";

  // 2. 已经是 buy.php（可带 query / hash）
  if (/\/buy\.php([?#]|$)/i.test(v)) return v;

  // 3. api.php（可带 query）→ buy.php
  if (/\/api\.php([?#]|$)/i.test(v)) {
    return v.replace(/\/api\.php([?#].*)?$/i, "/buy.php");
  }

  // 4. 其它明确的 php 页面：尊重输入
  if (/\/[^/]+\.php([?#]|$)/i.test(v)) return v;

  // 5. 去掉 /api 结尾
  v = v.replace(/\/api$/i, "");
  // 6. 去尾斜杠
  v = v.replace(/\/+$/, "");

  return v ? `${v}/buy.php` : "";
}
