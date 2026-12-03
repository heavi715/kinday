const { api } = require('../../utils/api');
const blessings = ['愿你顺利', '给你一点勇气', '今天辛苦了'];
const reasons = ['垃圾信息', '骚扰或攻击', '泄露隐私', '其他不适当内容'];
Page({
  data: { post: null, loaded: false, loading: false, busy: false, status: '', reported: false, blessings },
  onLoad(options) { this._token = /^[A-Za-z0-9_-]{32}$/.test(options.token || '') ? options.token : ''; },
  onShow() {
    this._visible = true;
    void this.load();
    this._timer = setInterval(() => { void this.load(); }, 30_000);
  },
  onHide() { this.stop(); },
  onUnload() { this.stop(); },
  stop() { this._visible = false; clearInterval(this._timer); this._version = (this._version || 0) + 1; },
  missing() {
    this.setData({ post: null, loaded: true, status: '这条分享已撤回、下架或不存在。' });
    wx.hideShareMenu();
  },
  async load() {
    if (this.data.loading || this.data.busy) return;
    if (!this._token) { this.missing(); return; }
    const version = this._version = (this._version || 0) + 1;
    this.setData({ loading: true });
    wx.hideShareMenu();
    try {
      const post = await api('/publications/' + this._token, {}, { auth: false });
      if (!this._visible || version !== this._version) return;
      this.setData({ post, loaded: true, status: '' });
      wx.showShareMenu({ menus: ['shareAppMessage'] });
    } catch (error) {
      if (!this._visible || version !== this._version) return;
      if (error.status === 404) this.missing();
      else this.setData({ post: null, loaded: true, status: error.message });
    } finally {
      this.setData({ loading: false });
      if (this._visible && version !== this._version) void this.load();
    }
  },
  async act(action) {
    if (this.data.busy || this.data.loading || !this.data.post) return;
    this.setData({ busy: true, status: '' });
    try { await action(); }
    catch (error) {
      if (this._visible) {
        if (error.status === 404) this.missing();
        else this.setData({ status: error.message });
      }
    } finally { this.setData({ busy: false }); }
  },
  bless(event) {
    const type = event.currentTarget.dataset.type;
    if (!blessings.includes(type) || !this.data.post || this.data.post.isOwner) return;
    return this.act(async () => {
      const post = await api('/publications/' + this._token + '/blessing', { method: 'PUT', data: { type } });
      if (this._visible) this.setData({ post, status: '祝福已送达。' });
    });
  },
  report() {
    if (this.data.busy || this.data.reported || !this.data.post || this.data.post.isOwner) return;
    wx.showActionSheet({ itemList: reasons, success: ({ tapIndex }) => {
      if (!this._visible || !reasons[tapIndex] || this.data.reported) return;
      void this.act(async () => {
        await api('/publications/' + this._token + '/reports', { method: 'POST', data: { reason: reasons[tapIndex] } });
        if (this._visible) this.setData({ reported: true, status: '举报已提交。' });
      });
    } });
  },
  home() { wx.switchTab({ url: '/pages/today/index' }); },
  onShareAppMessage() {
    return { title: '宜夸 · 送你一点好意', path: this.data.post ? '/pages/share/index?token=' + this._token : '/pages/today/index' };
  },
});
