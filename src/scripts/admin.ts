import {
  ADMIN_SECTION_TABS,
  accessSummary,
  canAccessAdminTab,
  firstAccessibleTab,
  resolveAdminAccess,
  sectionLabel,
  type AdminAccess,
  type AdminSectionTab,
} from "../lib/admin-role";
import { fromDatetimeLocalValue, formatNotamDateTime, toDatetimeLocalValue } from "../lib/datetime-local";
import { autoReopenAt, isAirportNotamExpired, isAirportNotamLive, isAirportNotamScheduled } from "../lib/airport-notam";
import { webmailReplyUrl } from "../lib/contact";
import { currentCameraMonth, nextCameraResetLabel, normalizeRtspMeEmbed } from "../lib/runway-camera";
import { getSupabase, type AirportNotam, type ContactMessage, type EventPhoto, type EventRsvp, type EventSubmission, type FlyoutSubmission, type PilotSubmission, type RunwayCamera } from "../lib/supabase";
import { formatEventTime, parseEventTimeForInput } from "../lib/event-time";

const loginSection = document.getElementById("admin-login");
const dashboard = document.getElementById("admin-dashboard");
const loginForm = document.getElementById("admin-login-form") as HTMLFormElement | null;
const loginError = document.getElementById("admin-login-error");
const logoutBtn = document.getElementById("admin-logout");
const reviewMessage = document.getElementById("admin-review-message");

const pilotPendingList = document.getElementById("pilot-pending-list");
const pilotPendingEmpty = document.getElementById("pilot-pending-empty");
const pilotLiveList = document.getElementById("pilot-live-list");
const pilotLiveEmpty = document.getElementById("pilot-live-empty");

const eventPendingList = document.getElementById("event-pending-list");
const eventPendingEmpty = document.getElementById("event-pending-empty");
const eventRsvpPendingList = document.getElementById("event-rsvp-pending-list");
const eventRsvpPendingEmpty = document.getElementById("event-rsvp-pending-empty");
const eventPhotoPendingList = document.getElementById("event-photo-pending-list");
const eventPhotoPendingEmpty = document.getElementById("event-photo-pending-empty");
const eventLiveList = document.getElementById("event-live-list");
const eventLiveEmpty = document.getElementById("event-live-empty");

let eventTitleById = new Map<string, string>();

const flyoutPendingList = document.getElementById("flyout-pending-list");
const flyoutPendingEmpty = document.getElementById("flyout-pending-empty");
const flyoutLiveList = document.getElementById("flyout-live-list");
const flyoutLiveEmpty = document.getElementById("flyout-live-empty");

const notamForm = document.getElementById("admin-notam-form") as HTMLFormElement | null;
const notamActive = document.getElementById("admin-notam-active") as HTMLInputElement | null;
const notamReason = document.getElementById("admin-notam-reason") as HTMLTextAreaElement | null;
const notamCloses = document.getElementById("admin-notam-closes") as HTMLInputElement | null;
const notamOpens = document.getElementById("admin-notam-opens") as HTMLInputElement | null;
const notamSubmit = document.getElementById("admin-notam-submit") as HTMLButtonElement | null;
const notamStatus = document.getElementById("admin-notam-status");

const cameraSection = document.getElementById("admin-camera-section");
const cameraForm = document.getElementById("admin-camera-form") as HTMLFormElement | null;
const cameraEnabled = document.getElementById("admin-camera-enabled") as HTMLInputElement | null;
const cameraEmbed = document.getElementById("admin-camera-embed") as HTMLInputElement | null;
const cameraSubmit = document.getElementById("admin-camera-submit") as HTMLButtonElement | null;
const cameraStatus = document.getElementById("admin-camera-status");

const messageNewList = document.getElementById("message-new-list");
const messageNewEmpty = document.getElementById("message-new-empty");
const messageHandledList = document.getElementById("message-handled-list");
const messageHandledEmpty = document.getElementById("message-handled-empty");
const messagesTab = document.getElementById("admin-tab-messages");

const adminUsersList = document.getElementById("admin-users-list");
const adminUsersEmpty = document.getElementById("admin-users-empty");
const adminUsersForm = document.getElementById("admin-users-form") as HTMLFormElement | null;
const adminUsersSubmit = document.getElementById("admin-users-submit") as HTMLButtonElement | null;

type ManagedAdminUser = {
  id: string;
  email: string;
  role: "full" | "custom";
  tabs: AdminSectionTab[];
  created_at: string;
};

let currentAdminUserId: string | null = null;
let currentAdminAccess: AdminAccess = { role: "full", tabs: [...ADMIN_SECTION_TABS] };

const tabButtons = document.querySelectorAll<HTMLButtonElement>(".admin-tab");
const panels = {
  pilots: document.getElementById("admin-panel-pilots"),
  events: document.getElementById("admin-panel-events"),
  flyouts: document.getElementById("admin-panel-flyouts"),
  notams: document.getElementById("admin-panel-notams"),
  messages: document.getElementById("admin-panel-messages"),
  users: document.getElementById("admin-panel-users"),
};

function showMessage(message: string) {
  if (!reviewMessage) return;
  reviewMessage.hidden = false;
  reviewMessage.textContent = message;
}

