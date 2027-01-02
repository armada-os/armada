export interface LaunchSpec {
  name: string;
  exe: string;
  startDir: string;
  launchOptions: string;
  compatTool?: string;
  controllerTemplate?: string;
}

// Catalog text: a plain string, or one per UI language with "en" present.
export type CatalogText = string | Record<string, string>;

// Steam takes art as base64, but a shortcut's icon only as a file path.
export type ArtImage = { data: string; ext: "png" | "jpg" } | { path: string } | null;

export interface CatalogApp {
  id: string;
  name: string;
  summary: string;
  category: string;
  icon: string;
  note: string;
  // Empty when installing asks nothing.
  confirmation: string;
  installType: "flatpak" | "appimage" | "deckyplugin" | "compattool" | "turnip" | "system" | "android" | "detected" | "";
  imported: boolean;
  canInstall?: boolean;
  retired?: boolean;
  desktopOnly: boolean;
  removable: boolean;
  // Another release can be installed over the current one.
  switchVersion?: boolean;
  // The app has config templates it can restore.
  hasConfig?: boolean;
  // Picked by Guided Setup's Recommended button.
  recommended?: boolean;
  launch: LaunchSpec | null;
  // The slots there is art for.
  art?: string[];
}

type AppText = "name" | "summary" | "confirmation";
export type CatalogAppData = Omit<CatalogApp, AppText> & Record<AppText, CatalogText>;

export interface CatalogCategory {
  id: string;
  // Empty for the Store's own "other" section.
  name: CatalogText;
  // The section icon as an SVG data: URI, or empty when there is none.
  icon: string;
}

export interface Catalog {
  apps: CatalogApp[];
  categories: CatalogCategory[];
  // Shown above the sections, for a plugin that can't act on this image.
  notice?: string;
  home?: string;
  revision?: string;
}

export type CatalogData = Omit<Catalog, "apps"> & { apps: CatalogAppData[] };

export interface Job {
  // Increases with each job.
  id?: number;
  appId: string;
  name?: CatalogText;
  installType?: string;
  // Or one of the plugin's own tasks.
  action: "install" | "uninstall" | "replace" | (string & {});
  phase: string;
  percent: number | null;
  error: string;
}

export interface Conflict {
  type: "flatpak" | "appimage";
  ref?: string;
  filename?: string;
}

export interface InstalledInfo {
  installed: boolean;
  version?: string;
  // When the installed release asset was uploaded.
  date?: string;
  // The user switched to this release; Update All leaves it alone.
  pinned?: boolean;
  conflicts?: Conflict[];
  // RetroArch without a single core, so not usable yet.
  coresMissing?: boolean;
  // RetroArch's first download of cores and assets did not finish.
  downloadIncomplete?: boolean;
}

export interface Release {
  tag: string;
  // The tag as the Store shows versions.
  version: string;
  stamp?: string;
}

export interface Update {
  latest: string;
  date?: string;
}

export type Updates = Record<string, Update>;

export interface Status {
  catalogRevision?: string;
  jobs: Job[];
  // Completion IDs follow finish order, even when a queued job is canceled.
  // followUp: an install whose remaining task was queued, which reports the app.
  ended?: (Job & { completionId: number; followUp?: boolean })[];
  installed: Record<string, InstalledInfo>;
  shortcuts: Record<string, number>;
  pending: string[];
  updates?: Updates;
  // The newer release each pinned app is held back from.
  pinned?: Updates;
  // Empty until the first check.
  updateCheck?: "" | "checking" | "done" | "incomplete";
  // Updated plugins, by Decky name, still running their old code.
  reload?: string[];
  // Where the Emulation folder should be, while its card is not inserted.
  homeMissing?: string | null;
  homeChecking?: boolean;
}

export interface AndroidPage {
  kind: "bundle" | "cluster";
  url: string;
}
