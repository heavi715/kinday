'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { blessings as blessingKinds, type Blessing, type Preview, type PublicPost, type Visibility } from '../lib/publication-contract';
import { reportReasons, type ReportReason } from '../lib/report-contract';
import { api, ensureSession, jsonBody, RequestError, retryWeChatLogin } from './client-api';
import { useWeChat } from './use-wechat';

export function PublicationEditor({ date }: { date: string }) {
  const [post, setPost] = useState<PublicPost | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [visibility, setVisibility] = useState<Visibility>('link_only');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [status, setStatus] = useState('');
  const [refresh, setRefresh] = useState(0);
  const linkField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    api<{ post: PublicPost | null }>('/me/publications?date=' + date, { signal: controller.signal })
      .then(({ post }) => { if (!controller.signal.aborted) setPost(post); })
      .catch((error: Error) => { if (!controller.signal.aborted) setStatus(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [date, refresh]);

  async function run(action: () => Promise<void>) {
    setStatus('');
    setBusy(true);
    try { await action(); }
    catch (error) { setStatus((error as Error).message); }
    finally { setBusy(false); }
  }

  const pagePath = post ? '/share/' + post.token : '';
  const shareUrl = pagePath && typeof window !== 'undefined' ? new URL(pagePath, window.location.origin).href : '';
  async function copy() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setStatus('链接已复制。');
    } catch {
      linkField.current?.focus();
      linkField.current?.select();
      setStatus('已选中文本，可以手动复制。');
    }
  }

  return <section className="publication-editor" aria-label="日记分享" aria-busy={loading || busy}>
    {post ? <>
      <p className="publication-meta">{post.visibility === 'square' ? '已发布到广场' : '已生成分享链接'} · {post.blessingCount} 份祝福</p>
      <label className="share-url">分享链接
        <input ref={linkField} readOnly value={shareUrl} onFocus={(event) => event.currentTarget.select()}/>
      </label>
      <div className="publication-actions">
        <a className="text-action" href={pagePath}>查看分享页</a>
        <button className="secondary" type="button" onClick={() => void copy()}>复制链接</button>
        <button className="secondary" type="button" disabled={busy} onClick={() => setConfirmRevoke(!confirmRevoke)}>撤回分享</button>
      </div>
      {confirmRevoke && <div className="revoke-confirm">
        <p>撤回后，原链接和广场将不再展示这条记录。</p>
        <div className="publication-actions">
          <button className="primary" type="button" disabled={busy} onClick={() => void run(async () => {
            await api('/publications/' + post.token, { method: 'DELETE' });
            setPost(null);
            setConfirmRevoke(false);
            setVisibility('link_only');
            setStatus('分享已撤回，日记仍保存在日历里。');
          })}>确认撤回</button>
          <button className="secondary" type="button" disabled={busy} onClick={() => setConfirmRevoke(false)}>取消</button>
        </div>
      </div>}
      <p className="support-text">修改日记后，已分享的版本保持原样。</p>
    </> : preview ? <>
      <h3>分享预览</h3>
      <p className="public-body">{preview.body}</p>
      <fieldset className="visibility-options">
        <legend>谁可以看见？</legend>
        <label className="visibility-option"><input type="radio" name="visibility" checked={visibility === 'link_only'}
          onChange={() => setVisibility('link_only')} disabled={busy}/>仅通过链接</label>
        <label className="visibility-option"><input type="radio" name="visibility" checked={visibility === 'square'}
          onChange={() => setVisibility('square')} disabled={busy}/>发布到广场</label>
      </fieldset>
      <p className="support-text">{visibility === 'square' ? '广场访客和获得链接的人都能看到。' : '任何获得链接的人都能看到。'}</p>
      <div className="publication-actions">
        <button className="primary" type="button" disabled={busy} onClick={() => void run(async () => {
          try {
            const next = await api<PublicPost>('/publications', jsonBody('POST', { ...preview, visibility }));
            setPost(next);
            setPreview(null);
            setStatus('分享已发布。');
          } catch (error) {
            if (error instanceof RequestError && error.status === 409) {
              setPreview(null);
              setRefresh((value) => value + 1);
            }
            throw error;
          }
        })}>{busy ? '正在发布…' : '确认发布'}</button>
        <button className="secondary" type="button" disabled={busy} onClick={() => setPreview(null)}>取消</button>
      </div>
    </> : <button className="secondary" type="button" disabled={loading || busy} onClick={() => void run(async () => {
      const next = await api<Preview>('/publications/preview?date=' + date);
      setVisibility('link_only');
      setPreview(next);
    })}>预览分享</button>}
    {status && <p className="publication-status" role="status">{status}</p>}
  </section>;
}

let pendingGuest: Promise<unknown> | undefined;

function ensureGuest() {
  pendingGuest ??= ensureSession().finally(() => {
    pendingGuest = undefined;
  });
  return pendingGuest;
}

