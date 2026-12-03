import { createHash } from 'node:crypto';
import { dayRule, type Element, type Zodiac } from './rules.ts';

export type Draw = {
  title: string;
  suitable: string;
  avoid: string;
  praise: string;
  action: string;
  basis: string;
  source: 'editor' | 'ai';
  rule?: ReturnType<typeof dayRule>;
};

type EditorialCard = Omit<Draw, 'basis' | 'source' | 'rule'>;

const cards: readonly EditorialCard[] = [
  {
    title: '开个小头',
    suitable: '先做最卡的那件事的一小步',
    avoid: '等到状态完美才开始',
    praise: '如果你今天肯给一件难事十分钟，已经值得夸了。最费劲的往往是把文件打开、让事情有个开头。',
    action: '给最卡的任务设十分钟计时，只写第一步。',
  },
  {
    title: '先问一句',
    suitable: '开工前确认交付标准',
    avoid: '把没说清的要求全靠猜',
    praise: '能在动手前发现有件事还没说清楚，是你在替自己和同事省返工。那句看似简单的问题，有时比埋头干一小时更管用。',
    action: '找出一项模糊要求，问对方做到什么程度就算完成。',
  },
  {
    title: '留点力气',
    suitable: '给任务之间留一点空档',
    avoid: '把日程排到一分不剩',
    praise: '如果你发现下午容易累，愿意提前给自己留十分钟，这是对节奏有数。工作一天需要力气，回家以后也要用。',
    action: '在两件紧挨的事之间留十分钟，站起来走走。',
  },
  {
    title: '交个初稿',
    suitable: '拿着能讨论的版本征求反馈',
    avoid: '在方向不明时反复抠细节',
    praise: '如果你把脑子里还挺乱的东西整理成一份能讨论的稿子，这份进展值得算数。别人已经可以给你有用的意见了。',
    action: '圈出初稿里最没把握的一处，只问一个具体问题。',
  },
  {
    title: '边界清楚',
    suitable: '接新任务前核对优先级',
    avoid: '没看排期就答应全做',
    praise: '能把手头已有的事讲清楚，是很实在的靠谱。对方知道你能在什么时候交付，也更容易一起作取舍。',
    action: '有新任务进来时，拿出当前待办，确定哪件事往后放。',
  },
  {
    title: '有始有终',
    suitable: '给做完的事补一条交接说明',
    avoid: '让关键信息只留在自己脑子里',
    praise: '如果你愿意顺手写清楚文件在哪、下一步谁来接，别人就可以安心接着做。让工作能传下去，这份细心很实用。',
    action: '选一件今天完成的事，补上进度、链接和后续负责人。',
  },
  {
    title: '单线推进',
    suitable: '留一段专注时间给最重要的事',
    avoid: '被每一个新提示打断',
    praise: '如果你今天把一件重要的事安稳地往前推了一点，这段时间就用得值。能从一堆同时响起来的事情中做选择，很不容易。',
    action: '留出二十分钟关掉非紧急通知，专心处理一项任务。',
  },
  {
    title: '把话说白',
    suitable: '用事实和例子说明卡点',
    avoid: '用一句“都不顺”概括整件事',
    praise: '能把一个烦人的卡点说具体，意味着你已经帮大家找到可以动手的地方。这种整理能力平时不显眼，关键时很管用。',
    action: '把现在的卡点写成三句：发生了什么、影响什么、需要什么。',
  },
  {
    title: '记一笔功',
    suitable: '记下一个已经解决的小问题',
    avoid: '只盘点还有多少没做完',
    praise: '如果今天有件小事因为你变得顺一点，哪怕只是找到了正确链接，也值得记一笔。很多日常进展就是这样攒起来的。',
    action: '下班前写一句“我让哪件事变顺了”，具体到一件事。',
  },
  {
    title: '到点收工',
    suitable: '给明天留一句起步提醒',
    avoid: '下班后在脑子里继续开会',
    praise: '愿意把没做完的事安顿好，再准时结束一天，是一种很实在的安排能力。你也给明天的自己省了一次从头想。',
    action: '写下明早第一步，把需要的页面或资料存好，再收工。',
  },
];

const cardIndices: Record<Element, readonly number[]> = {
  木: [0, 3],
  火: [1, 7],
  土: [4, 5],
  金: [6, 8],
  水: [2, 9],
};

export function editorialDraw(date: string, identity: string, zodiac?: Zodiac): Draw {
  const rule = dayRule(date);
  const candidates = cardIndices[rule.element];
  const digest = createHash('sha256')
    .update(JSON.stringify([date, identity, zodiac]))
    .digest();
  const card = cards[candidates[digest.readUInt32BE() % candidates.length]];

  return {
    ...card,
    basis: `北京时间当日为${rule.ganzhi}日，日干属${rule.element}。宜夸据此选择「${rule.theme}」主题${zodiac ? `，自选${zodiac}参与同主题选签` : ''}。建议由编辑设计，仅供日常参考。`,
    rule,
    source: 'editor',
  };
}
