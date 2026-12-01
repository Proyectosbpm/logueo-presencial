import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigin = Deno.env.get("APP_ALLOWED_ORIGIN") ?? "https://carrilloalpinito70.github.io";
const corsHeaders = {
  "Access-Control-Allow-Origin": allowedOrigin,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
function readDefaultKey(name: string): string {
  const raw = Deno.env.get(name);
  if (!raw) return "";
  try {
    const keys: unknown = JSON.parse(raw);
    if (typeof keys !== "object" || keys === null || Array.isArray(keys)) return "";
    const value = Reflect.get(keys, "default");
    return typeof value === "string" ? value : "";
  } catch (error) {
    console.error(`Invalid ${name} configuration`, error instanceof Error ? error.message : "unknown error");
    return "";
  }
}

const publishableKey = readDefaultKey("SUPABASE_PUBLISHABLE_KEYS");
const secretKey = readDefaultKey("SUPABASE_SECRET_KEYS");
const bootstrapToken = Deno.env.get("BOOTSTRAP_ADMIN_TOKEN") ?? "";
const usernamePattern = /^[a-z0-9._-]{3,30}$/;
const authEmailDomain = "logueo.invalid";

const adminClient = createClient(supabaseUrl, secretKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function equalSecret(actual: string, expected: string): boolean {
  if (!actual || actual.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < actual.length; index++) {
    difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

function cleanUser(body: Record<string, unknown>) {
  const username = String(body.username ?? "").trim().toLowerCase();
  const fullName = String(body.fullName ?? "").trim();
  const password = String(body.password ?? "");
  const role = String(body.role ?? "");

  if (!usernamePattern.test(username)) {
    throw new Error("El usuario debe tener entre 3 y 30 caracteres: letras, números, punto, guion o guion bajo.");
  }
  if (fullName.length < 2 || fullName.length > 100) {
    throw new Error("El nombre debe tener entre 2 y 100 caracteres.");
  }
  if (password.length < 8 || password.length > 128) {
    throw new Error("La contraseña debe tener entre 8 y 128 caracteres.");
  }
  if (role !== "asesor" && role !== "admin") {
    throw new Error("Selecciona un rol válido.");
  }
  return { username, fullName, password, role };
}

async function createAuthProfile(
  username: string,
  fullName: string,
  role: string,
  password: string,
  mustChangePassword: boolean,
) {
  const email = `${username}@${authEmailDomain}`;
  const { data: created, error: createError } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { username },
  });
  if (createError) throw createError;
  if (!created.user) throw new Error("No se pudo crear la cuenta.");

  const { error: profileError } = await adminClient.from("profiles").insert({
    id: created.user.id,
    username,
    full_name: fullName,
    role,
    active: true,
    must_change_password: mustChangePassword,
  });
  if (profileError) {
    const { error: rollbackError } = await adminClient.auth.admin.deleteUser(created.user.id);
    if (rollbackError) console.error("Could not roll back orphaned auth user", rollbackError.message);
    throw profileError;
  }
  return { id: created.user.id, username, full_name: fullName, role, active: true };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") return reply(405, { error: "Método no permitido." });
  if (!supabaseUrl || !publishableKey || !secretKey) {
    return reply(500, { error: "La función no está configurada." });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return reply(400, { error: "La solicitud no tiene un formato válido." });
  }
  const action = String(body.action ?? "");

  try {
    if (action === "bootstrap_status") {
      const { data: existingAdmin, error } = await adminClient
        .from("profiles")
        .select("id")
        .eq("role", "admin")
        .limit(1);
      if (error) throw error;
      return reply(200, { available: !existingAdmin?.length && Boolean(bootstrapToken) });
    }

    if (action === "bootstrap_admin") {
      if (!bootstrapToken || !equalSecret(String(body.bootstrapToken ?? ""), bootstrapToken)) {
        return reply(401, { error: "El token de activación no es válido." });
      }
      const { data: existingAdmin, error: lookupError } = await adminClient
        .from("profiles")
        .select("id")
        .eq("role", "admin")
        .limit(1);
      if (lookupError) throw lookupError;
      if (existingAdmin?.length) {
        return reply(409, { error: "La cuenta administradora inicial ya fue creada." });
      }
      const { username, fullName, password } = cleanUser({ ...body, role: "admin" });
      const user = await createAuthProfile(username, fullName, "admin", password, false);
      return reply(201, { user });
    }

    const authorization = request.headers.get("Authorization") ?? "";
    const accessToken = authorization.replace(/^Bearer\s+/i, "");
    if (!accessToken) return reply(401, { error: "Inicia sesión para continuar." });

    const authClient = createClient(supabaseUrl, publishableKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(accessToken);
    if (authError || !authData.user) return reply(401, { error: "La sesión venció. Inicia sesión nuevamente." });

    const actorId = authData.user.id;
    const { data: actor, error: actorError } = await adminClient
      .from("profiles")
      .select("role, active, must_change_password")
      .eq("id", actorId)
      .maybeSingle();
    if (actorError) throw actorError;
    if (!actor?.active) return reply(403, { error: "La cuenta está inactiva." });

    if (action === "complete_password_change") {
      const { error } = await adminClient
        .from("profiles")
        .update({ must_change_password: false })
        .eq("id", actorId);
      if (error) throw error;
      return reply(200, { updated: true });
    }

    if (actor.must_change_password) {
      return reply(403, { error: "Debes cambiar tu contraseña antes de continuar." });
    }
    if (actor.role !== "admin") return reply(403, { error: "No tienes permiso para esta acción." });

    if (action === "create_user") {
      const clean = cleanUser(body);
      const user = await createAuthProfile(
        clean.username,
        clean.fullName,
        clean.role,
        clean.password,
        true,
      );
      return reply(201, { user });
    }

    if (action === "set_active") {
      const username = String(body.username ?? "").trim().toLowerCase();
      const active = body.active;
      if (!usernamePattern.test(username) || typeof active !== "boolean") {
        return reply(400, { error: "El usuario o el estado no son válidos." });
      }
      const { data: target, error: targetError } = await adminClient
        .from("profiles")
        .select("id, role")
        .eq("username", username)
        .maybeSingle();
      if (targetError) throw targetError;
      if (!target) return reply(404, { error: "No se encontró el usuario." });
      if (!active && target.id === actorId) {
        return reply(400, { error: "No puedes desactivar tu propia cuenta." });
      }
      if (!active && target.role === "admin") {
        const { count, error: countError } = await adminClient
          .from("profiles")
          .select("id", { count: "exact", head: true })
          .eq("role", "admin")
          .eq("active", true);
        if (countError) throw countError;
        if ((count ?? 0) <= 1) {
          return reply(400, { error: "No puedes desactivar el último administrador activo." });
        }
      }
      const { error } = await adminClient.from("profiles").update({ active }).eq("id", target.id);
      if (error) throw error;
      return reply(200, { username, active });
    }

    if (action === "reset_password") {
      const username = String(body.username ?? "").trim().toLowerCase();
      const password = String(body.password ?? "");
      if (!usernamePattern.test(username)) return reply(400, { error: "El usuario no es válido." });
      if (password.length < 8 || password.length > 128) {
        return reply(400, { error: "La contraseña debe tener entre 8 y 128 caracteres." });
      }
      const { data: target, error: targetError } = await adminClient
        .from("profiles")
        .select("id")
        .eq("username", username)
        .maybeSingle();
      if (targetError) throw targetError;
      if (!target) return reply(404, { error: "No se encontró el usuario." });
      const { error: passwordError } = await adminClient.auth.admin.updateUserById(target.id, { password });
      if (passwordError) throw passwordError;
      const { error: profileError } = await adminClient
        .from("profiles")
        .update({ must_change_password: true })
        .eq("id", target.id);
      if (profileError) throw profileError;
      return reply(200, { username, reset: true });
    }

    return reply(400, { error: "La acción solicitada no existe." });
  } catch (error) {
    const errorDetails = error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
        ? error.message
        : "unknown error";
    console.error("manage-user error", errorDetails);
    const message = error instanceof Error ? error.message : "Ocurrió un error inesperado.";
    return reply(400, { error: message });
  }
});