function showLoginError(message: string) {
  if (!loginError) return;
  loginError.hidden = false;
  loginError.textContent = message;
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatDate(value: string) {
  return new Date(value).toLocaleString();
}

function formatEventDate(dateStr: string) {
  const date = new Date(`${dateStr}T12:00:00`);
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

type AdminTab = "pilots" | "events" | "flyouts" | "notams" | "messages" | "users";

function applyAdminAccessUI(access: AdminAccess) {
  currentAdminAccess = access;

  tabButtons.forEach((button) => {
    const tab = button.dataset.tab ?? "";
    button.hidden = !canAccessAdminTab(access, tab);
  });

  if (cameraSection) cameraSection.hidden = access.role !== "full";
}

function setActiveTab(tab: AdminTab) {
  if (!canAccessAdminTab(currentAdminAccess, tab)) {
    tab = firstAccessibleTab(currentAdminAccess);
  }

  tabButtons.forEach((button) => {
    const active = button.dataset.tab === tab;
    button.setAttribute("aria-selected", active ? "true" : "false");
    button.classList.toggle("admin-tab-active", active);
  });

  if (panels.pilots) panels.pilots.hidden = tab !== "pilots";
  if (panels.events) panels.events.hidden = tab !== "events";
  if (panels.flyouts) panels.flyouts.hidden = tab !== "flyouts";
  if (panels.notams) panels.notams.hidden = tab !== "notams";
  if (panels.messages) panels.messages.hidden = tab !== "messages";
  if (panels.users) panels.users.hidden = tab !== "users";

  history.replaceState(null, "", tab === "notams" ? "/admin/" : `/admin/#${tab}`);
}

function readTabFromHash(): AdminTab {
  if (window.location.hash === "#pilots") return "pilots";
  if (window.location.hash === "#events") return "events";
  if (window.location.hash === "#flyouts") return "flyouts";
  if (window.location.hash === "#messages") return "messages";
  if (window.location.hash === "#users") return "users";
  if (window.location.hash === "#notams") return "notams";
  return firstAccessibleTab(currentAdminAccess);
}

async function resolveSessionAdminAccess() {
  const supabase = getSupabase();
  const { data } = await supabase.auth.getSession();
  currentAdminUserId = data.session?.user?.id ?? null;
  return resolveAdminAccess(data.session?.user);
}

function renderPilotPending(submission: PilotSubmission) {
  const photo = submission.photo_url
    ? `<a class="admin-photo-link" href="${escapeHtml(submission.photo_url)}" target="_blank" rel="noopener">View plane photo</a>`
    : `<span class="admin-muted">No photo</span>`;

  return `
    <article class="admin-card" data-id="${submission.id}" data-kind="pilot">
      <div class="admin-card-header">
        <h3>${escapeHtml(submission.name)}</h3>
        <time>${formatDate(submission.created_at)}</time>
      </div>
      <p class="admin-meta"><strong>Email:</strong> ${escapeHtml(submission.email)}</p>
      <p class="admin-meta"><strong>Aircraft:</strong> ${escapeHtml(submission.aircraft ?? "—")}</p>
      <p class="admin-meta"><strong>Name on site:</strong> ${submission.show_name === false ? "No — aircraft/description only" : "Yes"}</p>
      <p class="admin-meta">${photo}</p>
      <p class="admin-bio">${escapeHtml(submission.bio)}</p>
      <div class="admin-actions">
        <button type="button" class="form-submit admin-approve" data-action="approved">Approve</button>
        <button type="button" class="admin-reject" data-action="rejected">Reject</button>
      </div>
    </article>
  `;
}

function renderPilotLive(submission: PilotSubmission) {
  const photo = submission.photo_url
    ? `<p class="admin-meta"><a class="admin-photo-link" href="${escapeHtml(submission.photo_url)}" target="_blank" rel="noopener">View plane photo</a></p>`
    : "";

  return `
    <article class="admin-card admin-card-edit" data-id="${submission.id}" data-kind="pilot">
      <div class="admin-card-header">
        <h3>${escapeHtml(submission.name)}</h3>
        <time>Approved ${formatDate(submission.reviewed_at ?? submission.created_at)}</time>
      </div>
      ${photo}
      <form class="admin-edit-form" data-kind="pilot">
        <div class="form-field">
          <label>Name</label>
          <input name="name" type="text" required value="${escapeHtml(submission.name)}" />
        </div>
        <div class="form-field">
          <label>Email</label>
          <input name="email" type="email" required value="${escapeHtml(submission.email)}" />
        </div>
        <div class="form-field">
          <label>Aircraft</label>
          <input name="aircraft" type="text" value="${escapeHtml(submission.aircraft ?? "")}" />
        </div>
        <div class="form-field">
          <label>About</label>
          <textarea name="bio" rows="4" required>${escapeHtml(submission.bio)}</textarea>
        </div>
        <div class="form-field form-field-checkbox">
          <label class="form-checkbox-label">
            <input name="show_name" type="checkbox"${submission.show_name === false ? "" : " checked"} />
            Show name on Meet the Planes
          </label>
        </div>
        <div class="admin-actions">
          <button type="submit" class="form-submit">Save changes</button>
          <button type="button" class="admin-reject" data-action="unpublish">Remove from site</button>
        </div>
      </form>
    </article>
  `;
}

function renderEventPending(submission: EventSubmission) {
  return `
    <article class="admin-card" data-id="${submission.id}" data-kind="event">
      <div class="admin-card-header">
        <h3>${escapeHtml(submission.title)}</h3>
        <time>${formatDate(submission.created_at)}</time>
      </div>
      <p class="admin-meta"><strong>Date:</strong> ${formatEventDate(submission.event_date)}${submission.event_time ? ` · ${escapeHtml(formatEventTime(submission.event_time) ?? submission.event_time)}` : ""}</p>
      <p class="admin-meta"><strong>Location:</strong> ${escapeHtml(submission.location ?? "—")}</p>
      <p class="admin-meta"><strong>Submitted by:</strong> ${escapeHtml(submission.submitter_name)} (${escapeHtml(submission.submitter_email)})</p>
      <p class="admin-bio">${escapeHtml(submission.description)}</p>
      <div class="admin-actions">
        <button type="button" class="form-submit admin-approve" data-action="approved">Approve</button>
        <button type="button" class="admin-reject" data-action="rejected">Reject</button>
      </div>
    </article>
  `;
}

function renderEventLive(submission: EventSubmission) {
  return `
    <article class="admin-card admin-card-edit" data-id="${submission.id}" data-kind="event">
      <div class="admin-card-header">
        <h3>${escapeHtml(submission.title)}</h3>
        <time>Approved ${formatDate(submission.reviewed_at ?? submission.created_at)}</time>
      </div>
      <form class="admin-edit-form" data-kind="event">
        <div class="form-field">
          <label>Title</label>
          <input name="title" type="text" required value="${escapeHtml(submission.title)}" />
        </div>
        <div class="form-field">
          <label>Date</label>
          <input name="event_date" type="date" required value="${escapeHtml(submission.event_date)}" />
        </div>
        <div class="form-field">
          <label>Time</label>
          <input name="event_time" type="time" step="900" value="${escapeHtml(parseEventTimeForInput(submission.event_time))}" />
        </div>
        <div class="form-field">
          <label>Location</label>
          <input name="location" type="text" value="${escapeHtml(submission.location ?? "")}" />
        </div>
        <div class="form-field">
          <label>Description</label>
          <textarea name="description" rows="4" required>${escapeHtml(submission.description)}</textarea>
        </div>
        <div class="form-field">
          <label>Submitter name</label>
          <input name="submitter_name" type="text" required value="${escapeHtml(submission.submitter_name)}" />
        </div>
        <div class="form-field">
          <label>Submitter email</label>
          <input name="submitter_email" type="email" required value="${escapeHtml(submission.submitter_email)}" />
        </div>
        <div class="admin-actions">
          <button type="submit" class="form-submit">Save changes</button>
          <button type="button" class="admin-reject" data-action="unpublish">Remove from site</button>
        </div>
      </form>
    </article>
  `;
}

function renderEventRsvpPending(rsvp: EventRsvp) {
  const eventTitle = eventTitleById.get(rsvp.event_id) ?? "Unknown event";
  return `
    <article class="admin-card" data-id="${rsvp.id}" data-kind="event-rsvp">
      <div class="admin-card-header">
        <h3>${escapeHtml(rsvp.name)}</h3>
        <time>${formatDate(rsvp.created_at)}</time>
      </div>
      <p class="admin-meta"><strong>Event:</strong> ${escapeHtml(eventTitle)}</p>
      <p class="admin-meta"><strong>Email:</strong> ${escapeHtml(rsvp.email)}</p>
      <p class="admin-meta"><strong>Guests:</strong> ${rsvp.guests}</p>
      ${rsvp.note ? `<p class="admin-bio">${escapeHtml(rsvp.note)}</p>` : ""}
      <div class="admin-actions">
        <button type="button" class="form-submit admin-approve" data-action="approved">Approve</button>
        <button type="button" class="admin-reject" data-action="rejected">Reject</button>
      </div>
    </article>
  `;
}

function renderEventPhotoPending(photo: EventPhoto) {
  const eventTitle = eventTitleById.get(photo.event_id) ?? "Unknown event";
  return `
    <article class="admin-card" data-id="${photo.id}" data-kind="event-photo">
      <div class="admin-card-header">
        <h3>${escapeHtml(photo.submitter_name)}</h3>
        <time>${formatDate(photo.created_at)}</time>
      </div>
      <p class="admin-meta"><strong>Event:</strong> ${escapeHtml(eventTitle)}</p>
      <p class="admin-meta"><strong>Email:</strong> ${escapeHtml(photo.submitter_email)}</p>
      ${photo.caption ? `<p class="admin-bio">${escapeHtml(photo.caption)}</p>` : ""}
      <p class="admin-meta">
        <a class="admin-photo-link" href="${escapeHtml(photo.photo_url)}" target="_blank" rel="noopener">View photo</a>
      </p>
      <img class="admin-event-photo-preview" src="${escapeHtml(photo.photo_url)}" alt="Submitted event photo" loading="lazy" />
      <div class="admin-actions">
        <button type="button" class="form-submit admin-approve" data-action="approved">Approve</button>
        <button type="button" class="admin-reject" data-action="rejected">Reject</button>
      </div>
    </article>
  `;
}

function renderFlyoutPending(submission: FlyoutSubmission) {
  return `
    <article class="admin-card" data-id="${submission.id}" data-kind="flyout">
      <div class="admin-card-header">
        <h3>${escapeHtml(submission.name)}</h3>
        <time>${formatDate(submission.created_at)}</time>
      </div>
      <p class="admin-meta"><strong>Time / distance:</strong> ${escapeHtml(submission.meta ?? "—")}</p>
      <p class="admin-meta"><strong>Submitted by:</strong> ${escapeHtml(submission.submitter_name)} (${escapeHtml(submission.submitter_email)})</p>
      <p class="admin-bio">${escapeHtml(submission.description)}</p>
      <div class="admin-actions">
        <button type="button" class="form-submit admin-approve" data-action="approved">Approve</button>
        <button type="button" class="admin-reject" data-action="rejected">Reject</button>
      </div>
    </article>
  `;
}

function renderFlyoutLive(submission: FlyoutSubmission) {
  return `
    <article class="admin-card admin-card-edit" data-id="${submission.id}" data-kind="flyout">
      <div class="admin-card-header">
        <h3>${escapeHtml(submission.name)}</h3>
        <time>Approved ${formatDate(submission.reviewed_at ?? submission.created_at)}</time>
      </div>
      <form class="admin-edit-form" data-kind="flyout">
        <div class="form-field">
          <label>Destination</label>
          <input name="name" type="text" required value="${escapeHtml(submission.name)}" />
        </div>
        <div class="form-field">
          <label>Time / distance</label>
          <input name="meta" type="text" value="${escapeHtml(submission.meta ?? "")}" />
        </div>
        <div class="form-field">
          <label>Description</label>
          <textarea name="description" rows="4" required>${escapeHtml(submission.description)}</textarea>
        </div>
        <div class="form-field">
          <label>Submitter name</label>
          <input name="submitter_name" type="text" required value="${escapeHtml(submission.submitter_name)}" />
        </div>
        <div class="form-field">
          <label>Submitter email</label>
          <input name="submitter_email" type="email" required value="${escapeHtml(submission.submitter_email)}" />
        </div>
        <div class="admin-actions">
          <button type="submit" class="form-submit">Save changes</button>
          <button type="button" class="admin-reject" data-action="unpublish">Remove from site</button>
        </div>
      </form>
    </article>
  `;
}

async function loadPilotPending() {
  if (!pilotPendingList) return;

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("pilot_submissions")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: true });

  if (error) {
    showMessage(error.message);
    return;
  }

  if (!data?.length) {
    pilotPendingList.innerHTML = "";
    if (pilotPendingEmpty) pilotPendingEmpty.hidden = false;
    return;
  }

  if (pilotPendingEmpty) pilotPendingEmpty.hidden = true;
  pilotPendingList.innerHTML = data.map(renderPilotPending).join("");
}

