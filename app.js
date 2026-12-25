const profileSelect = document.querySelector('#profile-select');
const scheduleContent = document.querySelector('#schedule-content');
const weekLabel = document.querySelector('#week-label');
const headingPeriod = document.querySelector('#heading-period');
const statusWrap = document.querySelector('.status-wrap');
const statusText = document.querySelector('#schedule-status');
const statusNote = document.querySelector('#status-note');
const publishButton = document.querySelector('#publish-button');
const summaryStrip = document.querySelector('#summary-strip');
const dialog = document.querySelector('#assignment-dialog');
const assignmentForm = document.querySelector('#assignment-form');
const employeeSelect = document.querySelector('#employee-select');
const formError = document.querySelector('#form-error');
const toast = document.querySelector('#toast');
const shiftNames = { manana: 'Mañana', tarde: 'Tarde', refuerzo: 'Refuerzo' };
const monthNames = new Intl.DateTimeFormat('es-CO', { month: 'long', timeZone: 'America/Bogota' });
const longDate = new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Bogota' });
const shortDate = new Intl.DateTimeFormat('es-CO', { weekday: 'short', day: 'numeric', timeZone: 'America/Bogota' });
const dateOnly = (date) => date.toISOString().slice(0, 10);
const fromDate = (value) => new Date(`${value}T12:00:00-05:00`);
let user = null;
let schedule = null;
const bogotaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
let currentWeek = monday(bogotaToday);
let toastTimer;

