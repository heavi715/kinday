const { api } = require('../../utils/api');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
Page({
  data: { day: null, dateLabel: '', mood: '平常', body: '', moods: ['顺利', '平常', '有点累'], zodiacOptions: ['通用签'], zodiacIndex: 0,
    loading: false, busy: false, savingProfile: false, status: '', dirty: false, staleDraft: false },
  onShow() { this._visible = true; void this.load(); },
  onHide() { this._visible = false; },
  onUnload() { this._visible = false; },
  async load() {
    if (this._loading || this.data.busy) return;
    this._loading = true;
    this.setData({ loading: true, status: '' });
    const version = this._draftVersion || 0;
    try {
      const [day, profile] = await Promise.all([api('/draws/today'), api('/me/profile')]);
      if (!this._visible) return;
      const options = ['通用签'].concat(profile.options);
      const update = { day, dateLabel: day.date.replace(/-/g, ' / '), zodiacOptions: options, zodiacIndex: Math.max(0, options.indexOf(profile.zodiac || '通用签')) };
      if (!this.data.dirty && (this._draftVersion || 0) === version) {
        Object.assign(update, { mood: day.note ? day.note.mood : '平常', body: day.note ? day.note.body : '', staleDraft: false });
      } else if (this.data.day && this.data.day.date !== day.date) {
        Object.assign(update, { staleDraft: true, status: '日期已更新，未保存的草稿已保留。请先复制草稿，再开始新一天的记录。' });
      }
      this.setData(update);
    } catch (error) { if (this._visible) this.setData({ status: error.message || '打开失败，请重试。' }); }
    finally { this._loading = false; if (this._visible) this.setData({ loading: false }); }
  },
  editBody(event) { this._draftVersion = (this._draftVersion || 0) + 1; this.setData({ body: event.detail.value, dirty: true }); },
  chooseMood(event) { this._draftVersion = (this._draftVersion || 0) + 1; this.setData({ mood: event.currentTarget.dataset.mood, dirty: true }); },
  async changeZodiac(event) {
    if (this.data.busy || this.data.savingProfile) return;
    const index = Number(event.detail.value);
    this.setData({ savingProfile: true, status: '' });
    try {
      await api('/me/profile', { method: 'PUT', data: { zodiac: index ? this.data.zodiacOptions[index] : null } });
      if (this._visible) this.setData({ zodiacIndex: index });
    } catch (error) { if (this._visible) this.setData({ status: error.message }); }
    finally { if (this._visible) this.setData({ savingProfile: false }); }
  },
  async draw() {
    if (this.data.busy || this.data.savingProfile || !this.data.day || this.data.day.draw) return;
    this.setData({ busy: true, status: '' });
    try {
      let day = await api('/draws/today', { method: 'POST' });
      for (let attempt = 0; day.pending && attempt < 12; attempt++) {
        await pause(400);
        if (!this._visible) return;
        day = await api('/days/' + day.date);
      }
      if (!this._visible) return;
      if (day.pending) throw new Error('签文仍在准备，请稍后再试。');
      this.setData({ day });
    } catch (error) { if (this._visible) this.setData({ status: error.message }); }
    finally { this.setData({ busy: false }); }
  },
  async save() {
    if (this.data.busy || !this.data.day || !this.data.body.trim() || this.data.staleDraft) return;
    const version = this._draftVersion || 0;
    const date = this.data.day.date;
    this.setData({ busy: true, status: '' });
    try {
      const day = await api('/journal/today?date=' + date, { method: 'PUT', data: { mood: this.data.mood, body: this.data.body.trim() } });
      if (!this._visible) return;
      this.setData({ day, status: '今天的记录已存好。', dirty: (this._draftVersion || 0) !== version });
    } catch (error) { if (this._visible) this.setData({ status: error.message }); }
    finally { this.setData({ busy: false }); }
  },
  shareRecord() { if (this.data.day && this.data.day.note) wx.navigateTo({ url: '/pages/publication/index?date=' + this.data.day.date }); },
  copyDraft() { wx.setClipboardData({ data: this.data.body }); },
  resetDraft() {
    wx.showModal({ title: '开始今天的记录', content: '将清除当前未保存的草稿，请确认已复制需要保留的文字。', success: ({ confirm }) => {
      if (!confirm) return;
      this._draftVersion = (this._draftVersion || 0) + 1;
      const note = this.data.day && this.data.day.note;
      this.setData({ dirty: false, staleDraft: false, body: note ? note.body : '', mood: note ? note.mood : '平常', status: '' });
    } });
  },
});
