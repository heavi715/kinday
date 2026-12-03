'use client';

import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import type { Draw } from '../lib/content';
import type { Note } from '../lib/store';
import { api, ensureSession, retryWeChatLogin } from './client-api';
import { BlessingSquare, PublicationEditor } from './publication-ui';
import { isWeChatBrowser } from '../lib/environment';
import { useWeChat } from './use-wechat';

type Day = { date: string; draw: Draw | null; note: Note | null; pending: boolean };
type Profile = { zodiac: string | null; options: readonly string[] };
type HistoryDay = { date: string; hasDraw: number; hasNote: number };
const moods = ['顺利', '平常', '有点累'] as const;
const weeks = ['日', '一', '二', '三', '四', '五', '六'];

export default function Page() {
  const inWeChat = useWeChat();
  const [authenticated, setAuthenticated] = useState(false);
  const personal = inWeChat && authenticated;
  const [today, setToday] = useState<Day>();
  const [selected, setSelected] = useState<Day>();
  const [month, setMonth] = useState('');
  const [history, setHistory] = useState<HistoryDay[]>([]);
  const [tab, setTab] = useState<'today' | 'history' | 'square'>('today');
  const [mood, setMood] = useState<Note['mood']>('平常');
  const [body, setBody] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [pull, setPull] = useState(0);
  const [profile, setProfile] = useState<Profile>();
  const [savingProfile, setSavingProfile] = useState(false);
  const start = useRef<number | null>(null);
  const reveal = useRef<HTMLDivElement>(null);
  const initialized = useRef<Promise<Day> | undefined>(undefined);

  async function load() {
    initialized.current ??= ensureSession().then((signedIn) => {
      setAuthenticated(signedIn);
      return api<Day>('/draws/today');
    })
      .catch((error) => { initialized.current = undefined; throw error; });
    const day = await initialized.current;
    setToday(day);
    setMonth(day.date.slice(0, 7));
    setMood(day.note?.mood ?? '平常');
    setBody(day.note?.body ?? '');
    if (isWeChatBrowser(navigator.userAgent)) setProfile(await api<Profile>('/me/profile'));
  }

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'square') setTab('square');
    void load().catch((error: Error) => setStatus(error.message));
  }, []);

  useEffect(() => {
    if (!inWeChat || !month || tab !== 'history') return;
    let active = true;
    void api<{days: HistoryDay[]}>(`/calendar?month=${month}`)
      .then(({days}) => { if (active) setHistory(days); })
      .catch((error: Error) => { if (active) setStatus(error.message); });
    return () => { active = false; };
  }, [inWeChat, month, tab]);

  async function draw() {
    if (busy || !today || today.draw) return;
    setBusy(true);
    setStatus('');
    try {
      let day = await api<Day>('/draws/today', {method: 'POST'});
      for (let attempt = 0; day.pending && attempt < 12; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        day = await api<Day>('/days/' + day.date);
      }
      if (day.pending) throw new Error('签文仍在准备，请点击重试');
      setToday(day);
      requestAnimationFrame(() => reveal.current?.focus());
    } catch (error) { setStatus((error as Error).message); }
    finally { setBusy(false); setPull(0); }
  }

  function pointerDown(event: PointerEvent<HTMLButtonElement>) {
    start.current = event.clientY;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function pointerEnd(event: PointerEvent<HTMLButtonElement>) {
    const distance = start.current === null ? 0 : event.clientY - start.current;
    start.current = null;
    setPull(0);
    if (distance > 32) void draw();
  }

  async function changeZodiac(zodiac: string) {
    setSavingProfile(true);
    setStatus('');
    try {
      setProfile(await api<Profile>('/me/profile', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zodiac: zodiac || null }),
      }));
    } catch (error) { setStatus((error as Error).message); }
    finally { setSavingProfile(false); }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!today || busy) return;
    setStatus('');
    setBusy(true);
    try {
      setToday(await api<Day>('/journal/today?date=' + today.date, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({mood, body}),
      }));
      setStatus('今天的记录已存好。');
    } catch (error) { setStatus((error as Error).message); }
    finally { setBusy(false); }
  }

  function openMonth(offset: number) {
    const [year, index] = month.split('-').map(Number);
    const next = new Date(Date.UTC(year, index - 1 + offset, 1)).toISOString().slice(0, 7);
    setSelected(undefined);
    setHistory([]);
    setMonth(next);
  }

  const activeDate = today?.date;
  const date = activeDate ? new Date(activeDate + 'T00:00:00Z') : null;
  const monthDate = month ? new Date(month + '-01T00:00:00Z') : null;
  const span = monthDate ? new Date(Date.UTC(monthDate.getUTCFullYear(), monthDate.getUTCMonth() + 1, 0)).getUTCDate() : 0;
  return <>
    <header><div className="bar"><a href="/" className="logo">宜夸 <span>KINDAY</span></a>
      <nav aria-label="主导航">
        <button aria-current={tab === 'today' ? 'page' : undefined} onClick={() => { setTab('today'); setStatus(''); }}>今日</button>
        {personal && <button aria-current={tab === 'history' ? 'page' : undefined} onClick={() => { setTab('history'); setStatus(''); }}>我的日历</button>}
        <button aria-current={tab === 'square' ? 'page' : undefined} onClick={() => { setTab('square'); setStatus(''); }}>祝福广场</button>
      </nav></div></header>
    <main>
      {status && <p className="status" role="status">{status}</p>}
      {tab === 'square' ? <BlessingSquare/> : !today ? <p className="status">{status ? <button className="primary" onClick={() => { retryWeChatLogin(); setStatus(''); void load().catch((error: Error) => setStatus(error.message)); }}>重试</button> : '正在翻开日历…'}</p> :
      tab === 'today' ? <>
        <section className="today">
          <div className="intro">
            <p className="kicker"><span>✦</span> 每日夸夸日历</p>
            <h1>今天，<br/>听句好话。</h1>
            <p>工作已经够费劲了。抽一签，<br className="desktop"/>给今天留一点好意。</p>
            {date && <time dateTime={today.date}>{date.getUTCFullYear()} 年 {date.getUTCMonth() + 1} 月 {date.getUTCDate()} 日 · 星期{weeks[date.getUTCDay()]}</time>}
            {personal && profile && <label className="zodiac">我的星座
              <select value={profile.zodiac ?? ''} disabled={savingProfile || busy} onChange={(event) => { void changeZodiac(event.target.value); }}>
                <option value="">通用签</option>
                {profile.options.map((option) => <option key={option}>{option}</option>)}
              </select>
              {today.draw && <small>修改从下一次新签开始生效</small>}
            </label>}
          </div>
          <div className="machine">
            <div className="machine-label"><span>KINDAY PRESS</span><span>✦</span></div>
            <div className="slot">
              {today.draw ? <div className="ticket revealed" ref={reveal} tabIndex={-1}><Sign draw={today.draw}/></div> :
              <button className="ticket pull" disabled={busy || savingProfile} style={{transform: `translateY(${pull}px)`}}
                onPointerDown={pointerDown} onPointerMove={(event) => {
                  if (start.current !== null) setPull(Math.min(62, Math.max(0, event.clientY - start.current)));
                }} onPointerUp={pointerEnd} onPointerCancel={() => { start.current = null; setPull(0); }}
                onClick={(event) => { if (event.detail === 0) void draw(); }}>
                <span>今日签</span><strong>宜</strong><small>{busy ? '正在抽签…' : '往下拉 ↓'}</small>
              </button>}
            </div>
            {!today.draw && <button className="machine-button" onClick={draw} disabled={busy || savingProfile}>{busy ? '揭签中…' : '抽一张今日签'} <span>↓</span></button>}
          </div>
        </section>
        {personal && <section className="journal" aria-labelledby="journal-heading">
          <div><p className="kicker">日记</p><h2 id="journal-heading">给今天记一笔</h2><p>开心的、烦心的，都可以写。<br/>记录仅自己可见，使用同一微信登录即可查看。</p></div>
          <div>
          <form onSubmit={save}>
            <fieldset><legend>今天过得怎么样？</legend>
              {moods.map((value) => <label key={value} className={value === mood ? 'chosen' : ''}><input type="radio" name="mood" value={value} checked={value === mood} onChange={() => setMood(value)}/>{value}</label>)}
            </fieldset>
            <textarea aria-label="今天的记录" value={body} onChange={(event) => setBody(event.target.value)} rows={4} maxLength={2000} placeholder="今天，有什么想记下来的？" required/>
            <button className="primary" disabled={busy || !body.trim()}>保存记录</button>
          </form>
          {today.note && <PublicationEditor key={today.date} date={today.date}/>}
          </div>
        </section>}
      </> : personal && <section className="history">
        <p className="kicker">历史日历</p><h1>我的日历</h1>
        <div className="calendar">
          <div className="month"><button aria-label="上个月" onClick={() => openMonth(-1)}>←</button><h2>{month.replace('-', ' 年 ')} 月</h2><button aria-label="下个月" onClick={() => openMonth(1)} disabled={month >= today.date.slice(0, 7)}>→</button></div>
          <div className="grid">
            {weeks.map((week) => <span key={week}>{week}</span>)}
            {Array.from({length: monthDate?.getUTCDay() ?? 0}, (_, index) => <span key={'blank-' + index}/>)}
            {Array.from({length: span}, (_, index) => {
              const day = month + '-' + String(index + 1).padStart(2, '0');
              const marked = history.some((item) => item.date === day);
              return <button key={day} className={marked ? 'marked' : ''} aria-label={day + (marked ? ' 有记录' : '')}
                aria-pressed={selected?.date === day} disabled={day > today.date}
                onClick={() => {
                  setStatus('');
                  void api<Day>('/days/' + day).then(setSelected).catch((error: Error) => setStatus(error.message));
                }}>{index + 1}</button>;
            })}
          </div>
        </div>
        {selected && selected.date.startsWith(month) && <div className="history-result"><h2>{selected.date}</h2>
          {selected.draw && <Sign draw={selected.draw}/>}
          {selected.note && <div className="saved">
            <strong>心情 · {selected.note.mood}</strong><p>{selected.note.body}</p>
            <PublicationEditor key={selected.date} date={selected.date}/>
          </div>}
          {!selected.draw && !selected.note && <p>这一天还没有签文或日记。</p>}
        </div>}
      </section>}
    </main>
    <footer>宜夸 <span>·</span> A little kindness, every day.</footer>
  </>;
}

function Sign({ draw }: { draw: Draw }) {
  return <div className="sign">
    <h2>{draw.title}</h2>
    <dl><div><dt>宜</dt><dd>{draw.suitable}</dd></div><div><dt>忌</dt><dd>{draw.avoid}</dd></div></dl>
    <p className="caption">大实话夸夸</p><blockquote>{draw.praise}</blockquote>
    <p className="action"><strong>试一试</strong> {draw.action}</p>
    <small>{draw.basis}{draw.source === 'ai' && ' 夸夸由 AI 润色。'}</small>
  </div>;
}
