import type { User } from "@supabase/supabase-js";

/** Sections you can assign independently on Admin → Users. */
export const ADMIN_SECTION_TABS = ["notams", "pilots", "events", "flyouts", "messages"] as const;
export type AdminSectionTab = (typeof ADMIN_SECTION_TABS)[number];

export type AdminAccess = {
  /** Full = every section + Users tab + runway camera. Custom = only listed tabs. */
  role: "full" | "custom";
  tabs: AdminSectionTab[];
};

const SECTION_SET = new Set<string>(ADMIN_SECTION_TABS);

export function normalizeAdminTabs(value: unknown): AdminSectionTab[] {
  if (!Array.isArray(value)) return [];
  const tabs: AdminSectionTab[] = [];
  for (const item of value) {
    if (typeof item === "string" && SECTION_SET.has(item) && !tabs.includes(item as AdminSectionTab)) {
      tabs.push(item as AdminSectionTab);
    }
  }
  return tabs;
}

/** Resolve access from Auth app_metadata (supports legacy notams-only). */
export function resolveAdminAccess(user: User | null | undefined): AdminAccess {
  const meta = user?.app_metadata as Record<string, unknown> | undefined;
  const roleValue = meta?.admin_role;

  if (roleValue === "notams") {
    return { role: "custom", tabs: ["notams"] };
  }

  if (roleValue === "custom") {
    return { role: "custom", tabs: normalizeAdminTabs(meta?.admin_tabs) };
  }

  // Missing or "full" (and any unexpected value) → full admin
  return { role: "full", tabs: [...ADMIN_SECTION_TABS] };
}

/** @deprecated Prefer resolveAdminAccess. Kept for any leftover imports. */
export type AdminRole = "full" | "notams";

export function resolveAdminRole(user: User | null | undefined): AdminRole {
  return resolveAdminAccess(user).role === "full" ? "full" : "notams";
}

export function canAccessAdminTab(access: AdminAccess, tab: string): boolean {
  if (tab === "users") return access.role === "full";
  if (access.role === "full") return true;
  return access.tabs.includes(tab as AdminSectionTab);
}

export function firstAccessibleTab(access: AdminAccess): AdminSectionTab | "users" {
  if (access.role === "full") return "notams";
  return access.tabs[0] ?? "notams";
}

export function sectionLabel(tab: AdminSectionTab): string {
  switch (tab) {
    case "notams":
      return "Notams";
    case "pilots":
      return "Planes";
    case "events":
      return "Events";
    case "flyouts":
      return "Fly-outs";
    case "messages":
      return "Messages";
  }
}

export function accessSummary(access: AdminAccess): string {
  if (access.role === "full") return "Full admin";
  if (access.tabs.length === 0) return "No sections";
  return access.tabs.map(sectionLabel).join(", ");
}