async function loadPilotLive() {
  if (!pilotLiveList) return;

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("pilot_submissions")
    .select("*")
    .eq("status", "approved")
    .order("reviewed_at", { ascending: false });

  if (error) {
    showMessage(error.message);
    return;
  }

  if (!data?.length) {
    pilotLiveList.innerHTML = "";
    if (pilotLiveEmpty) pilotLiveEmpty.hidden = false;
    return;
  }

  if (pilotLiveEmpty) pilotLiveEmpty.hidden = true;
  pilotLiveList.innerHTML = data.map(renderPilotLive).join("");
}

async function refreshEventTitles() {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("event_submissions")
    .select("id, title")
    .eq("status", "approved");

  if (error) {
    showMessage(error.message);
    return;
  }

  eventTitleById = new Map((data ?? []).map((event) => [event.id, event.title]));
}

async function loadEventPending() {
  if (!eventPendingList) return;

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("event_submissions")
    .select("*")
    .eq("status", "pending")
    .order("event_date", { ascending: true });

  if (error) {
    showMessage(error.message);
    return;
  }

  if (!data?.length) {
    eventPendingList.innerHTML = "";
    if (eventPendingEmpty) eventPendingEmpty.hidden = false;
    return;
  }

  if (eventPendingEmpty) eventPendingEmpty.hidden = true;
  eventPendingList.innerHTML = data.map(renderEventPending).join("");
}

async function loadEventLive() {
  if (!eventLiveList) return;

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("event_submissions")
    .select("*")
    .eq("status", "approved")
    .order("event_date", { ascending: false });

  if (error) {
    showMessage(error.message);
    return;
  }

  if (!data?.length) {
    eventLiveList.innerHTML = "";
    if (eventLiveEmpty) eventLiveEmpty.hidden = false;
    return;
  }

  if (eventLiveEmpty) eventLiveEmpty.hidden = true;
  eventLiveList.innerHTML = data.map(renderEventLive).join("");
}

