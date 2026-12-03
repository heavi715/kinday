const { api } = require('../../utils/api');
const { apiBase } = require('../../config');
Page({
  data: { date: '', post: null, preview: null, visibility: 'link_only', loading: false, busy: false, loaded: false, status: '' },
  onLoad(options) {
    const date = options.date || '';
    const value = new Date(date + 'T00:00:00Z');
    this._date = /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(value.getTime()) && value.toISOString().slice(0, 10) === date ? date : '';
    this.setData({ date: this._date });
  },
  onShow() { this._visible = true; void this.load(); },
  onHide() { this._visible = false; this._version = (this._version || 0) + 1; },
  onUnload() { this.onHide(); },
  async load() {
    if (this.data.loading || this.data.busy) return;
    wx.hideShareMenu();
    if (!this._date) { this.setData({ status: '日期无效，请从日历重新进入。' }); return; }
    const version = this._version = (this._version || 0) + 1;
    this.setData({ loading: true, preview: null, status: '' });
    try {
      const { post } = await api('/me/publications?date=' + this._date);
      if (!this._visible || version !== this._version) return;
      this.setData({ post, loaded: true });
      if (post) wx.showShareMenu({ menus: ['shareAppMessage'] });
    } catch (error) { if (this._visible && version === this._version) this.setData({ post: null, loaded: false, status: error.message }); }
    finally {
      this.setData({ loading: false });
      if (this._visible && version !== this._version) void this.load();
    }
  },
  async run(action) {
    if (this.data.busy || this.data.loading || !this._date) return;
    this.setData({ busy: true, status: '' });
    try { await action(); }
    catch (error) { if (this._visible) this.setData({ status: error.message }); }
    finally { this.setData({ busy: false }); }
  },
  preview() {
    return this.run(async () => {
      const preview = await api('/publications/preview?date=' + this._date);
      if (this._visible) this.setData({ preview, visibility: 'link_only' });
    });
  },
  choose(event) { if (!this.data.busy && ['link_only', 'square'].includes(event.detail.value)) this.setData({ visibility: event.detail.value }); },
  cancel() { if (!this.data.busy) this.setData({ preview: null }); },
  publish() {
    if (!this.data.preview || this.data.post) return;
    return this.run(async () => {
      try {
        const post = await api('/publications', { method: 'POST', data: { ...this.data.preview, visibility: this.data.visibility } });
        if (this._visible) { this.setData({ post, preview: null, status: '分享已发布。' }); wx.showShareMenu({ menus: ['shareAppMessage'] }); }
      } catch (error) {
        if (error.status === 409 && this._visible) {
          this.setData({ preview: null });
          const { post } = await api('/me/publications?date=' + this._date);
          if (this._visible) { this.setData({ post }); if (post) wx.showShareMenu({ menus: ['shareAppMessage'] }); }
        }
        throw error;
      }
    });
  },
  revoke() {
    if (!this.data.post || this.data.busy) return;
    const token = this.data.post.token;
    wx.showModal({ title: '撤回分享', content: '原链接和广场将不再展示这条记录，私密日记仍然保留。', success: ({ confirm }) => {
      if (!confirm || !this._visible || !this.data.post || this.data.post.token !== token) return;
      void this.run(async () => {
        await api('/publications/' + token, { method: 'DELETE' });
        if (this._visible) { this.setData({ post: null, preview: null, visibility: 'link_only', status: '分享已撤回。' }); wx.hideShareMenu(); }
      });
    } });
  },
  open() { if (this.data.post) wx.navigateTo({ url: '/pages/share/index?token=' + this.data.post.token }); },
  copy() { if (this.data.post) wx.setClipboardData({ data: apiBase.replace(/\/api\/v1$/, '') + '/share/' + this.data.post.token }); },
  onShareAppMessage() {
    return { title: '宜夸 · 送你一点好意', path: this.data.post ? '/pages/share/index?token=' + this.data.post.token : '/pages/today/index' };
  },
});
