import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SECTION_TABS = ["notams", "pilots", "events", "flyouts", "messages"] as const;
type SectionTab = (typeof SECTION_TABS)[number];
type AccessRole = "full" | "custom";

type AdminAccess = {
  role: AccessRole;
  tabs: SectionTab[];
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalizeTabs(value: unknown): SectionTab[] {
  if (!Array.isArray(value)) return [];
  const tabs: SectionTab[] = [];
  for (const item of value) {
    if (
      typeof item === "string" &&
      (SECTION_TABS as readonly string[]).includes(item) &&
      !tabs.includes(item as SectionTab)
    ) {
      tabs.push(item as SectionTab);
    }
  }
  return tabs;
}

function resolveAccess(meta: Record<string, unknown> | undefined | null): AdminAccess {
  const roleValue = meta?.admin_role;
  if (roleValue === "notams") return { role: "custom", tabs: ["notams"] };
  if (roleValue === "custom") return { role: "custom", tabs: normalizeTabs(meta?.admin_tabs) };
  return { role: "full", tabs: [...SECTION_TABS] };
}

function parseAccess(body: { role?: string; tabs?: unknown }): AdminAccess | { error: string } {
  if (body.role === "full") {
    return { role: "full", tabs: [...SECTION_TABS] };
  }
  const tabs = normalizeTabs(body.tabs);
  if (tabs.length === 0) {
    return { error: "Pick at least one section, or choose Full admin." };
  }
  return { role: "custom", tabs };
}

function metadataForAccess(access: AdminAccess): Record<string, unknown> {
  if (access.role === "full") {
    return { admin_role: "full", admin_tabs: [...SECTION_TABS] };
  }
  return { admin_role: "custom", admin_tabs: access.tabs };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing authorization" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceKey) {
      return json({ error: "Server is missing Supabase credentials" }, 500);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: userError,
    } = await userClient.auth.getUser();
    if (userError || !user) return json({ error: "Unauthorized" }, 401);
    if (resolveAccess(user.app_metadata as Record<string, unknown>).role !== "full") {
      return json({ error: "Full admin access required" }, 403);
    }

    const admin = createClient(supabaseUrl, serviceKey);
    const body = (await req.json()) as {
      action?: string;
      email?: string;
      password?: string;
      role?: string;
      tabs?: unknown;
      id?: string;
    };
    const action = body.action;

    if (action === "list") {
      const { data, error } = await admin.auth.admin.listUsers({ perPage: 200, page: 1 });
      if (error) throw error;
      const users = (data.users ?? [])
        .map((u) => {
          const access = resolveAccess(u.app_metadata as Record<string, unknown>);
          return {
            id: u.id,
            email: u.email ?? "",
            role: access.role,
            tabs: access.tabs,
            created_at: u.created_at,
          };
        })
        .sort((a, b) => a.email.localeCompare(b.email));
      return json({ users });
    }

    if (action === "create") {
      const email = String(body.email ?? "").trim().toLowerCase();
      const password = String(body.password ?? "");
      const access = parseAccess(body);
      if ("error" in access) return json({ error: access.error }, 400);
      if (!email || password.length < 8) {
        return json({ error: "Email and a password of at least 8 characters are required." }, 400);
      }
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        app_metadata: metadataForAccess(access),
      });
      if (error) throw error;
      return json({
        user: {
          id: data.user.id,
          email: data.user.email ?? email,
          role: access.role,
          tabs: access.tabs,
          created_at: data.user.created_at,
        },
      });
    }

    if (action === "setAccess") {
      const id = String(body.id ?? "");
      const access = parseAccess(body);
      if ("error" in access) return json({ error: access.error }, 400);
      if (!id) return json({ error: "Missing user id" }, 400);
      if (id === user.id) return json({ error: "You cannot change your own access." }, 400);
      const { data, error } = await admin.auth.admin.updateUserById(id, {
        app_metadata: metadataForAccess(access),
      });
      if (error) throw error;
      return json({
        user: {
          id: data.user.id,
          email: data.user.email ?? "",
          role: access.role,
          tabs: access.tabs,
          created_at: data.user.created_at,
        },
      });
    }

    if (action === "delete") {
      const id = String(body.id ?? "");
      if (!id) return json({ error: "Missing user id" }, 400);
      if (id === user.id) return json({ error: "You cannot delete your own account." }, 400);
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) throw error;
      return json({ ok: true });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Request failed";
    return json({ error: message }, 500);
  }
});