async function loadEventRsvpPending() {
  if (!eventRsvpPendingList) return;

  await refreshEventTitles();

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("event_rsvps")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: true });

  if (error) {
    showMessage(error.message);
    return;
  }

  if (!data?.length) {
    eventRsvpPendingList.innerHTML = "";
    if (eventRsvpPendingEmpty) eventRsvpPendingEmpty.hidden = false;
    return;
  }

  if (eventRsvpPendingEmpty) eventRsvpPendingEmpty.hidden = true;
  eventRsvpPendingList.innerHTML = data.map(renderEventRsvpPending).join("");
}

async function loadEventPhotoPending() {
  if (!eventPhotoPendingList) return;

  await refreshEventTitles();

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("event_photos")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: true });

  if (error) {
    showMessage(error.message);
    return;
  }

  if (!data?.length) {
    eventPhotoPendingList.innerHTML = "";
    if (eventPhotoPendingEmpty) eventPhotoPendingEmpty.hidden = false;
    return;
  }

  if (eventPhotoPendingEmpty) eventPhotoPendingEmpty.hidden = true;
  eventPhotoPendingList.innerHTML = data.map(renderEventPhotoPending).join("");
}

async function loadFlyoutPending() {
  if (!flyoutPendingList) return;

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("flyout_submissions")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: true });

  if (error) {
    showMessage(error.message);
    return;
  }

  if (!data?.length) {
    flyoutPendingList.innerHTML = "";
    if (flyoutPendingEmpty) flyoutPendingEmpty.hidden = false;
    return;
  }

  if (flyoutPendingEmpty) flyoutPendingEmpty.hidden = true;
  flyoutPendingList.innerHTML = data.map(renderFlyoutPending).join("");
}

async function loadFlyoutLive() {
  if (!flyoutLiveList) return;

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("flyout_submissions")
    .select("*")
    .eq("status", "approved")
    .order("reviewed_at", { ascending: false });

  if (error) {
    showMessage(error.message);
    return;
  }

  if (!data?.length) {
    flyoutLiveList.innerHTML = "";
    if (flyoutLiveEmpty) flyoutLiveEmpty.hidden = false;
    return;
  }

  if (flyoutLiveEmpty) flyoutLiveEmpty.hidden = true;
  flyoutLiveList.innerHTML = data.map(renderFlyoutLive).join("");
}

function fillNotamForm(notam: AirportNotam | null) {
  if (notamActive) notamActive.checked = notam?.is_active ?? false;
  if (notamReason) notamReason.value = notam?.reason ?? "";
  if (notamCloses) notamCloses.value = toDatetimeLocalValue(notam?.closes_at);
  if (notamOpens) notamOpens.value = toDatetimeLocalValue(notam?.opens_at);
  updateNotamStatus(notam);
}

function updateNotamStatus(notam: AirportNotam | null) {
  if (!notamStatus) return;

  if (!notam?.is_active) {
    notamStatus.textContent =
      "NOTAM is off. Enable it below and set a closed-from time to schedule a home page closure notice.";
    return;
  }

  if (isAirportNotamScheduled(notam)) {
    const autoReopen = autoReopenAt(notam.opens_at);
    notamStatus.textContent = `Scheduled — the home page notice will appear automatically at ${formatNotamDateTime(notam.closes_at)}.${
      autoReopen
        ? ` If it is not turned off, the site will reopen automatically at ${formatNotamDateTime(autoReopen.toISOString())} (2 hours after expected reopening).`
        : ""
    }`;
    return;
  }

  if (isAirportNotamLive(notam)) {
    const autoReopen = autoReopenAt(notam.opens_at);
    notamStatus.textContent = autoReopen
      ? `Live on the home page now. If it is not turned off, the site will reopen automatically at ${formatNotamDateTime(autoReopen.toISOString())} (2 hours after expected reopening).`
      : "Live on the home page now. Set an expected reopening time so the notice can hide automatically 2 hours later.";
    return;
  }

  if (isAirportNotamExpired(notam)) {
    notamStatus.textContent =
      "The 2-hour safety window after expected reopening has passed, so the home page notice is hidden. Uncheck Enable and save, or set new times.";
    return;
  }

  notamStatus.textContent = "Enabled — save a closed-from time to schedule when the notice appears.";
}

function notamSaveMessage(notam: AirportNotam) {
  if (!notam.is_active) {
    return "NOTAM saved — home page notice is off.";
  }
  if (isAirportNotamScheduled(notam)) {
    const autoReopen = autoReopenAt(notam.opens_at);
    return autoReopen
      ? `NOTAM scheduled — will appear automatically at ${formatNotamDateTime(notam.closes_at)} and hide 2 hours after expected reopening (${formatNotamDateTime(autoReopen.toISOString())}).`
      : `NOTAM scheduled — will appear automatically at ${formatNotamDateTime(notam.closes_at)}.`;
  }
  if (isAirportNotamExpired(notam)) {
    return "NOTAM saved — the 2-hour safety window has passed, so the home page notice is hidden.";
  }
  const autoReopen = autoReopenAt(notam.opens_at);
  return autoReopen
    ? `NOTAM saved — airport closed notice is live, and will hide automatically at ${formatNotamDateTime(autoReopen.toISOString())} if it is not turned off.`
    : "NOTAM saved — airport closed notice is live on the home page.";
}

async function loadAirportNotam() {
  const supabase = getSupabase();
  const { data, error } = await supabase.from("airport_notam").select("*").eq("id", 1).maybeSingle();

  if (error) {
    showMessage(error.message);
    return;
  }

  fillNotamForm(data);
}

async function saveAirportNotam() {
  if (!notamForm) return;

  const isActive = notamActive?.checked ?? false;
  const reason = String(notamReason?.value ?? "").trim();
  const closesAt = fromDatetimeLocalValue(notamCloses?.value);
  const opensAt = fromDatetimeLocalValue(notamOpens?.value);

  if (isActive && !reason) {
    throw new Error("Please enter a brief reason for the closure before enabling the NOTAM.");
  }

  if (isActive && !closesAt) {
    throw new Error("Please set a closed-from time so the NOTAM can appear automatically.");
  }

  if (isActive && !opensAt) {
    throw new Error(
      "Please set an expected reopening time. The site will automatically reopen 2 hours after that time if it is not turned off.",
    );
  }

  if (isActive && closesAt && opensAt && new Date(opensAt).getTime() <= new Date(closesAt).getTime()) {
    throw new Error("Expected reopening must be after the closed-from time.");
  }

  const supabase = getSupabase();
  const payload = {
    id: 1,
    is_active: isActive,
    reason: reason || null,
    closes_at: closesAt,
    opens_at: opensAt,
    updated_at: new Date().toISOString(),
  };

  const { data: existing } = await supabase.from("airport_notam").select("id").eq("id", 1).maybeSingle();

  const { error } = existing
    ? await supabase.from("airport_notam").update(payload).eq("id", 1)
    : await supabase.from("airport_notam").insert(payload);

  if (error) throw error;

  updateNotamStatus(payload as AirportNotam);
  return payload as AirportNotam;
}

