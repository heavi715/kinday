const { api } = require('../../utils/api');
Page({
  data: { posts: [], loaded: false, loading: false, status: '' },
  onShow() { this._visible = true; void this.load(); },
  onHide() { this._visible = false; },
  onUnload() { this._visible = false; },
  onPullDownRefresh() { void this.load().finally(() => wx.stopPullDownRefresh()); },
  async load() {
    if (this.data.loading) return;
    this.setData({ loading: true, status: '' });
    try {
      const { posts } = await api('/square', {}, { auth: false });
      if (this._visible) this.setData({ posts, loaded: true });
    } catch (error) { if (this._visible) this.setData({ status: error.message }); }
    finally { this.setData({ loading: false }); }
  },
  open(event) { const token = event.currentTarget.dataset.token; if (/^[A-Za-z0-9_-]{32}$/.test(token)) wx.navigateTo({ url: '/pages/share/index?token=' + token }); },
});
