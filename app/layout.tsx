import type { Metadata } from 'next';
import './style.css';

export const metadata: Metadata = { title: 'Kinday 宜夸', description: '每天抽一签，听一句实在的好话。', robots: { index: false } };

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