function updateCameraStatus(camera: RunwayCamera | null, viewsUsed: number) {
  if (!cameraStatus) return;

  const limit = camera?.monthly_limit ?? 90;
  const usage = `Views this month: ${viewsUsed} of ${limit}.`;

  if (!camera?.is_enabled || !camera.embed_url) {
    cameraStatus.textContent = `Off — the camera panel is hidden on the home page. ${usage}`;
    return;
  }

  if (viewsUsed >= limit) {
    cameraStatus.textContent = `Monthly limit reached — visitors see a "back on ${nextCameraResetLabel()}" message. ${usage}`;
    return;
  }

  cameraStatus.textContent = `Live on the home page. ${usage}`;
}

async function loadRunwayCamera() {
  if (!cameraForm) return;

  const supabase = getSupabase();
  const [cameraResult, viewsResult] = await Promise.all([
    supabase.from("runway_camera").select("*").eq("id", 1).maybeSingle<RunwayCamera>(),
    supabase
      .from("runway_camera_views")
      .select("view_count")
      .eq("month", currentCameraMonth())
      .maybeSingle<{ view_count: number }>(),
  ]);

  if (cameraResult.error || viewsResult.error) {
    if (cameraStatus) {
      cameraStatus.textContent =
        "The runway camera isn't set up in Supabase yet. Run supabase/runway-camera.sql in the SQL Editor, then reload this page.";
    }
    if (cameraSubmit) cameraSubmit.disabled = true;
    return;
  }

  const camera = cameraResult.data;
  if (cameraEnabled) cameraEnabled.checked = camera?.is_enabled ?? false;
  if (cameraEmbed) cameraEmbed.value = camera?.embed_url ?? "";
  if (cameraSubmit) cameraSubmit.disabled = false;
  updateCameraStatus(camera, viewsResult.data?.view_count ?? 0);
}

async function saveRunwayCamera() {
  const raw = String(cameraEmbed?.value ?? "").trim();
  const isEnabled = cameraEnabled?.checked ?? false;

  if (raw.toLowerCase().includes("rtsp://") || raw.toLowerCase().includes("rtsps://")) {
    throw new Error(
      "That looks like the camera's private rtsp:// link. Paste the rtsp.me embed link from the HTML+PHP Code tab instead.",
    );
  }

  const embedUrl = raw ? normalizeRtspMeEmbed(raw) : null;

  if (raw && !embedUrl) {
    throw new Error("Paste the rtsp.me embed link — it starts with https://rtsp.me/embed/.");
  }

  if (isEnabled && !embedUrl) {
    throw new Error("Add the rtsp.me embed link before turning the camera on.");
  }

  const { error } = await getSupabase()
    .from("runway_camera")
    .upsert({ id: 1, is_enabled: isEnabled, embed_url: embedUrl, updated_at: new Date().toISOString() });

  if (error) throw error;

  await loadRunwayCamera();
  return isEnabled;
}

function renderContactMessage(msg: ContactMessage) {
  const replyHref = webmailReplyUrl({
    email: msg.email,
    name: msg.name,
    topic: msg.topic,
    message: msg.message,
    sentAt: msg.created_at,
  });
  const action =
    msg.status === "new"
      ? `<button type="button" class="form-submit" data-message-action="handled">Mark handled</button>`
      : `<button type="button" class="admin-reject" data-message-action="new">Move back to new</button>`;

  return `
    <article class="admin-card" data-message-id="${escapeHtml(msg.id)}">
      <div class="admin-card-header">
        <h3>${escapeHtml(msg.name)}</h3>
        <time>${formatDate(msg.created_at)}</time>
      </div>
      <p class="admin-meta"><strong>Topic:</strong> ${escapeHtml(msg.topic)}</p>
      <p class="admin-meta"><strong>Email:</strong> ${escapeHtml(msg.email)}</p>
      <p class="admin-bio admin-message-body">${escapeHtml(msg.message)}</p>
      <div class="admin-actions">
        <a class="admin-reject admin-reply" href="${escapeHtml(replyHref)}" target="_blank" rel="noopener">Reply</a>
        ${action}
        <button type="button" class="admin-reject" data-message-action="delete">Delete</button>
      </div>
    </article>
  `;
}

function fillMessageList(list: HTMLElement | null, empty: HTMLElement | null, messages: ContactMessage[]) {
  if (!list) return;
  list.innerHTML = messages.map(renderContactMessage).join("");
  if (empty) empty.hidden = messages.length > 0;
}

async function loadContactMessages() {
  const supabase = getSupabase();
  const [newResult, handledResult] = await Promise.all([
    supabase.from("contact_messages").select("*").eq("status", "new").order("created_at", { ascending: false }),
    supabase
      .from("contact_messages")
      .select("*")
      .eq("status", "handled")
      .order("handled_at", { ascending: false })
      .limit(25),
  ]);

  if (newResult.error || handledResult.error) {
    if (messageNewEmpty) {
      messageNewEmpty.textContent =
        "Messages aren't set up in Supabase yet. Run supabase/contact-messages.sql in the SQL Editor, then reload this page.";
      messageNewEmpty.hidden = false;
    }
    return;
  }

  const newMessages = (newResult.data ?? []) as ContactMessage[];
  fillMessageList(messageNewList, messageNewEmpty, newMessages);
  fillMessageList(messageHandledList, messageHandledEmpty, (handledResult.data ?? []) as ContactMessage[]);
  if (messagesTab) messagesTab.textContent = newMessages.length ? `Messages (${newMessages.length})` : "Messages";
}

async function updateContactMessageStatus(id: string, status: ContactMessage["status"]) {
  const { error } = await getSupabase()
    .from("contact_messages")
    .update({ status, handled_at: status === "handled" ? new Date().toISOString() : null })
    .eq("id", id);
  if (error) throw error;
}

async function deleteContactMessage(id: string) {
  const { error } = await getSupabase().from("contact_messages").delete().eq("id", id);
  if (error) throw error;
}

async function invokeAdminUsers<T>(body: Record<string, unknown>): Promise<T> {
  const supabase = getSupabase();
  const { data, error } = await supabase.functions.invoke("admin-users", { body });
  if (error) {
    let detail = error.message;
    const context = (error as { context?: Response }).context;
    if (context) {
      try {
        const payload = (await context.json()) as { error?: string };
        if (payload?.error) detail = payload.error;
      } catch {
        /* keep default message */
      }
    }
    throw new Error(detail);
  }
  if (data && typeof data === "object" && "error" in data && (data as { error?: string }).error) {
    throw new Error(String((data as { error: string }).error));
  }
  return data as T;
}

