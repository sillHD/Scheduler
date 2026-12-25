const $ = (selector) => document.querySelector(selector);
const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' });
const localDate = (date, options) => new Intl.DateTimeFormat('es-CO', { ...options, timeZone: 'America/Bogota' })
  .format(new Date(date + 'T12:00:00Z'));
const shortDay = (date) => localDate(date, { weekday: 'short', day: 'numeric' });
const fullDay = (date) => localDate(date, { dateStyle: 'full' });
const month = (date) => localDate(date, { month: 'long', year: 'numeric' });
const dateOnly = (date) => date.toISOString().slice(0, 10);
const text = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]
));
const minuteOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const duration = (minutes) => Math.floor(minutes / 60) + ' h' + (minutes % 60 ? ' ' + minutes % 60 + ' min' : '');
const elapsed = (shift) => duration(minuteOf(shift.end) - minuteOf(shift.start));
const formValues = (form) => Object.fromEntries(new FormData(form));

let currentWeek = addDays(dateFormat.format(new Date()), -((new Date(dateFormat.format(new Date()) + 'T12:00:00Z').getUTCDay() + 6) % 7));
let user;
let settings;
let schedule;
let loadVersion = 0;
let activeAssignment;
let activeEmployee;
let toastTimer;

function addDays(value, count) {
  const date = new Date(value + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + count);
  return dateOnly(date);
}

async function request(path, method = 'GET', data) {
  try {
    const response = await fetch(path, {
      method, cache: 'no-store',
      ...(data ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) } : {})
    });
    const payload = await response.json();
    if (!response.ok) throw Object.assign(new Error(payload.error), { status: response.status });
    return payload;
  } catch (error) {
    if (!error.status) throw new Error('No hay conexión con Miga Turnos. Inténtalo de nuevo.');
    throw error;
  }
}

function toast(message) {
  const target = $('#toast');
  target.textContent = message;
  target.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => target.classList.remove('show'), 4000);
}

function render() {
  const owner = user.role === 'owner';
  const published = schedule.status === 'published';
  $('#week-label').textContent = shortDay(currentWeek) + ' – ' + shortDay(addDays(currentWeek, 6));
  $('#heading-period').textContent = month(currentWeek);
  $('#page-title').firstChild.textContent = owner ? 'Horario semanal' : 'Tu horario';
  $('#greeting').textContent = owner ? 'HORARIO DEL EQUIPO' : user.name;
  $('#schedule-status').textContent = published ? 'Publicado' : (owner ? 'Borrador' : 'Sin publicar');
  $('.status-wrap').classList.toggle('is-published', published);
  $('#status-note').textContent = owner
    ? (published ? 'Visible para el equipo' : (schedule.publishedAt ? 'El equipo ve la última versión publicada' : 'Pendiente de publicación'))
    : (published ? 'Última versión publicada' : 'Pendiente de publicación');
  $('#publish-button').hidden = !owner || published;
  $('#publish-button').disabled = false;
  $('#summary-strip').hidden = !owner;
  $('#schedule-title').textContent = owner ? 'Turnos por persona' : 'Tus turnos';
  $('.section-heading p').textContent = owner ? 'Selecciona un turno para editarlo o usa + para añadir uno.' : '';
  if (owner) renderOwner();
  else renderEmployee();
}

