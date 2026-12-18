/** Line icons on a 24 by 24 grid, drawn in the current text color. */
const PATHS = {
  back: "M19 12H5m6-6-6 6 6 6",
  calendar: "M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM4 10h16M8 3v4m8-4v4",
  check: "m5 12.500 4.500 4.500L19 7.500",
  chevron: "m9 5.500 6.500 6.500L9 18.500",
  clock: "M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17ZM12 7.500V12l3 2",
  close: "M6 6l12 12M18 6 6 18",
  copy: "M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1ZM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1",
  download: "M12 4v11m-5-4.500 5 5 5-5M4.500 20h15",
  edit: "M4 20l1-4.500L16 4.500a1.800 1.800 0 0 1 2.500 0l1 1a1.800 1.800 0 0 1 0 2.500L8.500 19 4 20ZM14 6.500l3.500 3.500",
  folder: "M4 6.500a1 1 0 0 1 1-1h4.500l2 2.500H19a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z",
  folderPlus: "M4 6.500a1 1 0 0 1 1-1h4.500l2 2.500H19a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1ZM12 11v5M9.500 13.500h5",
  grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
  image: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM4 16l4.500-4.500 8 8M14 13.500l2-2 4 4M14.500 8.500h.01",
  key: "M8 12a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM11 13l8.500-8.500M16 8l2.500 2.500M19.500 4.500 21 6",
  keyboard: "M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM7 10h.01M10.300 10h.01M13.700 10h.01M17 10h.01M8 14h8",
  lifebuoy: "M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17ZM12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7ZM6 6l3.500 3.500M14.500 14.500 18 18M18 6l-3.500 3.500M9.500 14.500 6 18",
  lock: "M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1ZM8 11V7.500a4 4 0 0 1 8 0V11",
  plus: "M12 5v14M5 12h14",
  refresh: "M20 12a8 8 0 1 1-2.340-5.660M20 4v4.500h-4.500",
  scan: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16",
  search: "M11 4.500a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13ZM16 16l4 4",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM9 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
  shield: "M12 3l7.500 2.700v5.800c0 4.600-3 7.700-7.500 9.500-4.500-1.800-7.500-4.900-7.500-9.500V5.700L12 3ZM8.800 12l2.200 2.200 4.200-4.400",
  trash: "M4.500 7h15M9.500 7V4.500h5V7M6.500 7l.8 12.500h9.400L17.500 7M10 10.500v5.500M14 10.500v5.500",
  viewStandard: "M5 4.500h14a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1ZM5 13.500h14a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1Z",
  viewCompact: "M4 6h.01M4 12h.01M4 18h.01M8 6h12M8 12h12M8 18h12",
  viewGrid: "M5 4h4.500a1 1 0 0 1 1 1v4.500a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM14.500 4H19a1 1 0 0 1 1 1v4.500a1 1 0 0 1-1 1h-4.500a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM5 13.500h4.500a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4.500a1 1 0 0 1 1-1ZM14.500 13.500H19a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1h-4.500a1 1 0 0 1-1-1v-4.500a1 1 0 0 1 1-1Z",
  upload: "M12 15.500v-11m-5 4.500 5-5 5 5M4.500 20h15",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The app's mark: a shield with a padlock. */
export function AppMark() {
  return (
    <span className="mark">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" aria-hidden="true">
        <path d="M12 2.500 19.500 5.200v6.300c0 4.800-3 8-7.500 10-4.500-2-7.500-5.200-7.500-10V5.200Z" />
        <path d="M10.300 11V9.700a1.700 1.700 0 0 1 3.400 0V11" />
        <rect x="8.900" y="11" width="6.200" height="4.600" rx="1.100" fill="currentColor" />
      </svg>
    </span>
  );
}
