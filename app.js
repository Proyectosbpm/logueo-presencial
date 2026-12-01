const SITE_LIST = [
  "Bogotá - Carrera 3 No. 18-32, Oficina Principal",
  "Bogotá - Calle 57 No. 8-69 Local 46-48 y 50, Sede Chapinero",
  "Barranquilla - Calle 70 No. 53-74, oficina 301A, piso 3, Edificio Centro Financiero",
  "Bucaramanga - Carrera 29 No. 45-45, oficina 703",
  "Cali - Calle 13A No. 100-35, local 4, Edificio Torre Empresarial",
  "Medellín - Calle 52 No. 47-42, oficina 1002",
  "Cartagena - Carrera 32 No. 9-45, oficina 901 y 902, edificio Banco del Estado",
  "Sincelejo - Calle 23 No. 19 - 18",
  "Montería - Calle 31 No. 4-47 - Piso 5"
];

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const CONFIG = window.LOGUEO_SUPABASE_CONFIG || {};
const DATE_FORMAT = new Intl.DateTimeFormat("es-CO", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Bogota"
});

let supabase;
let currentAuthUser;
let currentProfile;
let records = [];
let users = [];
let todayActions = new Set();
let activeView = "dashboard";
let toastTimer;

function showToast(message, type = "success") {
  const toast = $("#toast");
  toast.textContent = message;
  toast.className = `toast show ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.className = "toast"; }, 4200);
}

function showNotice(selector, message, type = "info") {
  const notice = $(selector);
  notice.textContent = message;
  notice.className = `notice notice-${type}`;
  notice.hidden = false;
}

function setBusy(button, busy, label) {
  if (busy) {
    button.dataset.originalText = button.textContent;
    button.disabled = true;
    if (label) button.textContent = label;
    return;
  }
  button.disabled = false;
  if (button.dataset.originalText) {
    button.textContent = button.dataset.originalText;
    delete button.dataset.originalText;
  }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]);
}

function errorMessage(error) {
  return error?.message || "Ocurrió un error inesperado. Intenta nuevamente.";
}

function setScreens(screen) {
  $("#login-screen").hidden = screen !== "login";
  $("#bootstrap-screen").hidden = screen !== "bootstrap";
  $("#app-screen").hidden = screen !== "app";
  $("#password-screen").hidden = screen !== "password";
  $("#account-bar").hidden = screen !== "app";
}

function setCurrentIdentity() {
  $("#user-name").textContent = currentProfile.full_name;
  $("#user-role").textContent = currentProfile.role === "admin" ? "Administrador" : "Asesor";
  $("#user-avatar").textContent = currentProfile.full_name.trim().charAt(0).toUpperCase();
  $("#welcome-title").textContent = `Hola, ${currentProfile.full_name.split(/\s+/)[0]}`;
  $("#dashboard-description").textContent = currentProfile.role === "admin"
    ? "Aquí tienes la actividad de asistencia de todos los usuarios."
    : "Consulta tu actividad y registra tu jornada.";
  $$(".admin-only").forEach((element) => { element.hidden = currentProfile.role !== "admin"; });
  $("#export-csv").hidden = currentProfile.role !== "admin";
  $("#advisor-filter-wrap").hidden = currentProfile.role !== "admin";
}

function resetToLogin() {
  currentAuthUser = undefined;
  currentProfile = undefined;
  records = [];
  users = [];
  todayActions.clear();
  $("#account-bar").hidden = true;
  setScreens("login");
}

async function loadProfile(authUser) {
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, username, full_name, role, active, must_change_password")
    .eq("id", authUser.id)
    .maybeSingle();
  if (error) throw error;
  if (!profile || !profile.active) {
    await supabase.auth.signOut();
    throw new Error("La cuenta no está activa. Contacta al administrador.");
  }
  currentAuthUser = authUser;
  currentProfile = profile;
  if (profile.must_change_password) {
    setScreens("password");
    return;
  }
  setCurrentIdentity();
  setScreens("app");
  await loadDashboard();
  await loadReports();
}

async function checkBootstrapAvailability() {
  const { data, error } = await supabase.functions.invoke("manage-user", {
    body: { action: "bootstrap_status" }
  });
  if (error) {
    showNotice("#connection-notice", "El backend está conectado, pero no se pudo consultar la configuración inicial. Revisa que la función manage-user esté desplegada.", "error");
    return;
  }
  $("#show-bootstrap").hidden = data?.available !== true;
}

async function invokeManageUser(body) {
  const { data, error } = await supabase.functions.invoke("manage-user", { body });
  if (error) {
    const serverMessage = data?.error || error.context?.error || error.message;
    throw new Error(serverMessage || "No se pudo completar la operación.");
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

function populateSites() {
  $("#site-select").innerHTML = SITE_LIST
    .map((site) => `<option value="${escapeHtml(site)}">${escapeHtml(site)}</option>`)
    .join("");
}

function openView(viewName) {
  if (viewName === "users" && currentProfile?.role !== "admin") {
    showToast("No tienes permiso para abrir esta sección.", "error");
    return;
  }
  activeView = viewName;
  $$(".view").forEach((view) => { view.hidden = view.id !== `view-${viewName}`; });
  $$(".nav-item").forEach((button) => { button.classList.toggle("active", button.dataset.view === viewName); });
  const currentButton = $(`.nav-item[data-view="${viewName}"]`);
  $("#mobile-view-title").textContent = currentButton?.textContent.trim() || "Resumen";
  $(".sidebar").classList.remove("open");
  if (viewName === "dashboard") loadDashboard();
  if (viewName === "attendance") {
    loadTodayActions().catch((error) => {
      showToast(`No se pudo consultar la asistencia de hoy: ${errorMessage(error)}`, "error");
    });
  }
  if (viewName === "reports") loadReports();
  if (viewName === "users") loadUsers();
}

function todayInBogota() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
}

function bogotaDayBounds() {
  const [year, month, day] = todayInBogota().split("-").map(Number);
  const start = new Date(Date.UTC(year, month - 1, day, 5));
  return {
    start: start.toISOString(),
    end: new Date(start.getTime() + 24 * 60 * 60 * 1000).toISOString()
  };
}

function updateAttendanceButtons() {
  $("#clock-in").disabled = currentProfile?.role !== "asesor" || todayActions.has("Entrada");
  $("#clock-out").disabled = currentProfile?.role !== "asesor" || todayActions.has("Salida");
}

async function loadTodayActions() {
  if (!currentAuthUser || currentProfile?.role !== "asesor") {
    updateAttendanceButtons();
    return;
  }
  const { start, end } = bogotaDayBounds();
  const { data, error } = await supabase
    .from("attendance_records")
    .select("action")
    .eq("user_id", currentAuthUser.id)
    .gte("created_at", start)
    .lt("created_at", end);
  if (error) throw error;
  todayActions = new Set((data || []).map((record) => record.action));
  updateAttendanceButtons();
}

async function loadTodayRecords() {
  const { start, end } = bogotaDayBounds();
  const pageSize = 1000;
  const allRecords = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("attendance_records")
      .select("id,user_id,site,action,created_at,location_status")
      .gte("created_at", start)
      .lt("created_at", end)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    allRecords.push(...(data || []));
    if (!data || data.length < pageSize) return allRecords;
  }
}

async function loadActiveAdvisors() {
  const pageSize = 1000;
  const advisors = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id,full_name")
      .eq("role", "asesor")
      .eq("active", true)
      .order("full_name")
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    advisors.push(...(data || []));
    if (!data || data.length < pageSize) return advisors;
  }
}

function dateOnly(record) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date(record.created_at));
}

function timeOnly(record) {
  return new Intl.DateTimeFormat("es-CO", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Bogota"
  }).format(new Date(record.created_at));
}

function displayDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "—" : DATE_FORMAT.format(date);
}

function profileFromRecord(record) {
  return Array.isArray(record.profiles) ? record.profiles[0] : record.profiles;
}

function recordName(record) {
  return profileFromRecord(record)?.full_name || currentProfile?.full_name || "Asesor";
}

async function loadRecords() {
  const { data, error } = await supabase
    .from("attendance_records")
    .select("id,user_id,site,action,created_at,latitude,longitude,accuracy,location_status,profiles(username,full_name)")
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) throw error;
  records = data || [];
  return records;
}

function latestFirst(items) {
  return [...items].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

function filteredRecords() {
  const from = $("#filter-from").value;
  const to = $("#filter-to").value;
  const selectedUser = $("#filter-advisor").value;
  return records.filter((record) => {
    const localDate = dateOnly(record);
    if (from && localDate < from) return false;
    if (to && localDate > to) return false;
    if (selectedUser && record.user_id !== selectedUser) return false;
    return true;
  });
}

function buildStat(label, value, note, icon) {
  return `<article class="stat-card"><div class="stat-top"><span>${escapeHtml(label)}</span><span class="stat-icon">${icon}</span></div><strong class="stat-value">${escapeHtml(value)}</strong><small class="stat-note">${escapeHtml(note)}</small></article>`;
}

function renderAttendanceAlerts(todayRecords, advisors) {
  const advisorsWithRecords = new Set(todayRecords.map((record) => record.user_id));
  const missingAdvisors = advisors.filter((advisor) => !advisorsWithRecords.has(advisor.id));
  const sitesWithRecords = new Set(todayRecords.map((record) => record.site));
  const missingSites = SITE_LIST.filter((site) => !sitesWithRecords.has(site));
  const pendingCount = missingAdvisors.length + missingSites.length;

  $("#attendance-alert-count").textContent = pendingCount
    ? `${pendingCount} pendiente${pendingCount === 1 ? "" : "s"}`
    : "Sin pendientes";
  $("#attendance-alert-count").classList.toggle("is-clear", pendingCount === 0);
  $("#attendance-alerts").classList.toggle("is-clear", pendingCount === 0);
  $("#missing-advisor-count").textContent = String(missingAdvisors.length);
  $("#missing-site-count").textContent = String(missingSites.length);
  $("#missing-advisors").innerHTML = missingAdvisors.length
    ? `<ul>${missingAdvisors.map((advisor) => `<li>${escapeHtml(advisor.full_name)}</li>`).join("")}</ul>`
    : `<p class="alert-clear">${advisors.length ? "Todos los asesores activos registraron asistencia hoy." : "No hay asesores activos."}</p>`;
  $("#missing-sites").innerHTML = missingSites.length
    ? `<ul>${missingSites.map((site) => `<li>${escapeHtml(site)}</li>`).join("")}</ul>`
    : `<p class="alert-clear">Todas las sedes registraron asistencia hoy.</p>`;
}

async function loadDashboard() {
  try {
    await loadRecords();
    const today = todayInBogota();
    const isAdmin = currentProfile.role === "admin";
    const [todaysRecords, advisors] = isAdmin
      ? await Promise.all([loadTodayRecords(), loadActiveAdvisors()])
      : [records.filter((record) => dateOnly(record) === today), []];
    if (isAdmin) renderAttendanceAlerts(todaysRecords, advisors);
    const captured = todaysRecords.filter((record) => record.location_status === "Registrada").length;
    const cards = isAdmin
      ? [
          buildStat("Registros de hoy", String(todaysRecords.length), `${todaysRecords.filter((record) => record.action === "Entrada").length} entradas · ${todaysRecords.filter((record) => record.action === "Salida").length} salidas`, "◷"),
          buildStat("Asesores con actividad", String(new Set(todaysRecords.map((record) => record.user_id)).size), "Con registro de hoy", "♙"),
          buildStat("GPS capturado hoy", `${todaysRecords.length ? Math.round((captured / todaysRecords.length) * 100) : 0}%`, `${captured} de ${todaysRecords.length} registros`, "⌖"),
          buildStat("Registros consultables", String(records.length), "Hasta 1.000 más recientes", "▤")
        ]
      : [
          buildStat("Mis registros de hoy", String(todaysRecords.length), `${todaysRecords.filter((record) => record.action === "Entrada").length} entradas · ${todaysRecords.filter((record) => record.action === "Salida").length} salidas`, "◷"),
          buildStat("GPS capturado hoy", `${todaysRecords.length ? Math.round((captured / todaysRecords.length) * 100) : 0}%`, `${captured} de ${todaysRecords.length} registros`, "⌖"),
          buildStat("Total de registros", String(records.length), "En el período consultable", "▤"),
          buildStat("Sedes disponibles", String(SITE_LIST.length), "Selecciona la sede al marcar", "⌂")
        ];
    $("#stats-grid").innerHTML = cards.join("");
    renderActivityChart(records);
    renderRecentRecords(records.slice(0, 5));
  } catch (error) {
    showToast(`No se pudo cargar el resumen: ${errorMessage(error)}`, "error");
  }
}

function renderActivityChart(source) {
  const days = [];
  const now = new Date();
  for (let offset = 6; offset >= 0; offset--) {
    const day = new Date(now);
    day.setDate(day.getDate() - offset);
    const key = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(day);
    const recordsForDay = source.filter((record) => dateOnly(record) === key);
    days.push({
      key,
      label: new Intl.DateTimeFormat("es-CO", { weekday: "short", timeZone: "America/Bogota" }).format(day).replace(".", ""),
      entries: recordsForDay.filter((record) => record.action === "Entrada").length,
      exits: recordsForDay.filter((record) => record.action === "Salida").length
    });
  }
  const maximum = Math.max(1, ...days.map((day) => day.entries + day.exits));
  $("#activity-chart").innerHTML = days.map((day) => {
    const entryHeight = Math.max(3, (day.entries / maximum) * 120);
    const exitHeight = Math.max(3, (day.exits / maximum) * 120);
    return `<div class="chart-day" title="${day.entries + day.exits} registros"><div class="chart-bars"><span class="chart-bar" style="height:${entryHeight}px"></span><span class="chart-bar out" style="height:${exitHeight}px"></span></div><span class="chart-count">${day.entries + day.exits}</span><span>${escapeHtml(day.label)}</span></div>`;
  }).join("");
}

function renderRecentRecords(items) {
  const container = $("#recent-records");
  if (!items.length) {
    container.innerHTML = `<p class="empty-state">Todavía no hay registros de asistencia.</p>`;
    return;
  }
  container.innerHTML = items.map((record) => `
    <div class="recent-row">
      <span class="recent-symbol">${record.action === "Entrada" ? "↗" : "↙"}</span>
      <span><strong>${escapeHtml(recordName(record))} · ${escapeHtml(record.action)}</strong><small>${escapeHtml(record.site)}</small></span>
      <time class="recent-time">${escapeHtml(timeOnly(record))}</time>
    </div>`).join("");
}

async function requestLocation() {
  if (!navigator.geolocation) {
    return { location_status: "No disponible", latitude: null, longitude: null, accuracy: null };
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({
        location_status: "Registrada",
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy
      }),
      () => resolve({
        location_status: "No disponible",
        latitude: null,
        longitude: null,
        accuracy: null
      }),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 6000 }
    );
  });
}

async function registerAttendance(action, button) {
  if (!currentAuthUser || currentProfile.role !== "asesor") return;
  if (todayActions.has(action)) {
    showNotice("#location-status", `Ya registraste ${action.toLowerCase()} hoy. Solo se permite una vez por día.`, "error");
    return;
  }
  const site = $("#site-select").value;
  setBusy(button, true, "Consultando ubicación…");
  try {
    const location = await requestLocation();
    if (location.location_status === "No disponible") {
      showNotice("#location-status", "No se pudo obtener la ubicación. Puedes registrar la asistencia sin coordenadas.", "info");
    }
    const { error } = await supabase.from("attendance_records").insert({
      user_id: currentAuthUser.id,
      site,
      action,
      ...location
    });
    if (error) {
      if (error.code === "23505") {
        todayActions.add(action);
        throw new Error(`Ya registraste ${action.toLowerCase()} hoy. Solo se permite una vez por día.`);
      }
      throw error;
    }
    todayActions.add(action);
    showNotice("#location-status", location.location_status === "Registrada"
      ? `${action} registrada. GPS guardado con precisión aproximada de ${Math.round(location.accuracy)} m.`
      : `${action} registrada. La ubicación quedó como no disponible.`, "success");
    showToast(`${action} registrada correctamente.`);
    await loadDashboard();
    await loadReports();
  } catch (error) {
    showToast(`No se pudo registrar la asistencia: ${errorMessage(error)}`, "error");
  } finally {
    setBusy(button, false);
    updateAttendanceButtons();
  }
}

async function loadReports() {
  try {
    await loadRecords();
    if (currentProfile.role === "admin") await loadAdvisorFilter();
    renderReportRows();
  } catch (error) {
    showToast(`No se pudieron cargar los reportes: ${errorMessage(error)}`, "error");
  }
}

async function loadAdvisorFilter() {
  const { data, error } = await supabase
    .from("profiles")
    .select("id,username,full_name")
    .eq("role", "asesor")
    .order("full_name");
  if (error) throw error;
  const select = $("#filter-advisor");
  const selected = select.value;
  select.innerHTML = `<option value="">Todos los asesores</option>${(data || []).map((user) =>
    `<option value="${escapeHtml(user.id)}">${escapeHtml(user.full_name)}</option>`
  ).join("")}`;
  select.value = selected;
}

function renderReportRows() {
  const filtered = latestFirst(filteredRecords());
  $("#report-empty").hidden = filtered.length !== 0;
  $("#report-summary").innerHTML = [
    `<span>${filtered.length} registros</span>`,
    `<span>${filtered.filter((record) => record.action === "Entrada").length} entradas</span>`,
    `<span>${filtered.filter((record) => record.action === "Salida").length} salidas</span>`,
    `<span>${filtered.filter((record) => record.location_status === "Registrada").length} con GPS</span>`
  ].join("");
  $("#report-rows").innerHTML = filtered.map((record) => {
    const location = record.location_status === "Registrada" &&
      Number.isFinite(Number(record.latitude)) &&
      Number.isFinite(Number(record.longitude))
      ? `<a class="map-link" href="https://www.openstreetmap.org/?mlat=${encodeURIComponent(record.latitude)}&mlon=${encodeURIComponent(record.longitude)}#map=17/${encodeURIComponent(record.latitude)}/${encodeURIComponent(record.longitude)}" target="_blank" rel="noopener">Ver mapa</a><small> ±${escapeHtml(Math.round(record.accuracy))} m</small>`
      : `<span class="muted">No disponible</span>`;
    return `<tr>
      <td>${escapeHtml(displayDate(record.created_at))}</td>
      <td>${escapeHtml(recordName(record))}</td>
      <td>${escapeHtml(record.site)}</td>
      <td><span class="pill ${record.action === "Salida" ? "out" : ""}">${escapeHtml(record.action)}</span></td>
      <td>${location}</td>
    </tr>`;
  }).join("");
}

function downloadCsv() {
  if (currentProfile.role !== "admin") return;
  const filtered = latestFirst(filteredRecords());
  const header = ["Fecha y hora", "Usuario", "Asesor", "Sede", "Tipo", "Latitud", "Longitud", "Precisión GPS (m)", "Estado de ubicación"];
  const rows = filtered.map((record) => [
    displayDate(record.created_at),
    profileFromRecord(record)?.username || "",
    recordName(record),
    record.site,
    record.action,
    record.latitude ?? "",
    record.longitude ?? "",
    record.accuracy ?? "",
    record.location_status
  ]);
  const csv = [header, ...rows].map((row) =>
    row.map((field) => `"${String(field).replace(/"/g, '""')}"`).join(",")
  ).join("\r\n");
  const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `asistencia-${todayInBogota()}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

async function loadUsers() {
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("id,username,full_name,role,active,must_change_password")
      .order("full_name");
    if (error) throw error;
    users = data || [];
    renderUsers();
  } catch (error) {
    showToast(`No se pudieron cargar los usuarios: ${errorMessage(error)}`, "error");
  }
}

function renderUsers() {
  const others = users.filter((user) => user.id !== currentAuthUser.id);
  $("#users-empty").hidden = others.length !== 0;
  $("#user-rows").innerHTML = others.map((user) => `
    <tr>
      <td>${escapeHtml(user.full_name)}</td>
      <td>${escapeHtml(user.username)}</td>
      <td>${user.role === "admin" ? "Administrador" : "Asesor"}</td>
      <td><span class="pill ${user.active ? "" : "inactive"}">${user.active ? "Activo" : "Inactivo"}</span></td>
      <td><button class="button button-outline button-small" data-user-active="${escapeHtml(user.username)}" data-active="${!user.active}" type="button">${user.active ? "Desactivar" : "Activar"}</button></td>
    </tr>`).join("");
  const options = others.map((user) =>
    `<option value="${escapeHtml(user.username)}">${escapeHtml(user.full_name)} · ${escapeHtml(user.username)}</option>`
  ).join("");
  $("#reset-username").innerHTML = options || `<option value="">No hay otros usuarios</option>`;
}

async function createUser(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  const values = Object.fromEntries(new FormData(form));
  values.action = "create_user";
  values.username = String(values.username).trim().toLowerCase();
  setBusy(submit, true, "Creando…");
  try {
    await invokeManageUser(values);
    form.reset();
    showToast("Usuario creado. Comparte las credenciales de forma segura.");
    await loadUsers();
  } catch (error) {
    showToast(`No se pudo crear el usuario: ${errorMessage(error)}`, "error");
  } finally {
    setBusy(submit, false);
  }
}

async function setUserActive(button) {
  const active = button.dataset.active === "true";
  if (!active && !window.confirm(`¿Desactivar la cuenta ${button.dataset.userActive}?`)) return;
  button.disabled = true;
  try {
    await invokeManageUser({
      action: "set_active",
      username: button.dataset.userActive,
      active
    });
    showToast(active ? "Cuenta activada." : "Cuenta desactivada.");
    await loadUsers();
  } catch (error) {
    showToast(`No se pudo cambiar el estado: ${errorMessage(error)}`, "error");
    button.disabled = false;
  }
}

async function resetUserPassword(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  const submit = form.querySelector('button[type="submit"]');
  setBusy(submit, true, "Restableciendo…");
  try {
    await invokeManageUser({
      action: "reset_password",
      username: values.username,
      password: values.password
    });
    form.reset();
    showToast("Contraseña restablecida. El usuario deberá cambiarla al iniciar sesión.");
  } catch (error) {
    showToast(`No se pudo restablecer la contraseña: ${errorMessage(error)}`, "error");
  } finally {
    setBusy(submit, false);
  }
}

async function handleLogin(event) {
  event.preventDefault();
  if (!supabase) return;
  const form = event.currentTarget;
  const submit = $("#login-submit");
  const username = String(new FormData(form).get("username") || "").trim().toLowerCase();
  const password = String(new FormData(form).get("password") || "");
  setBusy(submit, true, "Ingresando…");
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: `${username}@logueo.invalid`,
      password
    });
    if (error || !data.user) throw new Error("Usuario o contraseña incorrectos.");
    await loadProfile(data.user);
    form.reset();
  } catch (error) {
    await supabase.auth.signOut();
    showToast(errorMessage(error), "error");
  } finally {
    setBusy(submit, false);
  }
}

async function handleBootstrap(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  const values = Object.fromEntries(new FormData(form));
  values.action = "bootstrap_admin";
  values.username = String(values.username).trim().toLowerCase();
  setBusy(submit, true, "Creando administrador…");
  try {
    await invokeManageUser(values);
    form.reset();
    $("#login-form").elements.username.value = values.username;
    showToast("Administrador creado. Ya puedes iniciar sesión.");
    setScreens("login");
    await checkBootstrapAvailability();
  } catch (error) {
    showToast(`No se pudo crear el administrador: ${errorMessage(error)}`, "error");
  } finally {
    setBusy(submit, false);
  }
}

async function handlePasswordChange(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  if (values.password !== values.confirmPassword) {
    showToast("Las contraseñas no coinciden.", "error");
    return;
  }
  if (values.password.length < 8) {
    showToast("La contraseña debe tener al menos 8 caracteres.", "error");
    return;
  }
  const submit = form.querySelector('button[type="submit"]');
  setBusy(submit, true, "Guardando…");
  try {
    const { error } = await supabase.auth.updateUser({ password: values.password });
    if (error) throw error;
    await invokeManageUser({ action: "complete_password_change" });
    currentProfile.must_change_password = false;
    form.reset();
    setCurrentIdentity();
    setScreens("app");
    await loadDashboard();
    await loadReports();
    showToast("Contraseña actualizada.");
  } catch (error) {
    showToast(`No se pudo actualizar la contraseña: ${errorMessage(error)}`, "error");
  } finally {
    setBusy(submit, false);
  }
}

async function signOut() {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) {
    showToast(`No se pudo cerrar la sesión: ${errorMessage(error)}`, "error");
    return;
  }
  resetToLogin();
}

function attachEvents() {
  $("#login-form").addEventListener("submit", handleLogin);
  $("#bootstrap-form").addEventListener("submit", handleBootstrap);
  $("#change-password-form").addEventListener("submit", handlePasswordChange);
  $("#create-user-form").addEventListener("submit", createUser);
  $("#reset-user-form").addEventListener("submit", resetUserPassword);
  $("#logout-button").addEventListener("click", signOut);
  $("#show-bootstrap").addEventListener("click", () => setScreens("bootstrap"));
  $("#back-to-login").addEventListener("click", () => setScreens("login"));
  $("#clock-in").addEventListener("click", (event) => registerAttendance("Entrada", event.currentTarget));
  $("#clock-out").addEventListener("click", (event) => registerAttendance("Salida", event.currentTarget));
  $("#apply-filters").addEventListener("click", renderReportRows);
  $("#export-csv").addEventListener("click", downloadCsv);
  $("#refresh-dashboard").addEventListener("click", loadDashboard);
  $("#refresh-users").addEventListener("click", loadUsers);
  $("#user-rows").addEventListener("click", (event) => {
    const button = event.target.closest("[data-user-active]");
    if (button) setUserActive(button);
  });
  $("#main-nav").addEventListener("click", (event) => {
    const button = event.target.closest("[data-view]");
    if (button) openView(button.dataset.view);
  });
  $$("[data-go]").forEach((button) => button.addEventListener("click", () => openView(button.dataset.go)));
  $("#mobile-menu").addEventListener("click", () => $(".sidebar").classList.toggle("open"));
  supabase?.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") resetToLogin();
  });
}

async function initialize() {
  attachEvents();
  populateSites();
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(CONFIG.url || "") &&
    typeof CONFIG.publishableKey === "string" &&
    CONFIG.publishableKey.length > 20;
  if (!configured) {
    showNotice("#connection-notice", "Falta conectar este sitio con Supabase. Sigue la guía de configuración del proyecto para habilitar el inicio de sesión.", "info");
    $("#login-submit").disabled = true;
    return;
  }

  try {
    const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
    supabase = createClient(CONFIG.url, CONFIG.publishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    await checkBootstrapAvailability();
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (data.session?.user) await loadProfile(data.session.user);
  } catch (error) {
    showNotice("#connection-notice", `No se pudo conectar con Supabase: ${errorMessage(error)}`, "error");
    $("#login-submit").disabled = true;
  }
}

initialize();