function renderOwner() {
  const days = Array.from({ length: 7 }, (_, index) => addDays(currentWeek, index));
  const weekHeaders = days.map((day) => '<span>' + shortDay(day) + '</span>').join('');
  const total = Object.values(schedule.totals).reduce((sum, value) => sum + value, 0);
  $('#summary-strip').innerHTML = '<div><b>' + duration(total) + '</b><small>Total de horas</small></div>' +
    '<div><b>' + schedule.assignments.length + '</b><small>Turnos</small></div>' +
    '<div><b>' + Object.keys(schedule.totals).length + '</b><small>Personas con turno</small></div>';
  const rows = schedule.employees.map((employee) => {
    const slots = days.map((day) => {
      const shifts = schedule.assignments.filter((item) => item.employeeId === employee.id && item.date === day);
      const cards = shifts.map((shift) =>
        '<button type="button" class="shift-pill ' + text(shift.shiftType) + '" data-edit="' + text(shift.id) +
        '" aria-label="' + text('Editar turno de ' + employee.name + ', ' + fullDay(day) + ', ' + shift.start + ' a ' + shift.end) +
        '"><strong>' + text(schedule.shifts[shift.shiftType]?.label ?? 'Personalizado') +
        '</strong><small>' + shift.start + '–' + shift.end + '</small></button>').join('');
      const add = employee.active ? '<button type="button" class="empty-slot" data-employee="' + text(employee.id) +
        '" data-date="' + day + '" aria-label="' + text('Asignar turno a ' + employee.name + ' el ' + fullDay(day)) + '">+</button>' : '';
      return '<div class="day-slot"><span class="employee-mobile-date">' + shortDay(day) +
        '</span><div class="shift-stack">' + cards + add + '</div></div>';
    }).join('');
    return '<div class="employee-row"><div class="employee-name"><span class="avatar ' + text(employee.color) +
      '">' + text(employee.initials) + '</span><span>' + text(employee.name) + '<small>' +
      text(employee.role) + ' · ' + duration(schedule.totals[employee.id] || 0) +
      (employee.active ? '' : ' · Inactivo') + '</small></span></div>' + slots + '</div>';
  }).join('');
  $('#schedule-content').innerHTML = rows
    ? '<div class="schedule-grid"><div class="schedule-head"><span>Persona</span>' + weekHeaders + '</div>' + rows + '</div>'
    : '<div class="empty-state">Agrega personas desde Equipo para empezar.</div>';
}

function renderEmployee() {
  const next = schedule.nextShift;
  const nextCard = next
    ? '<p class="eyebrow">PRÓXIMO TURNO</p><h3>' + fullDay(next.date) +
      '</h3><p class="next-time">' + next.start + '–' + next.end + '</p><p>' + elapsed(next) + '</p>'
    : '<p class="eyebrow">PRÓXIMO TURNO</p><h3>Sin turnos próximos publicados</h3>';
  const list = schedule.assignments.map((shift) =>
    '<li class="personal-item"><span><strong>' + fullDay(shift.date) + '</strong><small>' +
    text(schedule.shifts[shift.shiftType]?.label ?? 'Personalizado') + ' · ' + elapsed(shift) +
    '</small></span><span>' + shift.start + '–' + shift.end + '</span></li>').join('');
  $('#schedule-content').innerHTML = '<div class="employee-view"><article class="next-card">' + nextCard +
    '</article><section class="personal-list"><h3>Semana seleccionada</h3>' +
    (list ? '<ul>' + list + '</ul>' : '<p>Sin turnos publicados para esta semana.</p>') + '</section></div>';
}

async function load() {
  const version = ++loadVersion;
  const data = await request('/api/schedule?weekStart=' + currentWeek);
  if (version !== loadVersion) return;
  schedule = data;
  render();
}

async function showSession(sessionUser) {
  user = sessionUser;
  ++loadVersion;
  schedule = null;
  $('#chat-log').replaceChildren();
  $('#whatsapp-link').hidden = true;
  $('#whatsapp-code').textContent = '';
  $('#access-panel').hidden = Boolean(user) || settings.demo;
  $('#main').hidden = !user;
  $('#logout').hidden = settings.demo || !user;
  $('#open-team').hidden = user?.role !== 'owner';
  $('#open-audit').hidden = user?.role !== 'owner';
  $('#open-assistant').hidden = !user || !settings.assistantEnabled;
  $('#link-whatsapp').hidden = !user || settings.provider !== 'whatsapp';
  $('#mock-caption').hidden = !settings.assistantMock;
  $('#schedule-content').replaceChildren();
  if (user) await load();
}

function onSubmit(selector, action) {
  const form = $(selector);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button:not([type="button"])');
    if (button.disabled) return;
    button.disabled = true;
    try { await action(form); }
    catch (error) {
      const status = form.querySelector('[role="alert"],[role="status"]');
      if (status) status.textContent = error.message;
      else toast(error.message);
    } finally { button.disabled = false; }
  });
}

onSubmit('#login-form', async (form) => {
  const result = await request('/api/session', 'POST', formValues(form));
  form.reset();
  form.querySelector('p').textContent = '';
  await showSession(result.user);
});
onSubmit('#activate-form', async (form) => {
  await request('/api/activate', 'POST', formValues(form));
  form.reset();
  form.querySelector('p').textContent = 'Cuenta activada. Ya puedes iniciar sesión.';
});

