const { api } = require('../../utils/api');
function monthAt(month, offset) {
  const [year, index] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, index - 1 + offset, 1));
  return date.toISOString().slice(0, 7);
}
function calendar(month, history, today, selected) {
  const [year, index] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, index - 1, 1));
  const count = new Date(Date.UTC(year, index, 0)).getUTCDate();
  const cells = Array.from({ length: first.getUTCDay() }, (_, i) => ({ key: 'blank-' + i, blank: true }));
  for (let number = 1; number <= count; number++) {
    const date = month + '-' + String(number).padStart(2, '0');
    cells.push({ key: date, date, number, marked: history.some((day) => day.date === date), future: date > today, selected: date === selected });
  }
  return cells;
}
Page({
  data: { today: '', month: '', monthLabel: '', weeks: ['日', '一', '二', '三', '四', '五', '六'], days: [], selected: null, loading: false, selecting: false, status: '', canNext: false },
  onShow() { this._visible = true; void this.load(); },
  onHide() { this._visible = false; },
  onUnload() { this._visible = false; this._version = (this._version || 0) + 1; },
  async load() {
    if (this.data.loading) return;
    const version = this._version = (this._version || 0) + 1;
    this.setData({ loading: true, status: '' });
    try {
      const day = await api('/draws/today');
      const month = this.data.month || day.date.slice(0, 7);
      const { days } = await api('/calendar?month=' + month);
      if (!this._visible || this._version !== version) return;
      this._history = days;
      this.setData({ today: day.date, month, monthLabel: month.replace('-', ' 年 ') + ' 月', days: calendar(month, days, day.date, this.data.selected && this.data.selected.date), canNext: month < day.date.slice(0, 7) });
      if (this.data.selected) await this.selectDate(this.data.selected.date);
    } catch (error) { if (this._visible && this._version === version) this.setData({ status: error.message }); }
    finally { if (this._version === version) this.setData({ loading: false }); }
  },
  previous() { this.move(-1); },
  next() { if (this.data.canNext) this.move(1); },
  move(offset) {
    if (!this.data.month || this.data.loading || this.data.selecting) return;
    this.setData({ month: monthAt(this.data.month, offset), selected: null, days: [] });
    void this.load();
  },
  select(event) { void this.selectDate(event.currentTarget.dataset.date); },
  async selectDate(date) {
    if (!date || date > this.data.today || this.data.selecting) return;
    const month = this.data.month;
    this.setData({ selecting: true, status: '' });
    try {
      const day = await api('/days/' + date);
      if (!this._visible || this.data.month !== month) return;
      this.setData({ selected: day, days: calendar(month, this._history || [], this.data.today, date) });
    } catch (error) { if (this._visible) this.setData({ status: error.message }); }
    finally { this.setData({ selecting: false }); }
  },
  shareRecord() { if (this.data.selected && this.data.selected.note) wx.navigateTo({ url: '/pages/publication/index?date=' + this.data.selected.date }); },
});