function PublicActions({ post, onChange, onMissing }: {
  post: PublicPost;
  onChange: (post: PublicPost) => void;
  onMissing: () => void;
}) {
  const inWeChat = useWeChat();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const [reported, setReported] = useState(false);
  const [reason, setReason] = useState<ReportReason | ''>('');
  const requestActive = useRef(false);

  async function run(action: () => Promise<void>) {
    if (requestActive.current) return;
    requestActive.current = true;
    setBusy(true);
    setStatus('');
    try {
      retryWeChatLogin();
      await ensureGuest();
      await action();
    } catch (error) {
      if (error instanceof RequestError && error.status === 404) onMissing();
      else setStatus((error as Error).message);
    } finally {
      requestActive.current = false;
      setBusy(false);
    }
  }

  function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reason || reported) return;
    void run(async () => {
      await api<{ ok: true }>('/publications/' + post.token + '/reports', jsonBody('POST', { reason }));
      setReported(true);
      setReportOpen(false);
      setStatus('举报已提交。');
    });
  }

  return <div className="blessings">
    <p className="publication-meta">{post.blessingCount} 份祝福</p>
    {inWeChat && !post.isOwner && <>
      <div className="publication-actions" role="group" aria-label="送一份愿力">
        {blessingKinds.map((type) => <button type="button" key={type} className="secondary" disabled={busy}
          aria-pressed={post.ownBlessing === type} onClick={() => void run(async () => {
            onChange(await api<PublicPost>('/publications/' + post.token + '/blessing', jsonBody('PUT', { type })));
            setStatus('祝福已送达。');
          })}>{type}</button>)}
      </div>
      {!reported && <button className="report-toggle" type="button" aria-expanded={reportOpen} disabled={busy}
        onClick={() => { setReportOpen(!reportOpen); setStatus(''); }}>举报</button>}
      {reportOpen && <form className="report-form" onSubmit={submitReport}>
        <label>举报原因
          <select required value={reason} disabled={busy} onChange={(event) => {
            const selected = event.currentTarget.value;
            setReason(reportReasons.find((item) => item === selected) ?? '');
          }}>
            <option value="">请选择</option>
            {reportReasons.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        <div className="publication-actions">
          <button className="primary" type="submit" disabled={busy || !reason}>提交举报</button>
          <button className="secondary" type="button" disabled={busy} onClick={() => { setReportOpen(false); setStatus(''); }}>取消</button>
        </div>
      </form>}
    </>}
    {status && <p className="publication-status" role="status">{status}</p>}
  </div>;
}

function PublicCard({ post, details, onChange, onMissing }: {
  post: PublicPost;
  details?: boolean;
  onChange: (post: PublicPost) => void;
  onMissing: () => void;
}) {
  return <article className="public-card">
    <div className="public-card-top"><time dateTime={post.date}>{post.date}</time>
      {!details && <a className="text-action" href={'/share/' + post.token}>查看分享</a>}
    </div>
    <p className="public-body">{post.body}</p>
    <PublicActions post={post} onChange={onChange} onMissing={onMissing}/>
  </article>;
}

function useVisibleRefresh() {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') setVersion((value) => value + 1); };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return [version, () => setVersion((value) => value + 1)] as const;
}

export function BlessingSquare() {
  const [posts, setPosts] = useState<PublicPost[]>();
  const [error, setError] = useState('');
  const [refresh, reload] = useVisibleRefresh();

  useEffect(() => {
    const controller = new AbortController();
    api<{ posts: PublicPost[] }>('/square', { signal: controller.signal })
      .then(({ posts }) => { if (!controller.signal.aborted) { setPosts(posts); setError(''); } })
      .catch((error: Error) => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [refresh]);

  return <section className="public-section">
    <p className="kicker">愿力</p><h1>祝福广场</h1>
    <p className="support-text">读一段上班日常，送对方一句好话。</p>
    {error ? <p role="status">{error} <button className="secondary" onClick={reload}>重试</button></p> :
      !posts ? <p role="status">正在打开广场…</p> :
      posts.length === 0 ? <p>还没有公开记录。</p> :
      <div className="public-list">{posts.map((post) => <PublicCard post={post} key={post.token}
        onMissing={() => setPosts((current) => current?.filter((item) => item.token !== post.token))}
        onChange={(change) => setPosts((current) => current?.map((item) => item.token === change.token ? change : item))}/>)}</div>}
  </section>;
}

export function SharedRecord({ token }: { token: string }) {
  const inWeChat = useWeChat();
  const [post, setPost] = useState<PublicPost | null>();
  const [error, setError] = useState('');
  const [refresh, reload] = useVisibleRefresh();

  useEffect(() => {
    const controller = new AbortController();
    api<PublicPost>('/publications/' + encodeURIComponent(token), { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) { setPost(value); setError(''); } })
      .catch((error: Error) => {
        if (controller.signal.aborted) return;
        if (error instanceof RequestError && error.status === 404) {
          setPost(null);
          setError('');
        } else {
          setPost(undefined);
          setError(error.message);
        }
      });
    return () => controller.abort();
  }, [token, refresh]);

  return <section className="public-section">
    <p className="kicker">宜夸日记</p><h1>分享记录</h1>
    {error ? <p role="status">{error} <button className="secondary" onClick={reload}>重试</button></p> :
      post === null ? <p role="status">这条分享已撤回、下架或不存在。</p> :
      !post ? <p role="status">正在打开记录…</p> :
      <PublicCard post={post} details onChange={setPost} onMissing={() => setPost(null)}/>}
    <a className="text-action share-return" href="/">{inWeChat ? '回到我的宜夸日历' : '抽一张今日签'}</a>
  </section>;
}