$('#logout').addEventListener('click', async () => {
  try { await request('/api/session', 'DELETE'); await showSession(null); }
  catch (error) { toast(error.message); }
});
$('#profile-select').addEventListener('change', async (event) => {
  event.target.disabled = true;
  try {
    const result = await request('/api/session', 'POST', { userId: event.target.value });
    await showSession(result.user);
  } catch (error) { toast(error.message); }
  finally { event.target.disabled = false; }
});
for (const [selector, offset] of [['#previous-week', -7], ['#next-week', 7]]) {
  $(selector).addEventListener('click', async () => {
    currentWeek = addDays(currentWeek, offset);
    try { await load(); } catch (error) {
      if (schedule) currentWeek = schedule.weekStart;
      toast(error.message);
    }
  });
}

$('#publish-button').addEventListener('click', async () => {
  const button = $('#publish-button');
  button.disabled = true;
  try {
    await request('/api/schedules/publish', 'POST', { weekStart: schedule.weekStart, revision: schedule.revision });
    await load();
    toast('Semana publicada.');
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
});

function setTemplateTimes() {
  const template = schedule.shifts[$('#shift-type').value];
  $('#shift-start').value = template?.start ?? '';
  $('#shift-end').value = template?.end ?? '';
}
$('#shift-type').addEventListener('change', setTemplateTimes);
$('#schedule-content').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-edit],button[data-employee]');
  if (!button) return;
  activeAssignment = schedule.assignments.find((shift) => shift.id === button.dataset.edit) ?? null;
  const employeeId = activeAssignment?.employeeId ?? button.dataset.employee;
  $('#employee-select').innerHTML = schedule.employees.filter((member) => member.active || member.id === employeeId)
    .map((member) => '<option value="' + text(member.id) + '">' + text(member.name) + '</option>').join('');
  $('#shift-type').innerHTML = Object.entries(schedule.shifts)
    .map(([key, template]) => '<option value="' + key + '">' + text(template.label) + '</option>').join('');
  $('#employee-select').value = employeeId;
  $('#assignment-date').value = activeAssignment?.date ?? button.dataset.date;
  $('#shift-type').value = activeAssignment?.shiftType ?? 'manana';
  $('#dialog-title').textContent = activeAssignment ? 'Editar turno' : 'Añadir turno';
  $('#dialog-date').textContent = '';
  $('#remove-assignment').hidden = !activeAssignment;
  $('#form-error').textContent = '';
  setTemplateTimes();
  if (activeAssignment) {
    $('#shift-start').value = activeAssignment.start;
    $('#shift-end').value = activeAssignment.end;
  }
  $('#assignment-dialog').showModal();
});

onSubmit('#assignment-form', async () => {
  const id = activeAssignment?.id;
  await request('/api/assignments' + (id ? '/' + id : ''), id ? 'PATCH' : 'POST', {
    employeeId: $('#employee-select').value, date: $('#assignment-date').value, shiftType: $('#shift-type').value,
    start: $('#shift-start').value, end: $('#shift-end').value, version: activeAssignment?.version
  });
  $('#assignment-dialog').close();
  await load();
  toast('Turno guardado en el borrador.');
});

$('#remove-assignment').addEventListener('click', async (event) => {
  if (!activeAssignment || !window.confirm('¿Quitar este turno del borrador?')) return;
  event.target.disabled = true;
  try {
    await request('/api/assignments/' + activeAssignment.id, 'DELETE', { version: activeAssignment.version });
    $('#assignment-dialog').close();
    await load();
    toast('Turno eliminado del borrador.');
  } catch (error) { $('#form-error').textContent = error.message; }
  finally { event.target.disabled = false; }
});

function editEmployee(employee) {
  activeEmployee = employee ?? null;
  const form = $('#employee-form');
  form.elements.name.value = employee?.name ?? '';
  form.elements.role.value = employee?.role ?? '';
  form.elements.active.checked = employee ? Boolean(employee.active) : true;
  form.querySelector('p').textContent = '';
  $('#invite-form').hidden = settings.demo || !employee?.active;
  $('#invite-form').reset();
  $('#invite-form p').textContent = '';
}

