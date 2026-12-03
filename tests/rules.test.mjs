import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayRule } from '../lib/rules.ts';
import { editorialDraw } from '../lib/content.ts';

// Independently transcribed day pillars from the HKO published calendar:
// https://www.hko.gov.hk/en/gts/astron2026/files/2026cal12.pdf
const december = [
  '己酉', '庚戌', '辛亥', '壬子', '癸丑', '甲寅', '乙卯', '丙辰', '丁巳', '戊午',
  '己未', '庚申', '辛酉', '壬戌', '癸亥', '甲子', '乙丑', '丙寅', '丁卯', '戊辰',
  '己巳', '庚午', '辛未', '壬申', '癸酉', '甲戌', '乙亥', '丙子', '丁丑', '戊寅',
  '己卯',
];

test('每日干支对应香港天文台年曆，含甲子轮转', () => {
  for (const [index, expected] of december.entries()) {
    const date = `2026-12-${String(index + 1).padStart(2, '0')}`;
    assert.equal(dayRule(date).ganzhi, expected, date);
  }
});

test('民用日期计算覆盖闰日、跨年与无效日期', () => {
  // HKO 2024 almanac, February 29:
  // https://www.hko.gov.hk/en/gts/astron2024/files/HKO_almanac_2024.pdf#page=10
  assert.equal(dayRule('2024-02-29').ganzhi, '癸亥');
  assert.equal(dayRule('2024-03-01').ganzhi, '甲子');
  assert.equal(dayRule('2027-01-01').ganzhi, '庚辰');
  assert.throws(() => dayRule('2026-02-29'), RangeError);
  assert.throws(() => dayRule('2026-12-32'), RangeError);
});

test('按日干映射编辑主题，自选星座只参与同主题选签', () => {
  const date = '2026-12-03';
  const draw = editorialDraw(date, 'guest', '处女座');
  assert.deepEqual(draw, editorialDraw(date, 'guest', '处女座'));
  assert.equal(draw.rule.element, '金');
  assert.equal(draw.rule.theme, '专注');
  assert.match(draw.basis, /辛亥日.*日干属金.*处女座.*建议由编辑设计/);
  assert.doesNotMatch(editorialDraw(date, 'guest').basis, /自选/);
  assert.ok(['单线推进', '记一笔功'].includes(draw.title));
});