function readAccessFromContainer(container: ParentNode): AdminAccess | null {
  const full = container.querySelector<HTMLInputElement>('input[data-access-full="1"]');
  if (full?.checked) return { role: "full", tabs: [...ADMIN_SECTION_TABS] };
  const tabs = ADMIN_SECTION_TABS.filter((tab) => {
    const box = container.querySelector<HTMLInputElement>(`input[data-access-tab="${tab}"]`);
    return Boolean(box?.checked);
  });
  if (tabs.length === 0) return null;
  return { role: "custom", tabs };
}

function renderAccessControls(userId: string | "new", access: AdminAccess, disabled: boolean) {
  const fullChecked = access.role === "full";
  const sectionBoxes = ADMIN_SECTION_TABS.map((tab) => {
    const checked = fullChecked || access.tabs.includes(tab);
    return `<label class="form-checkbox-label admin-access-option">
      <input type="checkbox" data-access-tab="${tab}" data-access-for="${escapeHtml(userId)}"${checked ? " checked" : ""}${disabled || fullChecked ? " disabled" : ""} />
      ${escapeHtml(sectionLabel(tab))}
    </label>`;
  }).join("");

  return `
    <div class="admin-access-controls" data-access-group="${escapeHtml(userId)}">
      <label class="form-checkbox-label admin-access-option">
        <input type="checkbox" data-access-full="1" data-access-for="${escapeHtml(userId)}"${fullChecked ? " checked" : ""}${disabled ? " disabled" : ""} />
        Full admin (all sections + manage users)
      </label>
      <div class="admin-access-sections">${sectionBoxes}</div>
      ${disabled ? `<p class="admin-muted">Your account (cannot edit here)</p>` : ""}
    </div>
  `;
}

function renderAdminUser(user: ManagedAdminUser) {
  const isSelf = user.id === currentAdminUserId;
  const access: AdminAccess = { role: user.role, tabs: user.tabs };
  const deleteBtn = isSelf
    ? ""
    : `<button type="button" class="admin-reject" data-user-action="delete" data-user-id="${escapeHtml(user.id)}">Delete</button>`;
  const saveBtn = isSelf
    ? ""
    : `<button type="button" class="form-submit" data-user-action="save" data-user-id="${escapeHtml(user.id)}">Save access</button>`;

  return `
    <article class="admin-card" data-user-id="${escapeHtml(user.id)}">
      <div class="admin-card-header">
        <h3>${escapeHtml(user.email)}</h3>
        <time>${formatDate(user.created_at)}</time>
      </div>
      <p class="admin-meta"><strong>Access:</strong> ${escapeHtml(accessSummary(access))}</p>
      ${renderAccessControls(user.id, access, isSelf)}
      <div class="admin-actions admin-user-actions">
        ${saveBtn}
        ${deleteBtn}
      </div>
    </article>
  `;
}

async function loadAdminUsers() {
  if (!adminUsersList) return;
  try {
    const result = await invokeAdminUsers<{ users: ManagedAdminUser[] }>({ action: "list" });
    const users = result.users ?? [];
    adminUsersList.innerHTML = users.map(renderAdminUser).join("");
    if (adminUsersEmpty) adminUsersEmpty.hidden = users.length > 0;
  } catch (err) {
    adminUsersList.innerHTML = "";
    if (adminUsersEmpty) {
      adminUsersEmpty.hidden = false;
      adminUsersEmpty.textContent =
        err instanceof Error
          ? err.message
          : "Could not load users. Deploy the admin-users Edge Function, then reload.";
    }
  }
}

async function showDashboard() {
  if (loginSection) loginSection.hidden = true;
  if (dashboard) dashboard.hidden = false;

  const access = await resolveSessionAdminAccess();
  applyAdminAccessUI(access);
  setActiveTab(readTabFromHash());

  const loads: Promise<unknown>[] = [];
  if (canAccessAdminTab(access, "notams")) loads.push(loadAirportNotam());
  if (access.role === "full") {
    loads.push(loadRunwayCamera(), loadAdminUsers());
  }
  if (canAccessAdminTab(access, "messages")) loads.push(loadContactMessages());
  if (canAccessAdminTab(access, "pilots")) {
    loads.push(loadPilotPending(), loadPilotLive());
  }
  if (canAccessAdminTab(access, "events")) {
    loads.push(loadEventPending(), loadEventRsvpPending(), loadEventPhotoPending(), loadEventLive());
  }
  if (canAccessAdminTab(access, "flyouts")) {
    loads.push(loadFlyoutPending(), loadFlyoutLive());
  }

  await Promise.all(loads);
}

async function showLoginPanel() {
  if (loginSection) loginSection.hidden = false;
  if (dashboard) dashboard.hidden = true;
  currentAdminAccess = { role: "full", tabs: [...ADMIN_SECTION_TABS] };
  tabButtons.forEach((button) => {
    button.hidden = false;
  });
}

