/**
 * 卡片区分色：左侧原料与右侧编辑块共用同一套柔和色板。
 * 按序号轮换，相邻卡片颜色不同，长时间盯着也不刺眼。
 */

export type CardTone = {
  bar: string; // 左边色条
  bgA: string; // 淡背景（奇数序）
  bgB: string; // 淡背景（偶数序，稍深一点）
};

/** 六组柔和色，循环使用；相邻卡片必然不同色。 */
const TONES: CardTone[] = [
  { bar: "#7c8cf8", bgA: "rgba(124, 140, 248, 0.06)", bgB: "rgba(124, 140, 248, 0.11)" },
  { bar: "#d39a24", bgA: "rgba(211, 154, 36, 0.06)", bgB: "rgba(211, 154, 36, 0.12)" },
  { bar: "#3aa9a0", bgA: "rgba(58, 169, 160, 0.06)", bgB: "rgba(58, 169, 160, 0.11)" },
  { bar: "#e070a5", bgA: "rgba(224, 112, 165, 0.06)", bgB: "rgba(224, 112, 165, 0.11)" },
  { bar: "#4c9be8", bgA: "rgba(76, 155, 232, 0.06)", bgB: "rgba(76, 155, 232, 0.11)" },
  { bar: "#8b7ce8", bgA: "rgba(139, 124, 232, 0.06)", bgB: "rgba(139, 124, 232, 0.11)" },
];

/** 序号从 1 开始；内部转成 0 基索引轮换。 */
export function toneOfIndex(index: number): CardTone {
  const i = Math.max(1, Math.floor(index)) - 1;
  return TONES[i % TONES.length];
}

/** 奇偶色差：同一色调下相邻两块深浅略有区别，更易分辨。 */
export function toneBg(tone: CardTone, index: number): string {
  return index % 2 === 0 ? tone.bgB : tone.bgA;
}
