export const reportReasons = ['垃圾信息', '骚扰或攻击', '泄露隐私', '其他不适当内容'] as const;
export type ReportReason = (typeof reportReasons)[number];
export type ReportDecision = 'dismiss' | 'hide';
export type ReportItem = {
  token: string;
  date: string;
  body: string;
  reportCount: number;
  reasons: { reason: ReportReason; count: number }[];
  lastReportedAt: string;
};
