/** Original 24x24 outline icons, drawn with a 1.8 stroke and round joins on both clients. */
export const icons = {
  today:
    'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8 M12 2.5v2 M12 19.5v2 M2.5 12h2 M19.5 12h2 M5.3 5.3l1.4 1.4 M17.3 17.3l1.4 1.4 M18.7 5.3l-1.4 1.4 M6.7 17.3l-1.4 1.4',
  inbox: 'M4 13l2.5-8h11l2.5 8v6H4z M4 13h5l1 2.5h4l1-2.5h5',
  library: 'M5 4h3v16H5z M10.5 4h3v16h-3z M16 5l2.9-.8 3.6 14.9-2.9.8z',
  more: 'M5 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4 M12 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4 M19 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4',
  add: 'M12 5v14 M5 12h14',
} as const;

export type IconName = keyof typeof icons;
