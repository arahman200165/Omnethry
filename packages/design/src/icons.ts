/** Original 24x24 outline icons, drawn with a 1.8 stroke and round joins on both clients. */
export const icons = {
  today: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M12 7v5l3.5 2.5',
  inbox: 'M3.5 13l3-8.5h11l3 8.5v6h-17z M3.5 13H8l1.5 2.5h5L16 13h4.5',
  library: 'M5 4v16 M10 4v16 M14.5 4.5l5 15',
  more: 'M4 7h16 M4 12h16 M4 17h16',
  add: 'M12 5v14 M5 12h14',
  // A day with something added to it: "Add or plan", apart from the capture button's plain plus.
  plan: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM4 10h16M8 3v4M16 3v4M12 12.5v5M9.5 15h5',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13 M15.5 15.5L20 20',
  lock: 'M6 11h12v9H6z M8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  eye: 'M2.5 12S6 5.5 12 5.5S21.5 12 21.5 12S18 18.5 12 18.5S2.5 12 2.5 12z M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6',
  eyeOff:
    'M4 4l16 16 M9.5 5.8Q10.7 5.5 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.3 M6.2 7.3C3.8 9.2 2.5 12 2.5 12S6 18.5 12 18.5q1.9 0 3.5-.8',
  panel: 'M4 5h16v14H4z M15 5v14',
  dots: 'M5 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2 M12 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2 M19 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2',
  left: 'M14.5 6l-6 6l6 6',
  right: 'M9.5 6l6 6l-6 6',
  up: 'M6 14.5l6-6l6 6',
  down: 'M6 9.5l6 6l6-6',
  close: 'M6 6l12 12 M18 6L6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  drag: 'M9 6h.01 M15 6h.01 M9 12h.01 M15 12h.01 M9 18h.01 M15 18h.01',
  note: 'M6 3.5h8.5L19 8v12.5H6z M14 4v4.5h4.5 M9 12.5h7 M9 16h5',
  link: 'M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2 M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2',
  file: 'M6 3.5h8.5L19 8v12.5H6z M14 4v4.5h4.5',
  line: 'M5 7h14 M5 12h14 M5 17h8',
  project: 'M3.5 6.5h6l2 2.5h9V19h-17z',
  trash: 'M5 7h14 M9.5 7V4.5h5V7 M7 7l1 13h8l1-13',
  archive: 'M4 5h16v4H4z M5.5 9v10.5h13V9 M10 13h4',
  tag: 'M3.5 12.5v-8h8l9 9l-8 8z M8 8.5h.01',
} as const;

export type IconName = keyof typeof icons;