async function loadTeam() {
  const { employees } = await request('/api/employees');
  $('#employee-list').replaceChildren(...employees.map((employee) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = employee.name + ' · ' + employee.role + (employee.active ? '' : ' · Inactivo');
    button.addEventListener('click', () => editEmployee(employee));
    item.append(button);
    return item;
  }));
}

$('#open-team').addEventListener('click', async () => {
  try { await loadTeam(); editEmployee(); $('#team-dialog').showModal(); }
  catch (error) { toast(error.message); }
});
$('#new-employee').addEventListener('click', () => editEmployee());
onSubmit('#employee-form', async (form) => {
  const id = activeEmployee?.id;
  const data = { name: form.elements.name.value, role: form.elements.role.value, active: form.elements.active.checked };
  const result = await request('/api/employees' + (id ? '/' + id : ''), id ? 'PATCH' : 'POST', data);
  editEmployee(result.employee);
  await loadTeam();
  await load();
});
onSubmit('#invite-form', async (form) => {
  const { code, login } = await request('/api/employees/' + activeEmployee.id + '/invite', 'POST', formValues(form));
  form.querySelector('p').textContent = 'Comparte en privado con ' + activeEmployee.name + ': usuario ' + login + ' · código ' + code + ' · vence en 24 horas.';
});
$('#team-dialog').addEventListener('close', () => { $('#invite-form p').textContent = ''; });

const auditLabels = {
  'assignment.created': 'Turno asignado', 'assignment.updated': 'Turno editado', 'assignment.removed': 'Turno quitado',
  'schedule.published': 'Semana publicada', 'employee.created': 'Persona agregada',
  'employee.updated': 'Ficha actualizada', 'employee.invited': 'Invitación generada', 'account.bot_linked': 'WhatsApp vinculado'
};
$('#open-audit').addEventListener('click', async () => {
  try {
    const { entries } = await request('/api/audit');
    $('#audit-list').replaceChildren(...entries.map((entry) => {
      const item = document.createElement('li');
      const when = new Intl.DateTimeFormat('es-CO', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Bogota' })
        .format(new Date(entry.createdAt));
      const details = [entry.payload.before, entry.payload.after].filter(Boolean)
        .map((row) => row.date ? row.date + ' ' + row.start + '–' + row.end : row.name)
        .filter(Boolean).join(' → ');
      item.textContent = when + ' · ' + (auditLabels[entry.action] ?? entry.action) +
        (entry.payload.source === 'whatsapp' ? ' · WhatsApp' : '') + (details ? ' · ' + details : '');
      return item;
    }));
    $('#audit-dialog').showModal();
  } catch (error) { toast(error.message); }
});

function appendChat(label, content) {
  const item = document.createElement('p');
  const title = document.createElement('strong');
  title.textContent = label;
  item.append(title, document.createTextNode(content));
  $('#chat-log').append(item);
  $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
}
$('#open-assistant').addEventListener('click', () => $('#assistant-dialog').showModal());
onSubmit('#chat-form', async (form) => {
  const input = form.elements.text.value.trim();
  if (!input) return;
  appendChat('Tú', input);
  form.reset();
  try {
    const reply = await request('/api/assistant', 'POST', { text: input });
    appendChat('Asistente', reply.text);
    if (/^confirmar /i.test(input)) await load();
  } catch (error) { appendChat('Asistente', error.message); }
});
$('#link-whatsapp').addEventListener('click', async () => {
  try {
    const { code } = await request('/api/messaging/link', 'POST');
    $('#whatsapp-code').textContent = 'VINCULAR ' + code;
    $('#whatsapp-link').hidden = false;
  } catch (error) { toast(error.message); }
});
$('#hide-whatsapp').addEventListener('click', () => {
  $('#whatsapp-link').hidden = true;
  $('#whatsapp-code').textContent = '';
});

try {
  settings = await request('/api/session');
  let initial = settings.user;
  if (settings.demo) {
    $('#demo-control').hidden = false;
    $('#profile-select').replaceChildren(...settings.profiles.map((profile) => new Option(profile.name, profile.id)));
    $('#profile-select').value = initial?.id ?? 'user-owner';
    if (!initial) initial = (await request('/api/session', 'POST', { userId: 'user-owner' })).user;
  }
  await showSession(initial);
} catch (error) {
  $('#startup-error').textContent = error.message;
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/service-worker.js').catch(() => {});