function monday(value) {
  const date = fromDate(value);
  const weekday = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() - ((weekday + 6) % 7));
  return dateOnly(date);
}
function addDays(value, count) {
  const date = fromDate(value);
  date.setUTCDate(date.getUTCDate() + count);
  return dateOnly(date);
}
function dateText(value, options = { weekday: 'long', day: 'numeric', month: 'long' }) {
  return new Intl.DateTimeFormat('es-CO', { ...options, timeZone: 'America/Bogota' }).format(fromDate(value));
}
function cap(value) { return value.charAt(0).toLocaleUpperCase('es-CO') + value.slice(1); }
function hoursBetween(start, end) {
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  return (eh * 60 + em - sh * 60 - sm) / 60;
}
async function request(path, options = {}) {
  const response = await fetch(path, { credentials: 'same-origin', ...options, headers: { 'content-type': 'application/json', ...(options.headers || {}) } });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'No se pudo completar la operación.');
  return payload;
}
function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}
function labelWeek() {
  const end = addDays(currentWeek, 6);
  weekLabel.textContent = `${cap(dateText(currentWeek, { day: 'numeric', month: 'short' }))} – ${cap(dateText(end, { day: 'numeric', month: 'short', year: 'numeric' }))}`;
  headingPeriod.textContent = `${cap(monthNames.format(fromDate(currentWeek)))} ${fromDate(currentWeek).getUTCFullYear()}`;
}
function renderStatus() {
  const isAdmin = user.role === 'owner';
  const published = schedule.status === 'published';
  statusWrap.classList.toggle('is-published', published);
  statusText.textContent = published ? 'Publicado' : (isAdmin ? 'Borrador' : 'Sin publicar');
  statusNote.textContent = isAdmin
    ? (published ? 'Visible para el equipo' : 'Solo visible para administración')
    : (published ? 'Este es tu horario confirmado' : 'Administración aún no publica esta semana');
  publishButton.hidden = !isAdmin;
  publishButton.disabled = published;
  publishButton.innerHTML = published ? 'Semana publicada <span aria-hidden="true">✓</span>' : 'Publicar semana <span aria-hidden="true">↗</span>';
}
function renderSummary() {
  const shiftsByEmployee = new Map();
  let totalHours = 0;
  for (const assignment of schedule.assignments) {
    const duration = hoursBetween(assignment.start, assignment.end);
    totalHours += duration;
    shiftsByEmployee.set(assignment.employeeId, (shiftsByEmployee.get(assignment.employeeId) || 0) + duration);
  }
  const peopleCount = shiftsByEmployee.size;
  summaryStrip.innerHTML = `
    <div class="summary-item"><span class="summary-icon" aria-hidden="true">◷</span><span><b>${totalHours} h</b><small>Horas asignadas</small></span></div>
    <div class="summary-item"><span class="summary-icon" aria-hidden="true">▦</span><span><b>${schedule.assignments.length}</b><small>Turnos esta semana</small></span></div>
    <div class="summary-item"><span class="summary-icon" aria-hidden="true">♙</span><span><b>${peopleCount}</b><small>Personas con turno</small></span></div>`;
}
function renderOwner() {
  document.querySelector('#page-title').firstChild.textContent = 'Semana a la vista';
  document.querySelector('#greeting').textContent = 'HORARIO DEL EQUIPO';
  document.querySelector('.section-heading h2').textContent = 'Turnos por persona';
  const days = Array.from({ length: 7 }, (_, index) => addDays(currentWeek, index));
  const header = `<div class="schedule-head"><span>PERSONA</span>${days.map((day) => `<span>${cap(shortDate.format(fromDate(day)))}</span>`).join('')}</div>`;
  const rows = schedule.employees.map((employee) => {
    const slots = days.map((day) => {
      const assignments = schedule.assignments.filter((item) => item.employeeId === employee.id && item.date === day).sort((a, b) => a.start.localeCompare(b.start));
      const humanDate = cap(dateText(day));
      const assignmentItems = assignments.map((assignment) => `<div class="shift-pill ${assignment.shiftType}" aria-label="${shiftNames[assignment.shiftType]}, ${assignment.start} a ${assignment.end}"><strong>${shiftNames[assignment.shiftType]}</strong><small>${assignment.start}–${assignment.end}</small></div>`).join('');
      return `<div class="day-slot"><span class="employee-mobile-date"><span>${cap(shortDate.format(fromDate(day)))}</span><span>${day.slice(8)}</span></span><div class="shift-stack">${assignmentItems}<button class="empty-slot ${assignments.length ? 'add-another' : ''}" type="button" data-employee="${employee.id}" data-date="${day}" aria-label="Asignar turno a ${employee.name} el ${humanDate}">+</button></div></div>`;
    }).join('');
    return `<div class="employee-row"><div class="employee-name"><span class="avatar ${employee.color}">${employee.initials}</span><span>${employee.name}<small class="employee-role">${employee.role}</small></span></div>${slots}</div>`;
  }).join('');
  scheduleContent.innerHTML = rows
    ? `<div class="schedule-grid">${header}${rows}</div>`
    : '<div class="empty-state"><b>No hay personas activas</b>Agrega integrantes para empezar a organizar los turnos.</div>';
  scheduleContent.querySelectorAll('.empty-slot').forEach((button) => button.addEventListener('click', () => openAssignment(button.dataset.employee, button.dataset.date)));
  document.querySelector('.section-heading p').textContent = schedule.status === 'published'
    ? 'La semana está publicada. Una nueva asignación la devolverá a borrador.'
    : 'Toca un espacio libre para asignar un turno.';
}
function renderEmployee() {
  document.querySelector('#page-title').firstChild.textContent = 'Tu semana';
  document.querySelector('#greeting').textContent = `HOLA, ${user.name.split(' ')[0].toLocaleUpperCase('es-CO')}`;
  const sorted = [...schedule.assignments].sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  const next = sorted.find((item) => item.date >= today);
  const nextCard = next
    ? `<article class="next-card"><div><p class="eyebrow">TU PRÓXIMO TURNO</p><h3>${cap(dateText(next.date))}</h3><p class="next-date">${shiftNames[next.shiftType]}</p></div><div><div class="next-time"><strong>${next.start}</strong><span>—</span><strong>${next.end}</strong></div><p class="next-duration">${hoursBetween(next.start, next.end)} horas de turno</p></div></article>`
    : `<article class="next-card"><div><p class="eyebrow">TU PRÓXIMO TURNO</p><h3>${schedule.status === 'published' ? 'Día libre por ahora' : 'Horario por confirmar'}</h3><p class="next-date">${schedule.status === 'published' ? 'No tienes turnos próximos esta semana.' : 'Todavía no se ha publicado esta semana.'}</p></div><div class="next-time"><span>Revisa de nuevo más tarde</span></div></article>`;
  const list = sorted.length
    ? sorted.map((item) => `<div class="personal-item"><span><b>${cap(dateText(item.date, { weekday: 'long', day: 'numeric', month: 'long' }))}</b><small>${shiftNames[item.shiftType]} · ${hoursBetween(item.start, item.end)} horas</small></span><time>${item.start}–${item.end}</time></div>`).join('')
    : '<div class="empty-state"><b>Sin turnos publicados</b>Cuando administración publique la semana, aparecerá aquí.</div>';
  scheduleContent.innerHTML = `<div class="employee-view">${nextCard}<section class="personal-list"><h3>Tu horario publicado</h3>${list}</section></div>`;
  document.querySelector('.section-heading h2').textContent = 'Tu horario';
  document.querySelector('.section-heading p').textContent = schedule.status === 'published' ? 'Tus turnos confirmados para esta semana.' : 'Este horario se actualiza cuando administración lo publique.';
}
function render() {
  if (!schedule || !user) return;
  labelWeek();
  renderStatus();
  if (user.role === 'owner') {
    renderSummary();
    renderOwner();
  } else {
    summaryStrip.hidden = true;
    renderEmployee();
  }
  if (user.role === 'owner') summaryStrip.hidden = false;
}
async function load() {
  const data = await request(`/api/schedule?weekStart=${currentWeek}`);
  schedule = data;
  render();
}
async function selectProfile() {
  const result = await request('/api/session', { method: 'POST', body: JSON.stringify({ userId: profileSelect.value }) });
  user = result.user;
  await load();
}
function openAssignment(employeeId, date) {
  employeeSelect.innerHTML = schedule.employees.map((employee) => `<option value="${employee.id}" ${employee.id === employeeId ? 'selected' : ''}>${employee.name} · ${employee.role}</option>`).join('');
  document.querySelector('#assignment-date').value = date;
  document.querySelector('#dialog-date').textContent = cap(dateText(date));
  document.querySelector('#dialog-title').textContent = 'Añadir un turno';
  formError.textContent = '';
  assignmentForm.reset();
  employeeSelect.value = employeeId;
  dialog.showModal();
}
async function publish() {
  publishButton.disabled = true;
  try {
    await request('/api/schedules/publish', { method: 'POST', body: JSON.stringify({ weekStart: currentWeek }) });
    await load();
    showToast('Semana publicada. El equipo ya puede consultarla.');
  } catch (error) {
    showToast(error.message);
  } finally { publishButton.disabled = schedule?.status === 'published'; }
}

profileSelect.addEventListener('change', () => selectProfile().catch((error) => showToast(error.message)));
document.querySelector('#previous-week').addEventListener('click', () => { currentWeek = addDays(currentWeek, -7); load().catch((error) => showToast(error.message)); });
document.querySelector('#next-week').addEventListener('click', () => { currentWeek = addDays(currentWeek, 7); load().catch((error) => showToast(error.message)); });
publishButton.addEventListener('click', publish);
assignmentForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  formError.textContent = '';
  const data = new FormData(assignmentForm);
  try {
    await request('/api/assignments', { method: 'POST', body: JSON.stringify({ employeeId: employeeSelect.value, date: document.querySelector('#assignment-date').value, shiftType: data.get('shiftType') }) });
    dialog.close();
    await load();
    showToast('Turno guardado en el borrador.');
  } catch (error) { formError.textContent = error.message; }
});

try {
  await selectProfile();
} catch (error) {
  showToast(error.message);
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/service-worker.js').catch(() => {});