async function updatePilotStatus(id: string, status: "approved" | "rejected") {
  const supabase = getSupabase();
  const { error } = await supabase
    .from("pilot_submissions")
    .update({ status, reviewed_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

async function updateEventStatus(id: string, status: "approved" | "rejected") {
  const supabase = getSupabase();
  const { error } = await supabase
    .from("event_submissions")
    .update({ status, reviewed_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

async function updateEventRsvpStatus(id: string, status: "approved" | "rejected") {
  const supabase = getSupabase();
  const { error } = await supabase
    .from("event_rsvps")
    .update({ status, reviewed_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

async function updateEventPhotoStatus(id: string, status: "approved" | "rejected") {
  const supabase = getSupabase();
  const { error } = await supabase
    .from("event_photos")
    .update({ status, reviewed_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

async function updateFlyoutStatus(id: string, status: "approved" | "rejected") {
  const supabase = getSupabase();
  const { error } = await supabase
    .from("flyout_submissions")
    .update({ status, reviewed_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

tabButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const tab = button.dataset.tab as AdminTab | undefined;
    if (tab && canAccessAdminTab(currentAdminAccess, tab)) setActiveTab(tab);
  });
});

window.addEventListener("hashchange", () => {
  if (dashboard && !dashboard.hidden) {
    setActiveTab(readTabFromHash());
  }
});

if (loginForm) {
  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (loginError) loginError.hidden = true;

    const data = new FormData(loginForm);
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");

    const supabase = getSupabase();
    const { error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      showLoginError("Sign in failed. Check your email and password.");
      return;
    }

    await showDashboard();
  });
}

if (logoutBtn) {
  logoutBtn.addEventListener("click", async () => {
    const supabase = getSupabase();
    await supabase.auth.signOut();
    await showLoginPanel();
  });
}

if (notamForm) {
  notamForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (notamSubmit) {
      notamSubmit.disabled = true;
      notamSubmit.textContent = "Saving…";
    }

    try {
      const saved = await saveAirportNotam();
      showMessage(notamSaveMessage(saved));
    } catch (err) {
      showMessage(err instanceof Error ? err.message : "Save failed. Please try again.");
    } finally {
      if (notamSubmit) {
        notamSubmit.disabled = false;
        notamSubmit.textContent = "Save NOTAM";
      }
    }
  });
}

document.addEventListener("click", async (event) => {
  const button = (event.target as HTMLElement).closest(
    "button[data-message-action]",
  ) as HTMLButtonElement | null;
  if (!button) return;

  const card = button.closest("[data-message-id]") as HTMLElement | null;
  const id = card?.dataset.messageId;
  const action = button.dataset.messageAction;
  if (!id || !action) return;

  if (action === "delete") {
    if (!confirm("Permanently delete this message? This cannot be undone.")) return;
    button.disabled = true;
    try {
      await deleteContactMessage(id);
      await loadContactMessages();
      showMessage("Message deleted.");
    } catch (err) {
      showMessage(err instanceof Error ? err.message : "Delete failed. Please try again.");
      button.disabled = false;
    }
    return;
  }

  const status = action as ContactMessage["status"];
  if (status !== "new" && status !== "handled") return;

  button.disabled = true;
  try {
    await updateContactMessageStatus(id, status);
    await loadContactMessages();
    showMessage(status === "handled" ? "Message marked handled." : "Message moved back to new.");
  } catch (err) {
    showMessage(err instanceof Error ? err.message : "Update failed. Please try again.");
    button.disabled = false;
  }
});

function syncAccessCheckboxUi(group: HTMLElement) {
  const full = group.querySelector<HTMLInputElement>('input[data-access-full="1"]');
  const sectionBoxes = group.querySelectorAll<HTMLInputElement>("input[data-access-tab]");
  const fullOn = Boolean(full?.checked);
  sectionBoxes.forEach((box) => {
    if (fullOn) box.checked = true;
    box.disabled = fullOn || Boolean(full?.disabled);
  });
}

if (adminUsersForm) {
  const newAccessHost = document.getElementById("admin-users-access");
  if (newAccessHost && !newAccessHost.dataset.ready) {
    newAccessHost.dataset.ready = "1";
    newAccessHost.innerHTML = renderAccessControls("new", { role: "full", tabs: [...ADMIN_SECTION_TABS] }, false);
  }

  adminUsersForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(adminUsersForm);
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");
    const accessHost = document.getElementById("admin-users-access");
    const access = accessHost ? readAccessFromContainer(accessHost) : null;
    if (!access) {
      showMessage("Pick Full admin or at least one section.");
      return;
    }

    if (adminUsersSubmit) {
      adminUsersSubmit.disabled = true;
      adminUsersSubmit.textContent = "Adding…";
    }

    try {
      await invokeAdminUsers({
        action: "create",
        email,
        password,
        role: access.role,
        tabs: access.tabs,
      });
      adminUsersForm.reset();
      if (accessHost) {
        accessHost.innerHTML = renderAccessControls("new", { role: "full", tabs: [...ADMIN_SECTION_TABS] }, false);
      }
      await loadAdminUsers();
      showMessage(`Added ${email} (${accessSummary(access)}).`);
    } catch (err) {
      showMessage(err instanceof Error ? err.message : "Could not add admin.");
    } finally {
      if (adminUsersSubmit) {
        adminUsersSubmit.disabled = false;
        adminUsersSubmit.textContent = "Add admin";
      }
    }
  });
}

document.addEventListener("change", (event) => {
  const input = event.target as HTMLInputElement | null;
  if (!input?.matches("input[data-access-full], input[data-access-tab]")) return;
  const group = input.closest<HTMLElement>("[data-access-group]");
  if (!group) return;
  if (input.matches("input[data-access-full]")) syncAccessCheckboxUi(group);
});

document.addEventListener("click", async (event) => {
  const button = (event.target as HTMLElement).closest("button[data-user-action]") as HTMLButtonElement | null;
  if (!button) return;

  const action = button.dataset.userAction;
  const id = button.dataset.userId;
  if (!id || !action) return;

  if (action === "save") {
    const card = button.closest<HTMLElement>("[data-user-id]");
    const group = card?.querySelector<HTMLElement>("[data-access-group]");
    const access = group ? readAccessFromContainer(group) : null;
    if (!access) {
      showMessage("Pick Full admin or at least one section.");
      return;
    }
    button.disabled = true;
    try {
      await invokeAdminUsers({ action: "setAccess", id, role: access.role, tabs: access.tabs });
      await loadAdminUsers();
      showMessage(`Access updated to ${accessSummary(access)}.`);
    } catch (err) {
      showMessage(err instanceof Error ? err.message : "Could not update access.");
      button.disabled = false;
    }
    return;
  }

  if (action !== "delete") return;
  if (!confirm("Permanently delete this admin account? They will no longer be able to sign in.")) return;

  button.disabled = true;
  try {
    await invokeAdminUsers({ action: "delete", id });
    await loadAdminUsers();
    showMessage("Admin account deleted.");
  } catch (err) {
    showMessage(err instanceof Error ? err.message : "Could not delete admin.");
    button.disabled = false;
  }
});

if (cameraForm) {
  cameraForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (cameraSubmit) {
      cameraSubmit.disabled = true;
      cameraSubmit.textContent = "Saving…";
    }

    try {
      const enabled = await saveRunwayCamera();
      showMessage(
        enabled
          ? "Runway camera saved — the Watch live panel is on the home page."
          : "Runway camera saved — the panel is hidden on the home page.",
      );
    } catch (err) {
      showMessage(err instanceof Error ? err.message : "Save failed. Please try again.");
    } finally {
      if (cameraSubmit) {
        cameraSubmit.disabled = false;
        cameraSubmit.textContent = "Save camera";
      }
    }
  });
}

document.addEventListener("click", async (event) => {
  const target = event.target as HTMLElement;
  const button = target.closest("button[data-action]") as HTMLButtonElement | null;
  if (!button || button.dataset.action === "unpublish") return;

  const card = button.closest(".admin-card") as HTMLElement | null;
  if (!card) return;

  const id = card.dataset.id;
  const kind = card.dataset.kind;
  const status = button.dataset.action as "approved" | "rejected";
  if (!id || !kind || !status) return;

  button.disabled = true;

  try {
    if (kind === "pilot") {
      await updatePilotStatus(id, status);
      card.remove();
      if (pilotPendingList?.children.length === 0 && pilotPendingEmpty) {
        pilotPendingEmpty.hidden = false;
      }
      if (status === "approved") await loadPilotLive();
      showMessage(
        status === "approved"
          ? "Approved — profile is now live on Meet the Planes."
          : "Rejected — pilot submission removed from the pending queue.",
      );
    } else if (kind === "event") {
      await updateEventStatus(id, status);
      card.remove();
      if (eventPendingList?.children.length === 0 && eventPendingEmpty) {
        eventPendingEmpty.hidden = false;
      }
      if (status === "approved") {
        await loadEventLive();
        await refreshEventTitles();
      }
      showMessage(
        status === "approved"
          ? "Approved — event is now live on the Events page."
          : "Rejected — event submission removed from the pending queue.",
      );
    } else if (kind === "event-rsvp") {
      await updateEventRsvpStatus(id, status);
      card.remove();
      if (eventRsvpPendingList?.children.length === 0 && eventRsvpPendingEmpty) {
        eventRsvpPendingEmpty.hidden = false;
      }
      showMessage(
        status === "approved"
          ? "Approved — RSVP is now counted on the Events page."
          : "Rejected — RSVP removed from the pending queue.",
      );
    } else if (kind === "event-photo") {
      await updateEventPhotoStatus(id, status);
      card.remove();
      if (eventPhotoPendingList?.children.length === 0 && eventPhotoPendingEmpty) {
        eventPhotoPendingEmpty.hidden = false;
      }
      showMessage(
        status === "approved"
          ? "Approved — photo is now live on the Events page."
          : "Rejected — photo removed from the pending queue.",
      );
    } else {
      await updateFlyoutStatus(id, status);
      card.remove();
      if (flyoutPendingList?.children.length === 0 && flyoutPendingEmpty) {
        flyoutPendingEmpty.hidden = false;
      }
      if (status === "approved") await loadFlyoutLive();
      showMessage(
        status === "approved"
          ? "Approved — fly-out is now live on Plan Your Next Adventure."
          : "Rejected — fly-out submission removed from the pending queue.",
      );
    }
  } catch (err) {
    showMessage(err instanceof Error ? err.message : "Update failed. Please try again.");
    button.disabled = false;
  }
});

document.addEventListener("submit", async (event) => {
  const form = (event.target as HTMLElement).closest("form.admin-edit-form") as HTMLFormElement | null;
  if (!form) return;

  event.preventDefault();

  const card = form.closest(".admin-card") as HTMLElement | null;
  if (!card) return;

  const id = card.dataset.id;
  const kind = form.dataset.kind;
  if (!id || !kind) return;

  const data = new FormData(form);
  const submitBtn = form.querySelector('button[type="submit"]') as HTMLButtonElement | null;
  if (submitBtn) submitBtn.disabled = true;

  try {
    const supabase = getSupabase();

    if (kind === "pilot") {
      const name = String(data.get("name") ?? "").trim();
      const email = String(data.get("email") ?? "").trim();
      const aircraft = String(data.get("aircraft") ?? "").trim();
      const bio = String(data.get("bio") ?? "").trim();
      const showName = data.get("show_name") === "on";

      const { error } = await supabase
        .from("pilot_submissions")
        .update({ name, email, aircraft: aircraft || null, bio, show_name: showName })
        .eq("id", id)
        .eq("status", "approved");

      if (error) throw error;
      showMessage(`Saved changes for ${name}.`);
      await loadPilotLive();
    } else if (kind === "event") {
      const title = String(data.get("title") ?? "").trim();
      const event_date = String(data.get("event_date") ?? "").trim();
      const event_time = String(data.get("event_time") ?? "").trim();
      const location = String(data.get("location") ?? "").trim();
      const description = String(data.get("description") ?? "").trim();
      const submitter_name = String(data.get("submitter_name") ?? "").trim();
      const submitter_email = String(data.get("submitter_email") ?? "").trim();

      const { error } = await supabase
        .from("event_submissions")
        .update({
          title,
          event_date,
          event_time: event_time || null,
          location: location || null,
          description,
          submitter_name,
          submitter_email,
        })
        .eq("id", id)
        .eq("status", "approved");

      if (error) throw error;
      showMessage(`Saved changes for ${title}.`);
      await loadEventLive();
    } else {
      const name = String(data.get("name") ?? "").trim();
      const meta = String(data.get("meta") ?? "").trim();
      const description = String(data.get("description") ?? "").trim();
      const submitter_name = String(data.get("submitter_name") ?? "").trim();
      const submitter_email = String(data.get("submitter_email") ?? "").trim();

      const { error } = await supabase
        .from("flyout_submissions")
        .update({
          name,
          meta: meta || null,
          description,
          submitter_name,
          submitter_email,
        })
        .eq("id", id)
        .eq("status", "approved");

      if (error) throw error;
      showMessage(`Saved changes for ${name}.`);
      await loadFlyoutLive();
    }
  } catch (err) {
    showMessage(err instanceof Error ? err.message : "Save failed. Please try again.");
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

document.addEventListener("click", async (event) => {
  const target = event.target as HTMLElement;
  const button = target.closest('button[data-action="unpublish"]') as HTMLButtonElement | null;
  if (!button) return;

  const card = button.closest(".admin-card") as HTMLElement | null;
  if (!card) return;

  const id = card.dataset.id;
  const kind = card.dataset.kind;
  if (!id || !kind) return;

  const label =
    kind === "pilot"
      ? ((card.querySelector('input[name="name"]') as HTMLInputElement | null)?.value ?? "this pilot")
      : kind === "event"
        ? ((card.querySelector('input[name="title"]') as HTMLInputElement | null)?.value ?? "this event")
        : ((card.querySelector('input[name="name"]') as HTMLInputElement | null)?.value ?? "this fly-out");

  const page =
    kind === "pilot"
      ? "Meet the Planes"
      : kind === "event"
        ? "Events"
        : "Plan Your Next Adventure";
  if (!confirm(`Remove ${label} from the public ${page} page?`)) return;

  button.disabled = true;

  try {
    if (kind === "pilot") {
      await updatePilotStatus(id, "rejected");
      card.remove();
      if (pilotLiveList?.children.length === 0 && pilotLiveEmpty) {
        pilotLiveEmpty.hidden = false;
      }
    } else if (kind === "event") {
      await updateEventStatus(id, "rejected");
      card.remove();
      if (eventLiveList?.children.length === 0 && eventLiveEmpty) {
        eventLiveEmpty.hidden = false;
      }
    } else {
      await updateFlyoutStatus(id, "rejected");
      card.remove();
      if (flyoutLiveList?.children.length === 0 && flyoutLiveEmpty) {
        flyoutLiveEmpty.hidden = false;
      }
    }
    showMessage(`${label} was removed from the public page.`);
  } catch (err) {
    showMessage(err instanceof Error ? err.message : "Remove failed. Please try again.");
    button.disabled = false;
  }
});

(async () => {
  const supabase = getSupabase();
  const { data } = await supabase.auth.getSession();
  if (data.session) {
    await showDashboard();
  }
})();
