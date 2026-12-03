const stems = '甲乙丙丁戊己庚辛壬癸';
const branches = '子丑寅卯辰巳午未申酉戌亥';
const elements = ['木', '火', '土', '金', '水'] as const;
export type Element = (typeof elements)[number];

export const zodiacs = [
  '白羊座', '金牛座', '双子座', '巨蟹座', '狮子座', '处女座',
  '天秤座', '天蝎座', '射手座', '摩羯座', '水瓶座', '双鱼座',
] as const;
export type Zodiac = (typeof zodiacs)[number];

const themes: Record<Element, string> = {
  木: '开始', 火: '沟通', 土: '交付', 金: '专注', 水: '调整节奏',
};

const dayMs = 86_400_000;
// Verified 甲子 civil date in the Hong Kong Observatory December 2026 calendar.
const cycleAnchor = Date.UTC(2026, 11, 16);

export function dayRule(date: string) {
  // The input is already an Asia/Shanghai date label. UTC arithmetic simply
  // counts dates without introducing a second timezone conversion.
  const value = new Date(date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(value.getTime()) ||
      value.toISOString().slice(0, 10) !== date || date.startsWith('0000')) {
    throw new RangeError('Invalid civil date');
  }
  const elapsed = (value.getTime() - cycleAnchor) / dayMs;
  const index = ((elapsed % 60) + 60) % 60;
  const stemIndex = index % stems.length;
  const element = elements[Math.floor(stemIndex / 2)];
  return {
    version: 'daily-stem-v1',
    ganzhi: stems[stemIndex] + branches[index % branches.length],
    element,
    theme: themes[element],
  };
}
