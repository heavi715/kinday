export const visibilities = ['link_only', 'square'] as const;
export type Visibility = (typeof visibilities)[number];

export const blessings = ['愿你顺利', '给你一点勇气', '今天辛苦了'] as const;
export type Blessing = (typeof blessings)[number];

export type Preview = { date: string; body: string };

export type PublicPost = Preview & {
  token: string;
  visibility: Visibility;
  createdAt: string;
  blessingCount: number;
  ownBlessing: Blessing | null;
  isOwner: boolean;
};
