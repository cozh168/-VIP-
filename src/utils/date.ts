import dayjs from 'dayjs';

export const today = () => dayjs().format('YYYY-MM-DD');

export const formatDateTime = (value?: string) => (value ? dayjs(value).format('YYYY-MM-DD HH:mm') : '-');

export const formatDate = (value?: string) => (value ? dayjs(value).format('YYYY-MM-DD') : '-');

export const daysFromNow = (days: number, hour = 18) =>
  dayjs().add(days, 'day').hour(hour).minute(0).second(0).format('YYYY-MM-DD HH:mm:ss');

export const daysAgo = (days: number, hour = 18) =>
  dayjs().subtract(days, 'day').hour(hour).minute(0).second(0).format('YYYY-MM-DD HH:mm:ss');

export const isSameMonthDayWithin = (date?: string, days = 7) => {
  if (!date) return false;
  const now = dayjs();
  const target = dayjs(`${now.year()}-${dayjs(date).format('MM-DD')}`);
  return target.diff(now, 'day') >= 0 && target.diff(now, 'day') <= days;
};

export const relativeText = (value?: string) => {
  if (!value) return '暂无记录';
  const diff = dayjs().diff(dayjs(value), 'day');
  if (diff <= 0) return '今天';
  if (diff === 1) return '昨天';
  return `${diff}天前`;
};

/** 由生日推算年龄，避免年龄与生日各自为政导致的"28岁却1980年生"矛盾。 */
export const calcAge = (birthday?: string) => {
  if (!birthday) return undefined;
  const birth = dayjs(birthday);
  if (!birth.isValid()) return undefined;
  const age = dayjs().diff(birth, 'year');
  return age >= 0 && age <= 120 ? age : undefined;
};
