'use client';

import { useRef, useState, type FormEvent } from 'react';
import { api, jsonBody, RequestError } from '../../client-api';
import type { ReportItem } from '../../../lib/report-contract';
import styles from './style.module.css';

type Decision = 'dismiss' | 'hide';

const reportedAtFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'medium',
  timeStyle: 'short',
});

export default function ReportsPage() {
  const credential = useRef('');
  const [input, setInput] = useState('');
  const [reports, setReports] = useState<ReportItem[]>();
  const [confirm, setConfirm] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  function lock() {
    credential.current = '';
    setReports(undefined);
    setConfirm(undefined);
  }

  function handleError(cause: unknown) {
    if (cause instanceof RequestError) {
      if ([401, 403, 503].includes(cause.status)) lock();
      setError(cause.message);
    } else {
      setError('无法连接审核服务，请稍后重试。');
    }
  }

  async function readReports(token: string) {
    const { reports } = await api<{ reports: ReportItem[] }>('/admin/reports', {
      headers: { Authorization: 'Bearer ' + token },
    });
    setReports(reports);
    setConfirm(undefined);
  }

  async function openQueue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !input.trim()) return;
    setBusy(true);
    setError('');
    setFeedback('');
    const token = input.trim();
    setInput('');
    try {
      await readReports(token);
      credential.current = token;
    } catch (cause) {
      handleError(cause);
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    if (busy) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      await readReports(credential.current);
    } catch (cause) {
      handleError(cause);
    } finally {
      setBusy(false);
    }
  }

  async function decide(token: string, decision: Decision) {
    if (busy) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const request = jsonBody('POST', { decision });
      await api('/admin/reports/' + encodeURIComponent(token) + '/decision', {
        ...request,
        headers: { ...request.headers, Authorization: 'Bearer ' + credential.current },
      });
      setReports((items) => items?.filter((report) => report.token !== token));
      setConfirm(undefined);
      setFeedback(decision === 'hide' ? '分享已下架。' : '举报已驳回。');
    } catch (cause) {
      handleError(cause);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <header><div className="bar">
      <a href="/" className="logo">宜夸 <span>KINDAY</span></a>
      <nav aria-label="主导航"><a href="/">回到日历</a></nav>
    </div></header>
    <main className={styles.layout}>
      <p className="kicker">本地运营</p>
      <h1>举报审核</h1>
      {reports === undefined ? <form className={styles.login} onSubmit={(event) => void openQueue(event)}>
        <label htmlFor="admin-token">管理员令牌</label>
        <input id="admin-token" type="password" autoComplete="off" spellCheck={false}
          value={input} onChange={(event) => setInput(event.target.value)} required/>
        <button type="submit" className="primary" disabled={busy || !input.trim()}>查看举报</button>
      </form> : <>
        <div className={styles.controls}>
          <p>待处理的公开记录 <strong>{reports.length}</strong> 条</p>
          <div className="publication-actions">
            <button type="button" className="secondary" onClick={() => void refresh()} disabled={busy}>刷新</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => {
              lock();
              setFeedback('');
              setError('');
            }}>退出审核</button>
          </div>
        </div>
        {reports.length === 0 ? <p className={styles.empty}>目前没有待处理举报。</p> :
          <ul className={styles.queue}>
            {reports.map((report) => <li className="public-card" key={report.token}>
              <h2 className={styles.reportTitle}>{report.date} 的分享</h2>
              <p className="public-body">{report.body}</p>
              <p className="publication-meta">{report.reportCount} 次举报</p>
              <ul className={styles.reasons} aria-label="举报原因">
                {report.reasons.map(({ reason, count }) => <li key={reason}>{reason} · {count}</li>)}
              </ul>
              <p className="support-text">最近举报 <time dateTime={report.lastReportedAt}>{reportedAtFormat.format(new Date(report.lastReportedAt))}</time></p>
              {confirm === report.token ? <div className="revoke-confirm">
                <p>下架后，原分享链接和广场会停止展示该内容。作者的日记仍会保留。</p>
                <div className="publication-actions">
                  <button type="button" className="primary" disabled={busy} onClick={() => void decide(report.token, 'hide')}>确认下架</button>
                  <button type="button" className="secondary" disabled={busy} onClick={() => setConfirm(undefined)}>取消</button>
                </div>
              </div> : <div className="publication-actions">
                <button type="button" className="secondary" disabled={busy} onClick={() => void decide(report.token, 'dismiss')}>驳回举报</button>
                <button type="button" className="secondary" disabled={busy} onClick={() => setConfirm(report.token)}>下架分享</button>
              </div>}
            </li>)}
          </ul>}
      </>}
      {error && <p role="alert" className="status">{error}</p>}
      {feedback && <p role="status" className="status">{feedback}</p>}
    </main>
    <footer>宜夸 <span>·</span> A little kindness, every day.</footer>
  </>;
}
