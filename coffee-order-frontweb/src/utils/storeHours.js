export const isWithinStoreHours = (info, now = new Date()) => {
  const match = info?.ordTime?.match(/(\d{2}):(\d{2})\s*~\s*(\d{2}):(\d{2})/);
  if (!match) return false;
  const [hour, minute] = now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit' })
    .split(':').map(Number);
  const minutes = hour * 60 + minute;
  const open = Number(match[1]) * 60 + Number(match[2]);
  const close = Number(match[3]) * 60 + Number(match[4]);
  if (close < open) return minutes >= open || minutes < close;
  return minutes >= open && minutes < close;
};

export const koreaDateKey = (date = new Date()) => date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
