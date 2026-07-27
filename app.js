(function () {
  var storageKey = 'cuanta-data-v1';
  var sessionKey = 'cuanta-session-v1';
  var themeKey = 'cuanta-theme-v1';
  var app = document.getElementById('app');
  var modalRoot = document.getElementById('modal-root');
  var lastFocusedElement = null;
  var remote = window.CuantaRemote || null;
  var remoteMode = false;
  var authUser = null;
  var authScreen = 'login';
  var authNotice = new URLSearchParams(window.location.search).get('signed_out') === '1'
    ? 'Sesión cerrada correctamente. Elige la cuenta con la que quieres entrar.'
    : '';
  var finance = window.CuantaFinance;
  var analysisChart = null;
  var analysisCompositionChart = null;

  function activeStorageKey() {
    return remoteMode && authUser ? storageKey + '-' + authUser.id : storageKey;
  }

  function money(value) {
    return '$ ' + Number(value || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeImageUrl(value) {
    var url = String(value || '');
    return /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(url) ? url : '';
  }

  function addMonthsClamped(date, months, preferredDay) {
    var result = new Date(date);
    var day = preferredDay || result.getDate();
    result.setDate(1);
    result.setMonth(result.getMonth() + months);
    var lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
    result.setDate(Math.min(day, lastDay));
    return result;
  }

  function seed() {
    return {
      user: { name: 'Eliezer Prieto' },
      selectedEnvironment: '',
      selectedPerson: '',
      selectedAccount: '',
      environments: [],
      people: [],
      accounts: [],
      transactions: [],
      scheduledTransactions: [],
      budgets: [],
      savedViews: [],
      notifications: { enabled: false, dueSchedules: true, budgetAlerts: true, lastShown: {} },
      analysis: { metric: 'expense', group: 'category', period: 'current-month', interval: 'auto', scope: 'environment', environmentId: '', personId: '', accountId: '', category: 'all', kind: 'all', compare: true, chart: 'line', compositionChart: 'doughnut', selectedGroup: '', heatmapFrom: '', heatmapTo: '' },
      demoDataRemoved: true
    };
  }

  function load() {
    try { return JSON.parse(localStorage.getItem(storageKey)) || seed(); } catch (error) { return seed(); }
  }
  function normalizeState(value) {
    var normalized = Object.assign(seed(), value && typeof value === 'object' ? value : {});
    normalized.user = normalized.user && typeof normalized.user === 'object' ? normalized.user : { name: '' };
    normalized.environments = Array.isArray(normalized.environments) ? normalized.environments : [];
    normalized.people = Array.isArray(normalized.people) ? normalized.people : [];
    normalized.accounts = Array.isArray(normalized.accounts) ? normalized.accounts : [];
    normalized.transactions = Array.isArray(normalized.transactions) ? normalized.transactions : [];
    normalized.scheduledTransactions = Array.isArray(normalized.scheduledTransactions) ? normalized.scheduledTransactions : [];
    normalized.budgets = Array.isArray(normalized.budgets) ? normalized.budgets : [];
    normalized.savedViews = Array.isArray(normalized.savedViews) ? normalized.savedViews : [];
    normalized.notifications = Object.assign(seed().notifications, normalized.notifications && typeof normalized.notifications === 'object' ? normalized.notifications : {});
    normalized.notifications.lastShown = normalized.notifications.lastShown && typeof normalized.notifications.lastShown === 'object' ? normalized.notifications.lastShown : {};
    normalized.analysis = Object.assign(seed().analysis, normalized.analysis && typeof normalized.analysis === 'object' ? normalized.analysis : {});
    if (['expense', 'income', 'net', 'balance', 'transfers'].indexOf(normalized.analysis.metric) === -1) { normalized.analysis.metric = 'expense'; }
    if (['line', 'bar', 'area'].indexOf(normalized.analysis.chart) === -1) { normalized.analysis.chart = 'line'; }
    return normalized;
  }
  var state = normalizeState(load());
  var serverStatus = 'connecting';
  var serverSaveTimer = null;
  function removeOldDemoData() {
    if (state.demoDataRemoved) { return; }
    var oldEnvironments = { casa: true, negocio: true };
    state.environments = state.environments.filter(function (item) { return !oldEnvironments[item.id]; });
    state.people = state.people.filter(function (item) { return !oldEnvironments[item.environmentId]; });
    state.accounts = state.accounts.filter(function (item) { return !oldEnvironments[item.environmentId]; });
    state.transactions = state.transactions.filter(function (item) { return state.accounts.some(function (account) { return account.id === item.accountId; }); });
    state.selectedEnvironment = state.environments.length ? state.environments[0].id : '';
    state.selectedPerson = state.people.length ? state.people[0].id : '';
    state.selectedAccount = state.accounts.length ? state.accounts[0].id : '';
    state.demoDataRemoved = true;
    localStorage.setItem(activeStorageKey(), JSON.stringify(state));
  }
  removeOldDemoData();
  var view = remote ? 'login' : (localStorage.getItem(sessionKey) ? 'environments' : 'login');

  function serverStatusText() {
    if (serverStatus === 'connected') { return remoteMode ? 'Supabase conectado' : 'SQLite conectado'; }
    if (serverStatus === 'saving') { return 'Guardando'; }
    if (serverStatus === 'error') { return remoteMode ? 'Error de Supabase' : 'Error del servidor'; }
    if (serverStatus === 'local') { return 'Modo local'; }
    return 'Conectando';
  }
  function updateServerStatus(status) {
    serverStatus = status;
    var badge = document.getElementById('server-status');
    if (badge) {
      badge.className = 'server-status ' + status;
      badge.textContent = serverStatusText();
    }
  }
  async function persistServerState() {
    updateServerStatus('saving');
    if (remoteMode) {
      if (!authUser) { throw new Error('Debes iniciar sesión.'); }
      await remote.saveState(state);
      updateServerStatus('connected');
      return;
    }
    var response = await fetch('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: state })
    });
    if (!response.ok) {
      var problem = await response.json().catch(function () { return {}; });
      throw new Error(problem.error || 'No se pudo guardar en SQLite.');
    }
    updateServerStatus('connected');
  }
  function queueServerSave() {
    if (serverStatus === 'local' || serverStatus === 'connecting' || (remoteMode && !authUser)) { return; }
    window.clearTimeout(serverSaveTimer);
    updateServerStatus('saving');
    serverSaveTimer = window.setTimeout(function () {
      persistServerState().catch(function (error) {
        console.error(error);
        updateServerStatus('error');
      });
    }, 350);
  }
  async function connectServer() {
    if (remote) {
      remoteMode = true;
      try {
        var session = await remote.getSession();
        authUser = session ? session.user : null;
        if (!authUser) {
          updateServerStatus('connected');
          view = 'login';
          render();
          return;
        }
        await loadRemoteState();
      } catch (error) {
        console.error(error);
        updateServerStatus('error');
        if (authUser) {
          try {
            state = normalizeState(JSON.parse(localStorage.getItem(activeStorageKey())) || seed());
          } catch (cacheError) {
            state = normalizeState(seed());
          }
          state.user.name = remoteUserName(authUser);
          localStorage.setItem(activeStorageKey(), JSON.stringify(state));
          localStorage.setItem(sessionKey, 'true');
          view = 'environments';
        } else {
          view = 'login';
        }
        render();
      }
      return;
    }
    try {
      var response = await fetch('/api/state', { cache: 'no-store' });
      if (!response.ok) { throw new Error('Servidor no disponible.'); }
      var payload = await response.json();
      if (payload.state) {
        state = normalizeState(payload.state);
        removeOldDemoData();
        localStorage.setItem(activeStorageKey(), JSON.stringify(state));
      }
      updateServerStatus('connected');
      render();
      if (!payload.state) { await persistServerState(); }
      else { queueServerSave(); }
    } catch (error) {
      updateServerStatus('local');
      render();
    }
  }
  function remoteUserName(user) {
    var metadata = user && user.user_metadata ? user.user_metadata : {};
    return metadata.full_name || metadata.name || String(user && user.email || '').split('@')[0] || 'Usuario';
  }
  async function loadRemoteState() {
    updateServerStatus('connecting');
    var remoteState = await remote.loadState();
    state = normalizeState(remoteState || seed());
    state.user.name = remoteUserName(authUser);
    localStorage.setItem(activeStorageKey(), JSON.stringify(state));
    localStorage.setItem(sessionKey, 'true');
    view = 'environments';
    updateServerStatus('connected');
    render();
    if (!remoteState) { await persistServerState(); }
  }
  async function signInRemote(email, password) {
    updateServerStatus('connecting');
    var session = await remote.signIn(email, password);
    authUser = session ? session.user : null;
    if (!authUser) { throw new Error('No se pudo iniciar sesión.'); }
    await loadRemoteState();
  }
  async function signUpRemote(email, password, name) {
    var result = await remote.signUp(email, password, name || email.split('@')[0]);
    if (result.session) {
      authUser = result.session.user;
      await loadRemoteState();
      return;
    }
    authScreen = 'login';
    authNotice = 'Cuenta creada. Revisa tu correo y confirma el acceso antes de iniciar sesión.';
    renderLogin();
  }
  async function signOutRemote() {
    window.clearTimeout(serverSaveTimer);
    if (remoteMode && authUser && serverStatus === 'saving') { await persistServerState(); }
    var cachedUserState = activeStorageKey();
    if (remoteMode) { await remote.signOut(); }
    localStorage.removeItem(cachedUserState);
    authUser = null;
    state = normalizeState(seed());
    localStorage.removeItem(sessionKey);
    view = 'login';
    updateServerStatus(remoteMode ? 'connected' : 'local');
    if (remoteMode) {
      window.location.replace(window.location.origin + window.location.pathname + '?signed_out=1');
      return;
    }
    render();
  }
  function save() {
    try {
      localStorage.setItem(activeStorageKey(), JSON.stringify(state));
      queueServerSave();
      maybeNotify();
      return true;
    } catch (error) {
      window.alert('No se pudieron guardar los cambios. Reduce el tamaño de las imágenes o libera espacio del navegador.');
      return false;
    }
  }
  function id(prefix) {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') { return window.crypto.randomUUID(); }
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }
  function selectedEnvironment() { return state.environments.find(function (item) { return item.id === state.selectedEnvironment; }); }
  function selectedPerson() { return state.people.find(function (item) { return item.id === state.selectedPerson; }); }
  function selectedAccount() { return state.accounts.find(function (item) { return item.id === state.selectedAccount; }); }
  function personAccounts(personId) { return state.accounts.filter(function (item) { return item.personId === personId; }); }
  function dateKey(date) {
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }
  function scheduledOccurrences(schedule) {
    if (schedule.active === false) { return []; }
    var occurrences = [];
    var occurrence = new Date(schedule.date + 'T12:00:00');
    var preferredDay = occurrence.getDate();
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var horizon = new Date(today);
    horizon.setDate(horizon.getDate() + 30);
    var safety = 0;
    while (occurrence <= horizon && safety < 1000) {
      var key = dateKey(occurrence);
      var applied = (schedule.appliedDates || []).indexOf(key) !== -1;
      var skipped = (schedule.skippedDates || []).indexOf(key) !== -1;
      if (occurrence >= today && !applied && !skipped) { occurrences.push(new Date(occurrence)); }
      if (schedule.recurrence === 'weekly') { occurrence.setDate(occurrence.getDate() + 7); }
      else if (schedule.recurrence === 'monthly') { occurrence = addMonthsClamped(occurrence, 1, preferredDay); }
      else { break; }
      safety += 1;
    }
    return occurrences;
  }
  function refreshProjections() {
    if (finance) { finance.applyBalances(state.accounts, state.transactions); }
    state.accounts.forEach(function (account) { account.future = account.current; });
    state.scheduledTransactions.filter(function (schedule) { return schedule.active !== false; }).forEach(function (schedule) {
      var account = state.accounts.find(function (item) { return item.id === schedule.accountId; });
      if (!account) { return; }
      var occurrences = scheduledOccurrences(schedule);
      var impact = (Number(schedule.amount) || 0) * occurrences.length;
      if (schedule.type === 'income') { account.future += impact; }
      else { account.future -= impact; }
      if (schedule.type === 'transfer') {
        var destination = state.accounts.find(function (item) { return item.id === schedule.destinationId; });
        if (destination) { destination.future += impact; }
      }
    });
  }
  function refreshEnvironmentStats() {
    refreshProjections();
    state.environments.forEach(function (environment) {
      var accounts = state.accounts.filter(function (account) { return account.environmentId === environment.id; });
      environment.people = state.people.filter(function (person) { return person.environmentId === environment.id; }).length;
      environment.accounts = accounts.length;
      environment.current = accounts.reduce(function (total, account) { return total + account.current; }, 0);
      environment.future = accounts.reduce(function (total, account) { return total + account.future; }, 0);
    });
  }

  function initials(name) {
    return String(name || 'CU').split(/\s+/).filter(Boolean).map(function (part) { return part.charAt(0); }).join('').slice(0, 2).toUpperCase();
  }
  function accountTotals(accounts) {
    return accounts.reduce(function (totals, account) {
      totals.current += Number(account.current) || 0;
      totals.future += Number(account.future) || 0;
      return totals;
    }, { current: 0, future: 0 });
  }
  function workflowStep(stepView, index, label, detail, enabled) {
    var disabled = enabled ? '' : ' disabled aria-disabled="true"';
    var active = view === stepView ? ' active' : '';
    return '<button class="workflow-step' + active + '" type="button" data-view="' + stepView + '"' + disabled + '><span class="step-index">' + index + '</span><span class="step-copy"><strong>' + label + '</strong><small>' + escapeHtml(detail) + '</small></span><span class="step-arrow" aria-hidden="true">›</span></button>';
  }
  function header(title) {
    var theme = localStorage.getItem(themeKey) || 'light';
    var environment = selectedEnvironment();
    var person = selectedPerson();
    var account = selectedAccount();
    var context = environment ? '<span class="overline">Contexto activo</span><strong>' + escapeHtml(environment.name) + '</strong><p>' + (person ? escapeHtml(person.name) : 'Elige una persona') + (account ? ' · ' + escapeHtml(account.nickname) : '') + '</p>' : '<span class="overline">Primer paso</span><strong>Crea tu espacio</strong><p>Organiza tu dinero por ambiente, persona y cuenta.</p>';
    var nav = workflowStep('environments', '01', 'Ambientes', environment ? environment.name : 'Organiza tus espacios', true) + workflowStep('people', '02', 'Personas', person ? person.name : 'Quién administra', Boolean(environment)) + workflowStep('accounts', '03', 'Cuentas', account ? account.nickname : 'Dónde está el dinero', Boolean(person)) + workflowStep('transactions', '04', 'Movimientos', account ? 'Actividad y agenda' : 'Entradas y salidas', Boolean(account)) + workflowStep('analysis', '05', 'Análisis', environment ? 'Resumen y tendencias' : 'Entiende tus datos', Boolean(environment));
    return '<div class="shell"><div class="topbar"><div class="brand"><span class="atom" aria-hidden="true"></span><span>CUANTA <span class="brand-context">· ' + escapeHtml(title) + '</span></span></div><div class="topbar-tools"><span class="server-status ' + serverStatus + '" id="server-status">' + serverStatusText() + '</span><div class="theme-switch" aria-label="Apariencia"><button class="' + (theme === 'light' ? 'active' : '') + '" type="button" data-theme="light" aria-pressed="' + (theme === 'light') + '">Claro</button><button class="' + (theme === 'dark' ? 'active' : '') + '" type="button" data-theme="dark" aria-pressed="' + (theme === 'dark') + '">Oscuro</button></div></div></div><main class="app"><aside class="app-sidebar"><span class="sidebar-label">Tu recorrido</span><nav class="workflow-nav" aria-label="Secciones principales">' + nav + '</nav><div class="sidebar-context">' + context + '</div></aside><section class="app-main"><header class="app-header"><button type="button" class="identity" data-action="profile" aria-haspopup="menu" aria-expanded="false"><span class="person-mark" aria-hidden="true"></span><span class="identity-copy"><strong>' + escapeHtml(state.user.name) + '</strong><small>Espacio financiero personal</small></span></button><button class="avatar" type="button" data-action="account-menu" aria-label="Abrir menú de cuenta" aria-haspopup="menu" aria-expanded="false">' + escapeHtml(initials(state.user.name)) + '</button><div class="account-menu" id="account-menu" role="menu"><button type="button" data-action="profile" role="menuitem">Mi cuenta</button><button type="button" data-action="notifications" role="menuitem">Alertas y recordatorios</button><button type="button" data-action="switch-user" role="menuitem">Usar otra cuenta</button><button type="button" data-action="new-user" role="menuitem">Crear una cuenta</button><button class="menu-danger" type="button" data-action="logout" role="menuitem">Cerrar sesión</button></div></header>';
  }
  function closeApp() { return '</section></main></div>'; }
  function emptyState(mark, title, text, action, label) {
    return '<section class="empty-state"><span class="empty-mark" aria-hidden="true">' + mark + '</span><h2>' + title + '</h2><p>' + text + '</p><button class="action" type="button" data-action="' + action + '">+ ' + label + '</button></section>';
  }

  function renderLogin() {
    var signup = authScreen === 'signup';
    var title = signup ? 'Crea tu cuenta' : 'Bienvenido';
    var description = signup ? 'Configura tu acceso y empieza a organizar tus finanzas.' : 'Entra para continuar con tu espacio financiero.';
    var nameField = signup ? '<div class="field"><label for="signup-name">Nombre</label><input id="signup-name" required maxlength="80" autocomplete="name" placeholder="Tu nombre"></div>' : '';
    var confirmField = signup ? '<div class="field"><label for="login-password-confirm">Confirmar contraseña</label><input id="login-password-confirm" required minlength="6" type="password" autocomplete="new-password" placeholder="••••••••"></div>' : '';
    var notice = authNotice ? '<p class="auth-notice" role="status">' + escapeHtml(authNotice) + '</p>' : '';
    var switchAction = signup ? '<button class="link-action auth-switch" data-action="back-to-login" type="button">Ya tengo una cuenta · Iniciar sesión</button>' : '<button class="link-action auth-switch" data-action="create-account" type="button">¿Aún no tienes cuenta? Crear una</button>';
    app.innerHTML = '<section class="login"><div class="login-shell"><div class="login-story"><div class="login-brand"><span class="atom" aria-hidden="true"></span><span>CUANTA</span></div><span class="eyebrow">Control sin complejidad</span><h1>Tu dinero.<br>Un solo mapa.</h1><p class="lead">Ambientes, personas, cuentas y movimientos conectados para que siempre sepas dónde estás y qué viene después.</p><div class="login-features"><div class="login-feature"><strong>01 · Ordena</strong><span>Separa casa, negocio y proyectos.</span></div><div class="login-feature"><strong>02 · Entiende</strong><span>Lee saldos y proyecciones al instante.</span></div><div class="login-feature"><strong>03 · Anticipa</strong><span>Programa pagos e ingresos recurrentes.</span></div></div></div><div class="login-panel"><span class="server-status ' + serverStatus + '" id="server-status">' + serverStatusText() + '</span><h2>' + title + '</h2><p class="lead">' + description + '</p>' + notice + '<form class="form-stack" id="login-form" data-auth-mode="' + (signup ? 'signup' : 'login') + '"><button class="google-action" data-action="google-login" type="button"><span class="google-mark" aria-hidden="true">G</span>' + (signup ? 'Registrarme con Google' : 'Continuar con Google') + '</button><div class="login-divider"><span>o usa tu correo</span></div>' + nameField + '<div class="field"><label for="login-email">Correo electrónico</label><input id="login-email" required type="email" autocomplete="email" inputmode="email" placeholder="tu@correo.com"></div><div class="field"><label for="login-password">Contraseña</label><input id="login-password" required minlength="6" type="password" autocomplete="' + (signup ? 'new-password' : 'current-password') + '" placeholder="••••••••"></div>' + confirmField + '<button class="action" type="submit">' + (signup ? 'Crear mi cuenta' : 'Iniciar sesión') + '</button>' + switchAction + '</form><p class="login-note">Tus datos se guardan de forma privada en Supabase y se sincronizan entre tus dispositivos.</p></div></div></section>';
  }

  function renderEnvironments() {
    var totals = accountTotals(state.accounts);
    var cards = state.environments.map(function (env) {
      var photo = safeImageUrl(env.photo);
      var image = photo ? ' style="background-image:url(\'' + photo + '\')"' : '';
      return '<article class="env-card ' + (env.id === state.selectedEnvironment ? 'selected' : '') + '"><span class="env-art ' + (photo ? 'image' : '') + '"' + image + ' aria-hidden="true"></span><button type="button" class="env-card-main" data-open-environment="' + escapeHtml(env.id) + '" aria-label="Abrir ambiente ' + escapeHtml(env.name) + '"><span class="env-type">' + escapeHtml(env.type || 'Ambiente') + '</span><h2 class="env-title">' + escapeHtml(env.name) + '</h2><p class="env-description">' + escapeHtml(env.description || 'Tu espacio financiero organizado.') + '</p><div class="env-meta"><div class="env-meta-item"><small>Actual · ' + Number(env.accounts || 0) + ' cuentas</small><strong>' + money(env.current) + '</strong></div><div class="env-meta-item"><small>Proyección · ' + Number(env.people || 0) + ' personas</small><strong class="future">' + money(env.future) + '</strong></div></div></button></article>';
    }).join('');
    var selected = selectedEnvironment();
    var environmentActions = selected ? '<div class="heading-actions"><button class="ghost" type="button" data-edit-environment="' + escapeHtml(selected.id) + '">Editar seleccionado</button><button class="delete" type="button" data-delete-environment="' + escapeHtml(selected.id) + '">Eliminar</button></div>' : '<div class="heading-actions"><button class="action" type="button" data-action="add-environment">+ Nuevo ambiente</button></div>';
    var content = state.environments.length ? '<div class="environment-grid">' + cards + '<button type="button" class="new-card" data-action="add-environment"><span><span class="plus">+</span><strong>Nuevo ambiente</strong><small>Casa, negocio o proyecto</small></span></button></div>' : emptyState('01', 'Crea tu primer ambiente', 'Empieza por el espacio que quieres organizar. Después podrás añadir personas, cuentas y movimientos.', 'add-environment', 'Crear ambiente');
    app.innerHTML = header('AMBIENTES') + '<section class="view"><p class="breadcrumb"><span>Inicio</span><span class="breadcrumb-separator">/</span><strong>Ambientes</strong></p><div class="heading-row"><div class="heading-copy"><span class="eyebrow">Vista general</span><h1>Tus ambientes</h1><p class="lead">Separa tus finanzas por contexto y entra al espacio que quieras gestionar.</p></div>' + environmentActions + '</div><div class="summary-strip"><article class="stat"><span class="stat-label">Patrimonio actual</span><strong class="stat-value">' + money(totals.current) + '</strong><span class="stat-context">Suma de todas tus cuentas</span></article><article class="stat positive"><span class="stat-label">Proyección 30 días</span><strong class="stat-value">' + money(totals.future) + '</strong><span class="stat-context">Incluye movimientos programados</span></article><article class="stat"><span class="stat-label">Estructura</span><strong class="stat-value">' + state.environments.length + ' · ' + state.accounts.length + '</strong><span class="stat-context">Ambientes · cuentas</span></article></div>' + content + '</section>' + closeApp();
  }

  function renderPeople() {
    var env = selectedEnvironment();
    if (!env) { view = 'environments'; render(); return; }
    var people = state.people.filter(function (person) { return person.environmentId === env.id; });
    var environmentAccounts = state.accounts.filter(function (account) { return account.environmentId === env.id; });
    var totals = accountTotals(environmentAccounts);
    var cards = people.map(function (person) {
      var ownedAccounts = personAccounts(person.id);
      var personTotal = accountTotals(ownedAccounts);
      var photo = safeImageUrl(person.photo);
      var avatarStyle = photo ? ' style="background-image:url(\'' + photo + '\')"' : '';
      return '<article class="person-card"><button type="button" class="person-card-main" data-open-person="' + escapeHtml(person.id) + '"><span class="person-avatar"' + avatarStyle + '>' + (photo ? '<span class="sr-only">' + escapeHtml(initials(person.name)) + '</span>' : escapeHtml(initials(person.name))) + '</span><h2>' + escapeHtml(person.name) + '</h2><p>' + ownedAccounts.length + (ownedAccounts.length === 1 ? ' cuenta registrada' : ' cuentas registradas') + '</p><strong class="person-balance">' + money(personTotal.current) + '</strong></button><div class="person-actions"><button type="button" class="ghost" data-edit-person="' + escapeHtml(person.id) + '">Editar</button><button type="button" class="delete" data-delete-person="' + escapeHtml(person.id) + '">Eliminar</button></div></article>';
    }).join('');
    var content = people.length ? '<div class="person-grid">' + cards + '<button type="button" class="new-card" data-action="add-person"><span><span class="plus">+</span><strong>Agregar persona</strong><small>Asigna cuentas y responsabilidades</small></span></button></div>' : emptyState('02', 'Añade a la primera persona', 'Cada cuenta pertenece a una persona dentro de este ambiente. Puede ser tú, un familiar o un socio.', 'add-person', 'Agregar persona');
    app.innerHTML = header('PERSONAS') + '<section class="view"><p class="breadcrumb"><button data-view="environments">Ambientes</button><span class="breadcrumb-separator">/</span><strong>' + escapeHtml(env.name) + '</strong></p><div class="heading-row"><div class="heading-copy"><span class="eyebrow">' + escapeHtml(env.type || 'Ambiente') + '</span><h1>Personas en ' + escapeHtml(env.name) + '</h1><p class="lead">Elige quién administra el dinero para consultar o crear sus cuentas.</p></div><div class="heading-actions"><button class="action" type="button" data-action="add-person">+ Agregar persona</button></div></div><div class="summary-strip"><article class="stat"><span class="stat-label">Saldo del ambiente</span><strong class="stat-value">' + money(totals.current) + '</strong><span class="stat-context">En ' + environmentAccounts.length + ' cuentas</span></article><article class="stat positive"><span class="stat-label">Proyección</span><strong class="stat-value">' + money(totals.future) + '</strong><span class="stat-context">Próximos 30 días</span></article><article class="stat"><span class="stat-label">Personas</span><strong class="stat-value">' + people.length + '</strong><span class="stat-context">Dentro de este ambiente</span></article></div>' + content + '</section>' + closeApp();
  }

  function transactionTime(transaction) {
    if (transaction.occurredAt) { return Number(transaction.occurredAt); }
    if (transaction.createdAt) { return Number(transaction.createdAt); }
    return Date.now();
  }
  function transactionPeriodStart(period) {
    var now = new Date();
    if (period === 'week') {
      var day = now.getDay() || 7;
      now.setDate(now.getDate() - day + 1);
      now.setHours(0, 0, 0, 0);
      return now.getTime();
    }
    if (period === '30-days') {
      now.setDate(now.getDate() - 30);
      now.setHours(0, 0, 0, 0);
      return now.getTime();
    }
    now.setDate(1);
    now.setHours(0, 0, 0, 0);
    return now.getTime();
  }
  function accountEvents(account) {
    if (finance) { return finance.accountEvents(account.id, state.transactions); }
    var events = [];
    state.transactions.forEach(function (transaction) {
      var amount = Number(transaction.amount) || 0;
      if (transaction.accountId === account.id) {
        events.push({ time: transactionTime(transaction), incoming: transaction.type === 'income' ? amount : 0, outgoing: transaction.type === 'expense' || transaction.type === 'transfer' ? amount : 0, balance: transaction.type === 'income' ? amount : -amount });
      }
      if (transaction.destinationId === account.id && transaction.type === 'transfer') {
        events.push({ time: transactionTime(transaction), incoming: amount, outgoing: 0, balance: amount });
      }
    });
    return events.sort(function (first, second) { return first.time - second.time; });
  }
  function dateLabel(date, period) {
    if (period === 'day') { return String(date.getHours()).padStart(2, '0') + ':00'; }
    if (period === 'year') { return date.toLocaleDateString('es-ES', { month: 'short' }).replace('.', ''); }
    return String(date.getDate()).padStart(2, '0') + '/' + String(date.getMonth() + 1).padStart(2, '0');
  }
  function chartBuckets(period) {
    var now = new Date();
    var buckets = [];
    var index;
    if (period === 'year') {
      for (index = 11; index >= 0; index -= 1) {
        var monthStart = new Date(now.getFullYear(), now.getMonth() - index, 1);
        var monthEnd = new Date(now.getFullYear(), now.getMonth() - index + 1, 1);
        buckets.push({ start: monthStart.getTime(), end: monthEnd.getTime(), label: dateLabel(monthStart, period), incoming: 0, outgoing: 0, balance: 0 });
      }
      return buckets;
    }
    var count = period === 'day' ? 6 : period === 'week' ? 7 : 6;
    var duration = period === 'day' ? 4 * 60 * 60 * 1000 : period === 'week' ? 24 * 60 * 60 * 1000 : 5 * 24 * 60 * 60 * 1000;
    var start = now.getTime() - count * duration;
    for (index = 0; index < count; index += 1) {
      var bucketStart = start + index * duration;
      buckets.push({ start: bucketStart, end: bucketStart + duration, label: dateLabel(new Date(bucketStart), period), incoming: 0, outgoing: 0, balance: 0 });
    }
    return buckets;
  }
  function smoothPath(points) {
    if (points.length === 1) { return 'M' + points[0].x + ' ' + points[0].y + ' L346 ' + points[0].y; }
    if (points.length === 2) { return 'M' + points[0].x + ' ' + points[0].y + ' L' + points[1].x + ' ' + points[1].y; }
    var path = 'M' + points[0].x + ' ' + points[0].y;
    var i;
    for (i = 1; i < points.length - 1; i += 1) {
      var middleX = (points[i].x + points[i + 1].x) / 2;
      var middleY = (points[i].y + points[i + 1].y) / 2;
      path += ' Q' + points[i].x + ' ' + points[i].y + ' ' + middleX + ' ' + middleY;
    }
    path += ' Q' + points[points.length - 2].x + ' ' + points[points.length - 2].y + ' ' + points[points.length - 1].x + ' ' + points[points.length - 1].y;
    return path;
  }
  function accountChart(account) {
    var chartState = state.accountChart || { metric: 'balance', period: 'month' };
    var events = accountEvents(account);
    var buckets = chartBuckets(chartState.period);
    var initialBalance = account.current - events.reduce(function (total, event) { return total + event.balance; }, 0);
    var runningBalance = initialBalance;
    events.forEach(function (event) { if (event.time < buckets[0].start) { runningBalance += event.balance; } });
    buckets.forEach(function (bucket) {
      events.forEach(function (event) {
        if (event.time >= bucket.start && event.time < bucket.end) { bucket.incoming += event.incoming; bucket.outgoing += event.outgoing; runningBalance += event.balance; }
      });
      bucket.balance = runningBalance;
    });
    var values = buckets.map(function (bucket) { return bucket[chartState.metric]; });
    var balanceMode = chartState.metric === 'balance';
    var maxMagnitude = Math.max.apply(null, values.map(function (value) { return balanceMode ? Math.abs(value) : value; }).concat([1]));
    var zeroLine = balanceMode ? 97 : 150;
    var amplitude = balanceMode ? 64 : 110;
    var points = values.map(function (value, index) { return { x: 26 + (320 * index / Math.max(values.length - 1, 1)), y: zeroLine - (value / maxMagnitude * amplitude) }; });
    var curve = smoothPath(points);
    var area = curve + ' L' + points[points.length - 1].x + ' ' + zeroLine + ' L' + points[0].x + ' ' + zeroLine + ' Z';
    var circles = points.map(function (point) { return '<circle class="chart-point" cx="' + point.x + '" cy="' + point.y + '" r="3"></circle>'; }).join('');
    var title = chartState.metric === 'incoming' ? 'Entradas' : chartState.metric === 'outgoing' ? 'Salidas' : 'Balance';
    var topLabel = (balanceMode ? '+' : '') + money(maxMagnitude);
    var lowerLabel = balanceMode ? '-' + money(maxMagnitude) : '$ 0';
    var controls = '<div class="chart-controls"><div class="filter"><label for="account-chart-metric">Vista</label><select id="account-chart-metric"><option value="incoming"' + (chartState.metric === 'incoming' ? ' selected' : '') + '>Entradas</option><option value="outgoing"' + (chartState.metric === 'outgoing' ? ' selected' : '') + '>Salidas</option><option value="balance"' + (chartState.metric === 'balance' ? ' selected' : '') + '>Balance</option></select></div><div class="filter"><label for="account-chart-period">Periodo</label><select id="account-chart-period"><option value="day"' + (chartState.period === 'day' ? ' selected' : '') + '>1 día</option><option value="week"' + (chartState.period === 'week' ? ' selected' : '') + '>1 semana</option><option value="month"' + (chartState.period === 'month' ? ' selected' : '') + '>1 mes</option><option value="year"' + (chartState.period === 'year' ? ' selected' : '') + '>1 año</option></select></div></div>';
    return '<div class="chart-heading"><span>' + title + ' en el tiempo</span><strong>' + money(values[values.length - 1]) + '</strong></div><div class="mini-chart" role="img" aria-label="Gráfico temporal de ' + title.toLowerCase() + ' de la cuenta seleccionada"><svg viewBox="0 0 370 190"><line class="chart-grid" x1="26" y1="33" x2="346" y2="33"></line><line class="chart-grid" x1="26" y1="97" x2="346" y2="97"></line><line class="chart-grid" x1="26" y1="161" x2="346" y2="161"></line><text class="chart-label" x="3" y="36">' + topLabel + '</text><text class="chart-label" x="3" y="101">$ 0</text><text class="chart-label" x="3" y="165">' + lowerLabel + '</text><text class="chart-label" x="26" y="178">' + buckets[0].label + '</text><text class="chart-label" x="303" y="178">' + buckets[buckets.length - 1].label + '</text><path class="chart-area" d="' + area + '"></path><path class="chart-curve" d="' + curve + '"></path>' + circles + '</svg></div>' + controls;
  }
  function renderAccounts() {
    var person = selectedPerson();
    if (!person) { view = 'people'; render(); return; }
    var accounts = personAccounts(person.id);
    if (!accounts.some(function (account) { return account.id === state.selectedAccount; })) { state.selectedAccount = accounts.length ? accounts[0].id : ''; }
    var account = selectedAccount();
    var totals = accountTotals(accounts);
    var rows = accounts.map(function (item) {
      return '<button type="button" class="account-row ' + (item.id === state.selectedAccount ? 'selected' : '') + '" data-open-account="' + escapeHtml(item.id) + '"><div><h2>' + escapeHtml(item.nickname) + '</h2><p>' + escapeHtml(item.bank || 'Sin banco') + ' · ' + escapeHtml(labelFor(item.type)) + '</p></div><div class="money-col"><small>ACTUAL</small><strong>' + money(item.current) + '</strong><small>FUTURO · ' + money(item.future) + '</small></div></button>';
    }).join('');
    var detail = account ? '<section class="account-detail"><div class="account-detail-header"><div><span class="account-badge">' + escapeHtml(labelFor(account.type)) + '</span><h2>' + escapeHtml(account.nickname) + '</h2><div class="big-money">' + money(account.current) + '</div><p class="projection-line"><span>' + escapeHtml(account.bank || 'Sin banco') + '</span><span>·</span><span>Proyección <strong class="projection-value">' + money(account.future) + '</strong></span></p></div><button class="icon-button" type="button" data-edit-account="' + escapeHtml(account.id) + '" aria-label="Editar cuenta">✎</button></div>' + accountChart(account) + '<div class="detail-actions"><button class="action" type="button" data-action="open-transactions">Ver movimientos →</button><button class="ghost" type="button" data-edit-account="' + escapeHtml(account.id) + '">Editar</button><button class="delete" type="button" data-delete-account="' + escapeHtml(account.id) + '">Eliminar</button></div></section>' : emptyState('03', 'Registra una cuenta', 'Añade una cuenta bancaria, efectivo o crédito para empezar a controlar saldos y movimientos.', 'add-account', 'Agregar cuenta');
    app.innerHTML = header('CUENTAS') + '<section class="view"><p class="breadcrumb"><button data-view="environments">Ambientes</button><span class="breadcrumb-separator">/</span><button data-view="people">' + escapeHtml(selectedEnvironment().name) + '</button><span class="breadcrumb-separator">/</span><strong>' + escapeHtml(person.name) + '</strong></p><div class="heading-row"><div class="heading-copy"><span class="eyebrow">Cuentas de ' + escapeHtml(person.name) + '</span><h1>Dinero disponible y futuro</h1><p class="lead">Compara saldos, revisa la evolución y entra a los movimientos de cada cuenta.</p></div><div class="heading-actions"><button class="action" type="button" data-action="add-account">+ Agregar cuenta</button></div></div><div class="summary-strip"><article class="stat"><span class="stat-label">Saldo actual</span><strong class="stat-value">' + money(totals.current) + '</strong><span class="stat-context">Total de ' + accounts.length + ' cuentas</span></article><article class="stat positive"><span class="stat-label">Proyección</span><strong class="stat-value">' + money(totals.future) + '</strong><span class="stat-context">Próximos 30 días</span></article><article class="stat"><span class="stat-label">Variación prevista</span><strong class="stat-value">' + money(totals.future - totals.current) + '</strong><span class="stat-context">Diferencia contra el saldo actual</span></article></div><div class="accounts-layout"><section class="accounts-list"><div class="list-header"><h2>Tus cuentas</h2><span>' + accounts.length + ' TOTAL</span></div>' + rows + '<button type="button" class="account-row add-account" data-action="add-account"><span class="add-account-mark">+</span><div><h2>Agregar otra cuenta</h2><p>Banco, efectivo, crédito o ahorro</p></div></button></section>' + detail + '</div></section>' + closeApp();
  }

  function renderTransactions() {
    var account = selectedAccount();
    if (!account) { view = 'accounts'; render(); return; }
    var period = state.transactionPeriod || 'month';
    var kind = state.transactionKind || 'all';
    var periodStart = transactionPeriodStart(period);
    var entries = state.transactions.filter(function (item) {
      var belongsToAccount = item.accountId === account.id || (item.type === 'transfer' && item.destinationId === account.id);
      return belongsToAccount && transactionTime(item) >= periodStart && (kind === 'all' || item.type === kind);
    }).sort(function (first, second) { return transactionTime(second) - transactionTime(first); });
    var rows = entries.map(function (item) { return transactionRow(item, account.id); }).join('');
    var schedules = state.scheduledTransactions.filter(function (item) { return item.accountId === account.id || (item.type === 'transfer' && item.destinationId === account.id); });
    var scheduleRows = schedules.map(function (item) { return scheduledRow(item, account.id); }).join('');
    var cashFlow = entries.reduce(function (totals, item) {
      var amount = Number(item.amount) || 0;
      var incomingTransfer = item.type === 'transfer' && item.destinationId === account.id;
      if (item.type === 'income' || incomingTransfer) { totals.income += amount; }
      else { totals.outgoing += amount; }
      return totals;
    }, { income: 0, outgoing: 0 });
    var net = cashFlow.income - cashFlow.outgoing;
    var scheduledContent = scheduleRows || '<p class="empty-inline">No hay movimientos programados. Añade uno para anticipar tu saldo.</p>';
    var transactionContent = rows || '<p class="empty-inline">No hay movimientos para estos filtros.</p>';
    app.innerHTML = header('MOVIMIENTOS') + '<section class="view"><p class="breadcrumb"><button data-view="environments">Ambientes</button><span class="breadcrumb-separator">/</span><button data-view="people">' + escapeHtml(selectedEnvironment().name) + '</button><span class="breadcrumb-separator">/</span><button data-view="accounts">' + escapeHtml(selectedPerson().name) + '</button><span class="breadcrumb-separator">/</span><strong>' + escapeHtml(account.nickname) + '</strong></p><div class="heading-row"><div class="heading-copy"><span class="eyebrow">Actividad de ' + escapeHtml(account.nickname) + '</span><h1>Movimientos y próximos pagos</h1><p class="lead">Registra lo que ocurrió y programa lo que viene para mantener una proyección confiable.</p></div><div class="heading-actions"><button class="ghost" type="button" data-action="add-scheduled">+ Programar</button><button class="action" type="button" data-action="add-transaction">+ Nuevo movimiento</button></div></div><div class="summary-strip"><article class="stat"><span class="stat-label">Saldo actual</span><strong class="stat-value">' + money(account.current) + '</strong><span class="stat-context">Disponible en esta cuenta</span></article><article class="stat positive"><span class="stat-label">Proyección 30 días</span><strong class="stat-value">' + money(account.future) + '</strong><span class="stat-context">Con ' + schedules.length + ' movimientos programados</span></article><article class="stat ' + (net < 0 ? 'attention' : '') + '"><span class="stat-label">Flujo del periodo</span><strong class="stat-value">' + (net >= 0 ? '+' : '') + money(net) + '</strong><span class="stat-context">' + money(cashFlow.income) + ' entra · ' + money(cashFlow.outgoing) + ' sale</span></article></div><section class="scheduled-section"><div class="section-heading"><div class="section-heading-copy"><h2>Próximos movimientos</h2><p>Pagos e ingresos que alimentan la proyección de 30 días.</p></div><button class="ghost" type="button" data-action="add-scheduled">+ Programar</button></div><div class="scheduled-list">' + scheduledContent + '</div></section><div class="transactions-toolbar"><div class="section-heading-copy"><h2>Historial reciente</h2><p>Filtra la actividad ya registrada.</p></div><div class="filters"><div class="filter"><label for="transaction-period">Periodo</label><select id="transaction-period"><option value="month"' + (period === 'month' ? ' selected' : '') + '>Este mes</option><option value="30-days"' + (period === '30-days' ? ' selected' : '') + '>Últimos 30 días</option><option value="week"' + (period === 'week' ? ' selected' : '') + '>Esta semana</option></select></div><div class="filter"><label for="transaction-filter">Mostrar</label><select id="transaction-filter"><option value="all"' + (kind === 'all' ? ' selected' : '') + '>Todo</option><option value="income"' + (kind === 'income' ? ' selected' : '') + '>Ingresos</option><option value="expense"' + (kind === 'expense' ? ' selected' : '') + '>Egresos</option><option value="transfer"' + (kind === 'transfer' ? ' selected' : '') + '>Transferencias</option></select></div></div></div><section class="transaction-list" id="transaction-list">' + transactionContent + '</section></section>' + closeApp();
  }

  function transactionRow(item, accountId) {
    var type = ['income', 'expense', 'transfer'].indexOf(item.type) !== -1 ? item.type : 'expense';
    var incomingTransfer = type === 'transfer' && item.destinationId === accountId;
    var symbol = type === 'income' || incomingTransfer ? '+' : type === 'expense' ? '-' : '>';
    var source = incomingTransfer ? state.accounts.find(function (account) { return account.id === item.accountId; }) : null;
    var category = incomingTransfer ? 'Transferencia recibida' : item.category;
    var details = incomingTransfer ? (source ? source.nickname : 'Cuenta eliminada') : item.subcategory;
    return '<article class="transaction-row" data-kind="' + type + '"><span class="transaction-icon ' + type + '">' + symbol + '</span><div><h2>' + escapeHtml(category) + '</h2><p>' + escapeHtml(details) + ' · ' + escapeHtml(labelFor(item.payment)) + '</p></div><span class="date">' + escapeHtml(item.date) + '</span><span class="amount ' + type + '">' + (type === 'transfer' && !incomingTransfer ? '' : symbol + ' ') + money(item.amount) + '</span><div class="row-actions"><button class="edit-transaction" type="button" data-edit-transaction="' + escapeHtml(item.id) + '">Editar</button><button class="delete-transaction" type="button" data-delete-transaction="' + escapeHtml(item.id) + '" aria-label="Eliminar movimiento">×</button></div></article>';
  }
  function scheduledRow(item, accountId) {
    var recurrence = item.recurrence === 'weekly' ? 'Cada semana' : item.recurrence === 'monthly' ? 'Cada mes' : 'Una vez';
    var type = ['income', 'expense', 'transfer'].indexOf(item.type) !== -1 ? item.type : 'expense';
    var incomingTransfer = type === 'transfer' && item.destinationId === accountId;
    var symbol = type === 'income' || incomingTransfer ? '+' : type === 'expense' ? '-' : '>';
    var source = incomingTransfer ? state.accounts.find(function (account) { return account.id === item.accountId; }) : null;
    var destination = type === 'transfer' ? state.accounts.find(function (account) { return account.id === item.destinationId; }) : null;
    var title = incomingTransfer ? 'Transferencia recibida' : item.category;
    var detail = incomingTransfer ? (source ? source.nickname : 'Cuenta eliminada') : type === 'transfer' ? (destination ? destination.nickname : item.subcategory) : item.subcategory;
    var next = nextPendingOccurrence(item);
    var status = item.active === false ? 'Pausado' : next ? (next.overdue ? 'Vencido: ' : 'Próximo: ') + next.key : item.appliedDates && item.appliedDates.length ? 'Realizado' : 'Omitido';
    var safeId = escapeHtml(item.id);
    var lifecycle = item.active === false ? '<button class="schedule-apply" type="button" data-toggle-schedule="' + safeId + '">Reanudar</button>' : next ? '<button class="schedule-apply" type="button" data-apply-schedule="' + safeId + '">Registrar</button><button class="edit-transaction" type="button" data-skip-schedule="' + safeId + '">Omitir</button><button class="edit-transaction" type="button" data-toggle-schedule="' + safeId + '">Pausar</button>' : '';
    var actions = incomingTransfer ? '' : lifecycle + '<button class="edit-transaction" type="button" data-edit-schedule="' + safeId + '">Editar</button><button class="delete-transaction" type="button" data-delete-schedule="' + safeId + '" aria-label="Eliminar movimiento programado">×</button>';
    return '<article class="scheduled-row"><span class="scheduled-icon" aria-hidden="true">~</span><div><h2>' + escapeHtml(title) + '</h2><p>' + escapeHtml(detail) + ' · ' + recurrence + ' · ' + escapeHtml(status) + '</p></div><span class="amount ' + type + '">' + symbol + ' ' + money(item.amount) + '</span><div class="row-actions">' + actions + '</div></article>';
  }
  function nextPendingOccurrence(schedule) {
    if (schedule.active === false) { return null; }
    var occurrence = new Date(schedule.date + 'T12:00:00');
    var preferredDay = occurrence.getDate();
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var safety = 0;
    while (safety < 1000) {
      var key = dateKey(occurrence);
      var processed = (schedule.appliedDates || []).indexOf(key) !== -1 || (schedule.skippedDates || []).indexOf(key) !== -1;
      if (!processed) { return { date: new Date(occurrence), key: key, overdue: occurrence < today }; }
      if (schedule.recurrence === 'weekly') { occurrence.setDate(occurrence.getDate() + 7); }
      else if (schedule.recurrence === 'monthly') { occurrence = addMonthsClamped(occurrence, 1, preferredDay); }
      else { return null; }
      safety += 1;
    }
    return null;
  }

  function modal(title, body, onReady) {
    lastFocusedElement = document.activeElement;
    modalRoot.innerHTML = '<div class="modal-backdrop"><form class="modal" id="modal-form" role="dialog" aria-modal="true" aria-labelledby="modal-title"><header class="modal-header"><div><span class="eyebrow">Completa la información</span><h2 id="modal-title">' + escapeHtml(title) + '</h2></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Cerrar">×</button></header><div class="modal-body">' + body + '</div><div class="modal-actions"><button class="ghost" type="button" data-action="close-modal">Cancelar</button><button class="action modal-save" type="submit">Guardar cambios</button></div></form></div>';
    Array.prototype.forEach.call(modalRoot.querySelectorAll('[data-action="close-modal"]'), function (button) { button.addEventListener('click', closeModal); });
    if (onReady) { onReady(modalRoot.querySelector('#modal-form')); }
    window.requestAnimationFrame(function () {
      var firstField = modalRoot.querySelector('input:not([type="hidden"]), select, textarea') || modalRoot.querySelector('button');
      if (firstField) { firstField.focus(); }
    });
  }
  function closeModal() {
    modalRoot.innerHTML = '';
    if (lastFocusedElement && document.contains(lastFocusedElement)) { lastFocusedElement.focus(); }
    lastFocusedElement = null;
  }
  function confirmDelete(label, onConfirm) {
    lastFocusedElement = document.activeElement;
    modalRoot.innerHTML = '<div class="modal-backdrop"><section class="modal" role="alertdialog" aria-modal="true" aria-labelledby="delete-title" aria-describedby="delete-description"><header class="modal-header"><div><span class="eyebrow">Acción irreversible</span><h2 id="delete-title">Eliminar ' + escapeHtml(label) + '</h2></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Cerrar">×</button></header><div class="modal-body"><p class="danger-copy" id="delete-description"><strong>¿Quieres eliminarlo definitivamente?</strong>También se eliminará la información relacionada. Esta acción no se puede deshacer.</p></div><div class="modal-actions"><button class="ghost" type="button" data-action="close-modal">Cancelar</button><button class="delete" type="button" id="confirm-delete">Eliminar definitivamente</button></div></section></div>';
    Array.prototype.forEach.call(modalRoot.querySelectorAll('[data-action="close-modal"]'), function (button) { button.addEventListener('click', closeModal); });
    modalRoot.querySelector('#confirm-delete').addEventListener('click', function () { onConfirm(); closeModal(); });
    modalRoot.querySelector('#confirm-delete').focus();
  }
  function escapeValue(value) {
    return escapeHtml(value);
  }
  function todayInputValue() {
    var date = new Date();
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }
  function inputDateValue(transaction) {
    if (transaction && transaction.occurredAt) { var date = new Date(transaction.occurredAt); return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0'); }
    if (transaction && /^\d{4}-\d{2}-\d{2}$/.test(transaction.date || '')) { return transaction.date; }
    return todayInputValue();
  }
  function labelFor(value) {
    var labels = { Alimentacion: 'Alimentación', Credito: 'Crédito', Debito: 'Débito' };
    return labels[value] || value || '';
  }
  function optionList(values, selected) {
    return values.map(function (value) { return '<option value="' + escapeValue(value) + '"' + (value === selected ? ' selected' : '') + '>' + escapeValue(labelFor(value)) + '</option>'; }).join('');
  }
  function applyTransactionImpact(transaction, direction) {
    var source = state.accounts.find(function (account) { return account.id === transaction.accountId; });
    var amount = (Number(transaction.amount) || 0) * direction;
    if (source) {
      if (transaction.type === 'income') { source.current += amount; }
      if (transaction.type === 'expense' || transaction.type === 'transfer') { source.current -= amount; }
    }
    if (transaction.type === 'transfer' && transaction.destinationId) {
      var destination = state.accounts.find(function (account) { return account.id === transaction.destinationId; });
      if (destination) { destination.current += amount; }
    }
  }
  function removeAccountsAndRelatedData(accountIds) {
    var relatedTransactions = state.transactions.filter(function (transaction) {
      return accountIds.indexOf(transaction.accountId) !== -1 || accountIds.indexOf(transaction.destinationId) !== -1;
    });
    relatedTransactions.forEach(function (transaction) { applyTransactionImpact(transaction, -1); });
    state.transactions = state.transactions.filter(function (transaction) { return relatedTransactions.indexOf(transaction) === -1; });
    state.scheduledTransactions = state.scheduledTransactions.filter(function (schedule) { return accountIds.indexOf(schedule.accountId) === -1; });
    state.accounts = state.accounts.filter(function (account) { return accountIds.indexOf(account.id) === -1; });
  }
  function deleteEnvironment(environmentId) {
    var accountIds = state.accounts.filter(function (account) { return account.environmentId === environmentId; }).map(function (account) { return account.id; });
    removeAccountsAndRelatedData(accountIds);
    state.environments = state.environments.filter(function (environment) { return environment.id !== environmentId; });
    state.people = state.people.filter(function (person) { return person.environmentId !== environmentId; });
    state.selectedEnvironment = state.environments.length ? state.environments[0].id : '';
    var nextPerson = state.people.find(function (person) { return person.environmentId === state.selectedEnvironment; });
    state.selectedPerson = nextPerson ? nextPerson.id : '';
    var nextAccount = state.accounts.find(function (account) { return account.personId === state.selectedPerson; });
    state.selectedAccount = nextAccount ? nextAccount.id : '';
    refreshEnvironmentStats(); save(); view = 'environments'; render();
  }
  function deletePerson(personId) {
    var person = state.people.find(function (item) { return item.id === personId; });
    var accountIds = state.accounts.filter(function (account) { return account.personId === personId; }).map(function (account) { return account.id; });
    removeAccountsAndRelatedData(accountIds);
    state.people = state.people.filter(function (item) { return item.id !== personId; });
    if (state.selectedPerson === personId) { var next = state.people.find(function (item) { return item.environmentId === person.environmentId; }); state.selectedPerson = next ? next.id : ''; }
    state.selectedAccount = state.accounts.find(function (account) { return account.personId === state.selectedPerson; }) ? state.accounts.find(function (account) { return account.personId === state.selectedPerson; }).id : '';
    refreshEnvironmentStats(); save(); renderPeople();
  }
  function deleteAccount(accountId) {
    removeAccountsAndRelatedData([accountId]);
    state.selectedAccount = state.accounts.find(function (account) { return account.personId === state.selectedPerson; }) ? state.accounts.find(function (account) { return account.personId === state.selectedPerson; }).id : '';
    refreshEnvironmentStats(); save(); renderAccounts();
  }
  function deleteTransaction(transactionId) {
    var transaction = state.transactions.find(function (item) { return item.id === transactionId; });
    if (!transaction) { return; }
    applyTransactionImpact(transaction, -1);
    state.transactions = state.transactions.filter(function (item) { return item.id !== transactionId; });
    refreshEnvironmentStats(); save(); renderTransactions();
  }

  function readImage(file, fallback, done) {
    if (!file) { done(safeImageUrl(fallback)); return; }
    if (!/^image\/(?:png|jpeg|gif|webp)$/i.test(file.type || '')) {
      window.alert('El archivo seleccionado no es una imagen compatible.');
      done(safeImageUrl(fallback));
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      window.alert('La imagen es demasiado grande. Elige una de menos de 8 MB.');
      done(safeImageUrl(fallback));
      return;
    }
    var reader = new FileReader();
    reader.onerror = function () {
      window.alert('No se pudo leer la imagen seleccionada.');
      done(safeImageUrl(fallback));
    };
    reader.onload = function () {
      if (file.size <= 512 * 1024) { done(safeImageUrl(reader.result)); return; }
      var image = new Image();
      image.onerror = function () {
        window.alert('No se pudo procesar la imagen seleccionada.');
        done(safeImageUrl(fallback));
      };
      image.onload = function () {
        var scale = Math.min(1, 1280 / Math.max(image.width, image.height));
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        var context = canvas.getContext('2d');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        var compressed = canvas.toDataURL('image/jpeg', 0.82);
        if (compressed.length > 2.5 * 1024 * 1024) {
          window.alert('La imagen sigue siendo demasiado grande despues de comprimirla.');
          done(safeImageUrl(fallback));
          return;
        }
        done(compressed);
      };
      image.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  }
  function openEnvironmentModal(existing) {
    var editing = Boolean(existing);
    var item = existing || { name: '', type: 'Casa', description: '', photo: '' };
    modal(editing ? 'Editar ambiente' : 'Nuevo ambiente', '<div class="fields"><div class="field full"><label for="env-name">Nombre del ambiente</label><input id="env-name" required value="' + escapeValue(item.name) + '" placeholder="Ej. Casa"></div><div class="field"><label for="env-type">Tipo</label><select id="env-type">' + optionList(['Casa', 'Negocio'], item.type) + '</select></div><div class="field full"><label for="env-description">Descripcion (opcional)</label><input id="env-description" value="' + escapeValue(item.description) + '" placeholder="Para que usaras este ambiente"></div><div class="field full"><label for="env-photo">Foto del ambiente (opcional)</label><input id="env-photo" accept="image/*" type="file"></div></div>', function (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        readImage(form.querySelector('#env-photo').files[0], item.photo, function (image) {
          var environment = existing || { id: id('env'), people: 0, accounts: 0, current: 0, future: 0 };
          environment.name = form.querySelector('#env-name').value; environment.type = form.querySelector('#env-type').value; environment.description = form.querySelector('#env-description').value; environment.photo = image;
          if (!existing) { state.environments.push(environment); state.selectedEnvironment = environment.id; }
          refreshEnvironmentStats(); save(); closeModal();
          if (existing) { renderEnvironments(); } else { view = 'people'; render(); }
        });
      });
    });
  }

  function openPersonModal(existing) {
    var editing = Boolean(existing);
    var item = existing || { name: '', photo: '' };
    modal(editing ? 'Editar persona' : 'Agregar persona', '<div class="fields"><div class="field full"><label for="person-name">Nombre</label><input id="person-name" required value="' + escapeValue(item.name) + '" placeholder="Nombre y apellido"></div><div class="field full"><label for="person-photo">Foto (opcional)</label><input id="person-photo" accept="image/*" type="file"></div></div>', function (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        readImage(form.querySelector('#person-photo').files[0], item.photo, function (image) {
          var person = existing || { id: id('person'), environmentId: state.selectedEnvironment };
          person.name = form.querySelector('#person-name').value; person.photo = image;
          if (!existing) { state.people.push(person); state.selectedPerson = person.id; }
          refreshEnvironmentStats(); save(); closeModal(); renderPeople();
        });
      });
    });
  }

  function openAccountModal(existing) {
    var editing = Boolean(existing);
    var item = existing || { nickname: '', bank: '', type: 'Corriente', initial: 0, description: '', url: '', number: '' };
    modal(editing ? 'Editar cuenta' : 'Agregar cuenta', '<div class="fields"><div class="field"><label for="account-name">Apodo</label><input id="account-name" required value="' + escapeValue(item.nickname) + '" placeholder="Ej. Cuenta diaria"></div><div class="field"><label for="account-bank">Banco</label><input id="account-bank" required value="' + escapeValue(item.bank) + '" placeholder="Nombre del banco"></div><div class="field"><label for="account-type">Tipo de cuenta</label><select id="account-type">' + optionList(['Corriente', 'Ahorros', 'Credito', 'Efectivo'], item.type) + '</select></div><div class="field"><label for="account-initial">Monto inicial (opcional)</label><input id="account-initial" min="0" type="number" value="' + Number(item.initial || 0) + '"></div><div class="field full"><label for="account-description">Descripcion (opcional)</label><input id="account-description" value="' + escapeValue(item.description) + '" placeholder="Nota de la cuenta"></div><div class="field"><label for="account-url">Enlace web (opcional)</label><input id="account-url" type="url" value="' + escapeValue(item.url) + '" placeholder="https://"></div><div class="field"><label for="account-number">Numero de cuenta (opcional)</label><input id="account-number" value="' + escapeValue(item.number) + '" placeholder="0000"></div></div>', function (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var account = existing || { id: id('account'), environmentId: state.selectedEnvironment, personId: state.selectedPerson, current: 0, future: 0 };
        var initial = Number(form.querySelector('#account-initial').value) || 0;
        if (existing) { var difference = initial - Number(account.initial || 0); account.current += difference; account.future += difference; }
        else { account.current = initial; account.future = initial; state.accounts.push(account); state.selectedAccount = account.id; }
        account.nickname = form.querySelector('#account-name').value; account.bank = form.querySelector('#account-bank').value; account.type = form.querySelector('#account-type').value; account.initial = initial; account.description = form.querySelector('#account-description').value; account.url = form.querySelector('#account-url').value; account.number = form.querySelector('#account-number').value;
        refreshEnvironmentStats(); save(); closeModal(); renderAccounts();
      });
    });
  }

  function openTransactionModal(existing) {
    var editing = Boolean(existing);
    var sourceAccount = editing ? state.accounts.find(function (account) { return account.id === existing.accountId; }) : selectedAccount();
    var item = existing || { category: 'Alimentacion', subcategory: '', type: 'expense', payment: 'Debito', amount: '', destinationId: '', beneficiary: '', description: '' };
    var destinations = state.accounts.filter(function (account) { return account.environmentId === sourceAccount.environmentId && account.id !== sourceAccount.id; }).map(function (account) { var owner = state.people.find(function (person) { return person.id === account.personId; }); return '<option value="' + escapeValue(account.id) + '"' + (account.id === item.destinationId ? ' selected' : '') + '>' + escapeValue(owner ? owner.name : 'Sin persona') + ' · ' + escapeValue(account.nickname) + '</option>'; }).join('');
    var categories = ['Alimentacion', 'Facturas', 'Trabajo', 'Movilidad', 'Otros'];
    if (categories.indexOf(item.category) === -1) { categories.push(item.category); }
    modal(editing ? 'Editar movimiento' : 'Agregar movimiento', '<div class="fields"><div class="field"><label for="tx-category">Categoria</label><select id="tx-category">' + optionList(categories, item.category) + '</select></div><div class="field"><label for="tx-subcategory">Subcategoria</label><input id="tx-subcategory" required value="' + escapeValue(item.subcategory) + '" placeholder="Ej. Electricidad"></div><div class="field"><label for="tx-type">Tipo</label><select id="tx-type"><option value="expense"' + (item.type === 'expense' ? ' selected' : '') + '>Egreso</option><option value="income"' + (item.type === 'income' ? ' selected' : '') + '>Ingreso</option><option value="transfer"' + (item.type === 'transfer' ? ' selected' : '') + '>Transferencia</option></select></div><div class="field ' + (item.type === 'transfer' ? '' : 'hidden') + '" id="destination-field"><label for="tx-destination">Cuenta de destino</label><select id="tx-destination"><option value="">Selecciona una cuenta</option>' + destinations + '</select></div><div class="field"><label for="tx-amount">Monto</label><input id="tx-amount" min="1" required type="number" value="' + escapeValue(item.amount) + '" placeholder="0"></div><div class="field"><label for="tx-date">Fecha</label><input id="tx-date" required type="date" value="' + inputDateValue(existing) + '"></div><div class="field full"><label for="tx-payment">Tipo de pago</label><select id="tx-payment">' + optionList(['Debito', 'Credito', 'Efectivo', 'Pix'], item.payment) + '</select></div><div class="field full"><label for="tx-beneficiary">Beneficiario (opcional)</label><input id="tx-beneficiary" value="' + escapeValue(item.beneficiary) + '" placeholder="Persona o entidad"></div><div class="field full"><label for="tx-description">Descripcion (opcional)</label><textarea id="tx-description" placeholder="Nota adicional">' + escapeValue(item.description) + '</textarea></div></div>', function (form) {
      var type = form.querySelector('#tx-type'); var destination = form.querySelector('#destination-field'); var destinationSelect = form.querySelector('#tx-destination');
      destinationSelect.required = type.value === 'transfer';
      type.addEventListener('change', function () { var transfer = type.value === 'transfer'; destination.classList.toggle('hidden', !transfer); destinationSelect.required = transfer; });
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var original = existing ? Object.assign({}, existing) : null;
        var dateInput = form.querySelector('#tx-date').value;
        var transaction = existing || { id: id('tx'), accountId: sourceAccount.id, createdAt: Date.now() };
        transaction.type = type.value; transaction.amount = Number(form.querySelector('#tx-amount').value); transaction.payment = form.querySelector('#tx-payment').value; transaction.destinationId = transaction.type === 'transfer' ? destinationSelect.value : ''; transaction.category = transaction.type === 'transfer' ? 'Transferencia' : form.querySelector('#tx-category').value; transaction.subcategory = form.querySelector('#tx-subcategory').value; transaction.date = dateInput; transaction.occurredAt = new Date(dateInput + 'T12:00:00').getTime(); transaction.beneficiary = form.querySelector('#tx-beneficiary').value; transaction.description = form.querySelector('#tx-description').value;
        if (transaction.type === 'transfer') { var target = state.accounts.find(function (account) { return account.id === transaction.destinationId; }); if (target) { transaction.subcategory = target.nickname; } }
        var validation = finance ? finance.validateTransfer(transaction, state.accounts) : { valid: true };
        if (!validation.valid) {
          if (existing && original) { Object.assign(existing, original); }
          window.alert(validation.reason);
          return;
        }
        if (!existing) { state.transactions.unshift(transaction); }
        refreshEnvironmentStats(); save(); closeModal(); renderTransactions();
      });
    });
  }

  function openScheduledModal(existing) {
    var editing = Boolean(existing);
    var sourceAccount = editing ? state.accounts.find(function (account) { return account.id === existing.accountId; }) : selectedAccount();
    var item = existing || { category: 'Facturas', subcategory: '', type: 'expense', amount: '', date: todayInputValue(), recurrence: 'none', payment: 'Debito', destinationId: '', beneficiary: '', description: '', active: true };
    var destinations = state.accounts.filter(function (account) { return account.environmentId === sourceAccount.environmentId && account.id !== sourceAccount.id; }).map(function (account) { var owner = state.people.find(function (person) { return person.id === account.personId; }); return '<option value="' + escapeValue(account.id) + '"' + (account.id === item.destinationId ? ' selected' : '') + '>' + escapeValue(owner ? owner.name : 'Sin persona') + ' · ' + escapeValue(account.nickname) + '</option>'; }).join('');
    var categories = ['Alimentacion', 'Facturas', 'Trabajo', 'Movilidad', 'Otros'];
    if (categories.indexOf(item.category) === -1) { categories.push(item.category); }
    modal(editing ? 'Editar movimiento programado' : 'Programar movimiento', '<div class="fields"><div class="field"><label for="schedule-category">Categoria</label><select id="schedule-category">' + optionList(categories, item.category) + '</select></div><div class="field"><label for="schedule-subcategory">Subcategoria</label><input id="schedule-subcategory" required value="' + escapeValue(item.subcategory) + '" placeholder="Ej. Electricidad"></div><div class="field"><label for="schedule-type">Tipo</label><select id="schedule-type"><option value="expense"' + (item.type === 'expense' ? ' selected' : '') + '>Egreso</option><option value="income"' + (item.type === 'income' ? ' selected' : '') + '>Ingreso</option><option value="transfer"' + (item.type === 'transfer' ? ' selected' : '') + '>Transferencia</option></select></div><div class="field ' + (item.type === 'transfer' ? '' : 'hidden') + '" id="schedule-destination-field"><label for="schedule-destination">Cuenta de destino</label><select id="schedule-destination"><option value="">Selecciona una cuenta</option>' + destinations + '</select></div><div class="field"><label for="schedule-amount">Monto</label><input id="schedule-amount" min="1" required type="number" value="' + escapeValue(item.amount) + '" placeholder="0"></div><div class="field"><label for="schedule-date">Primera fecha</label><input id="schedule-date" required type="date" value="' + escapeValue(item.date || todayInputValue()) + '"></div><div class="field"><label for="schedule-recurrence">Repetir</label><select id="schedule-recurrence"><option value="none"' + (item.recurrence === 'none' ? ' selected' : '') + '>Una vez</option><option value="weekly"' + (item.recurrence === 'weekly' ? ' selected' : '') + '>Cada semana</option><option value="monthly"' + (item.recurrence === 'monthly' ? ' selected' : '') + '>Cada mes</option></select></div><div class="field full"><label for="schedule-payment">Tipo de pago</label><select id="schedule-payment">' + optionList(['Debito', 'Credito', 'Efectivo', 'Pix'], item.payment) + '</select></div><div class="field full"><label for="schedule-beneficiary">Beneficiario (opcional)</label><input id="schedule-beneficiary" value="' + escapeValue(item.beneficiary) + '" placeholder="Persona o entidad"></div><div class="field full"><label for="schedule-description">Descripcion (opcional)</label><textarea id="schedule-description" placeholder="Nota adicional">' + escapeValue(item.description) + '</textarea></div></div>', function (form) {
      var type = form.querySelector('#schedule-type');
      var destinationField = form.querySelector('#schedule-destination-field');
      var destinationSelect = form.querySelector('#schedule-destination');
      function updateDestination() { var transfer = type.value === 'transfer'; destinationField.classList.toggle('hidden', !transfer); destinationSelect.required = transfer; }
      type.addEventListener('change', updateDestination);
      updateDestination();
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var original = existing ? Object.assign({}, existing) : null;
        var schedule = existing || { id: id('schedule'), accountId: sourceAccount.id, active: true, appliedDates: [], skippedDates: [], occurrenceIds: {}, createdAt: Date.now() };
        schedule.type = type.value; schedule.amount = Number(form.querySelector('#schedule-amount').value); schedule.date = form.querySelector('#schedule-date').value; schedule.recurrence = form.querySelector('#schedule-recurrence').value; schedule.payment = form.querySelector('#schedule-payment').value; schedule.destinationId = schedule.type === 'transfer' ? destinationSelect.value : ''; schedule.category = schedule.type === 'transfer' ? 'Transferencia' : form.querySelector('#schedule-category').value; schedule.subcategory = form.querySelector('#schedule-subcategory').value; schedule.beneficiary = form.querySelector('#schedule-beneficiary').value; schedule.description = form.querySelector('#schedule-description').value;
        if (schedule.type === 'transfer') { var target = state.accounts.find(function (account) { return account.id === schedule.destinationId; }); if (target) { schedule.subcategory = target.nickname; } }
        var validation = finance ? finance.validateTransfer(schedule, state.accounts) : { valid: true };
        if (!validation.valid) { if (existing && original) { Object.assign(existing, original); } window.alert(validation.reason); return; }
        if (!existing) { state.scheduledTransactions.push(schedule); }
        refreshEnvironmentStats(); save(); closeModal(); renderTransactions();
      });
    });
  }
  function deleteScheduled(scheduleId) {
    state.scheduledTransactions = state.scheduledTransactions.filter(function (schedule) { return schedule.id !== scheduleId; });
    refreshEnvironmentStats(); save(); renderTransactions();
  }
  function applyScheduled(scheduleId) {
    var schedule = state.scheduledTransactions.find(function (item) { return item.id === scheduleId; });
    var next = schedule ? nextPendingOccurrence(schedule) : null;
    if (!schedule || !next) { return; }
    schedule.occurrenceIds = schedule.occurrenceIds || {};
    var occurrenceId = schedule.occurrenceIds[next.key] || id('occ');
    schedule.occurrenceIds[next.key] = occurrenceId;
    var transaction = { id: id('tx'), accountId: schedule.accountId, category: schedule.type === 'transfer' ? 'Transferencia' : schedule.category, subcategory: schedule.subcategory, type: schedule.type, payment: schedule.payment, amount: schedule.amount, date: next.key, occurredAt: next.date.getTime(), createdAt: Date.now(), destinationId: schedule.type === 'transfer' ? schedule.destinationId : '', scheduleOccurrenceId: occurrenceId, beneficiary: schedule.beneficiary, description: schedule.description };
    schedule.appliedDates = schedule.appliedDates || [];
    schedule.appliedDates.push(next.key);
    state.transactions.unshift(transaction);
    refreshEnvironmentStats(); save(); renderTransactions();
  }
  function skipScheduled(scheduleId) {
    var schedule = state.scheduledTransactions.find(function (item) { return item.id === scheduleId; });
    var next = schedule ? nextPendingOccurrence(schedule) : null;
    if (!schedule || !next) { return; }
    schedule.skippedDates = schedule.skippedDates || [];
    schedule.occurrenceIds = schedule.occurrenceIds || {};
    schedule.occurrenceIds[next.key] = schedule.occurrenceIds[next.key] || id('occ');
    schedule.skippedDates.push(next.key);
    refreshEnvironmentStats(); save(); renderTransactions();
  }
  function toggleScheduled(scheduleId) {
    var schedule = state.scheduledTransactions.find(function (item) { return item.id === scheduleId; });
    if (!schedule) { return; }
    schedule.active = schedule.active === false;
    refreshEnvironmentStats(); save(); renderTransactions();
  }

  function analysisEnvironmentId() {
    var candidate = state.analysis.environmentId || state.selectedEnvironment;
    if (candidate === 'all') { return 'all'; }
    return state.environments.some(function (item) { return item.id === candidate; }) ? candidate : (state.environments[0] ? state.environments[0].id : '');
  }
  function analysisAccounts() {
    var environmentId = analysisEnvironmentId();
    var accounts = state.accounts.filter(function (account) { return environmentId === 'all' || account.environmentId === environmentId; });
    if (state.analysis.scope === 'person') {
      var personId = state.analysis.personId || state.selectedPerson;
      if (!accounts.some(function (account) { return account.personId === personId; })) { personId = accounts[0] ? accounts[0].personId : ''; }
      return accounts.filter(function (account) { return account.personId === personId; });
    }
    if (state.analysis.scope === 'account') {
      var accountId = state.analysis.accountId || state.selectedAccount;
      if (!accounts.some(function (account) { return account.id === accountId; })) { accountId = accounts[0] ? accounts[0].id : ''; }
      return accounts.filter(function (account) { return account.id === accountId; });
    }
    return accounts;
  }
  function analysisRange() {
    return finance.periodRange(state.analysis.period, new Date(), state.analysis.customFrom, state.analysis.customTo);
  }
  function analysisTransferEffect(transaction, accountIds) {
    if (transaction.type !== 'transfer') { return { incoming: 0, outgoing: 0, internal: 0, total: 0 }; }
    var sourceInside = accountIds.has(transaction.accountId);
    var destinationInside = accountIds.has(transaction.destinationId);
    var value = finance.amount(transaction.amount);
    var result = {
      incoming: !sourceInside && destinationInside ? value : 0,
      outgoing: sourceInside && !destinationInside ? value : 0,
      internal: sourceInside && destinationInside ? value : 0
    };
    result.total = result.incoming + result.outgoing + result.internal;
    return result;
  }
  function analysisMetricValue(transaction, accountIds, metric) {
    var effect = finance.scopedEffect(transaction, accountIds);
    if (metric === 'income') { return effect.income; }
    if (metric === 'expense' || metric === 'budget') { return effect.expense; }
    if (metric === 'transfers') { return analysisTransferEffect(transaction, accountIds).total; }
    return effect.net;
  }
  function analysisGroupLabel(transaction, group, accountIds) {
    var source = state.accounts.find(function (item) { return item.id === transaction.accountId; });
    var destination = state.accounts.find(function (item) { return item.id === transaction.destinationId; });
    var account = source && accountIds.has(source.id) ? source : destination;
    if (group === 'account') { return account ? account.nickname : 'Cuenta eliminada'; }
    if (group === 'environment') {
      var environment = account ? state.environments.find(function (item) { return item.id === account.environmentId; }) : null;
      return environment ? environment.name : 'Sin ambiente';
    }
    if (group === 'person') {
      var person = account ? state.people.find(function (item) { return item.id === account.personId; }) : null;
      return person ? person.name : 'Sin persona';
    }
    if (group === 'beneficiary') { return transaction.beneficiary || 'Sin beneficiario'; }
    if (group === 'payment') { return labelFor(transaction.payment) || 'Sin método'; }
    return transaction.category || 'Sin categoría';
  }
  function analysisTransactionRelevant(transaction, accountIds) {
    return accountIds.has(transaction.accountId) || (transaction.type === 'transfer' && accountIds.has(transaction.destinationId));
  }
  function analysisBaseTransactions(accountIds, range) {
    return state.transactions.filter(function (transaction) {
      var time = finance.transactionTime(transaction);
      if (time < range.from || time > range.to || !analysisTransactionRelevant(transaction, accountIds)) { return false; }
      if (state.analysis.kind && state.analysis.kind !== 'all' && transaction.type !== state.analysis.kind) { return false; }
      if (state.analysis.category && state.analysis.category !== 'all' && transaction.category !== state.analysis.category) { return false; }
      return true;
    });
  }
  function analysisBreakdown(accountIds, range, transactions, metric, group) {
    var grouped = {};
    (transactions || analysisBaseTransactions(accountIds, range)).forEach(function (transaction) {
      var value = analysisMetricValue(transaction, accountIds, metric || state.analysis.metric);
      if (!value) { return; }
      var label = analysisGroupLabel(transaction, group || state.analysis.group, accountIds);
      grouped[label] = (grouped[label] || 0) + value;
    });
    return Object.keys(grouped).map(function (label) { return { label: label, value: grouped[label] }; }).sort(function (first, second) { return Math.abs(second.value) - Math.abs(first.value); });
  }
  function analysisTimelineLabel(bucket, interval) {
    var date = new Date(bucket.start);
    if (interval === 'quarter') { return 'T' + (Math.floor(date.getMonth() / 3) + 1) + ' ' + date.getFullYear(); }
    if (interval === 'month') { return date.toLocaleDateString('es-ES', { month: 'short', year: '2-digit' }).replace('.', ''); }
    if (interval === 'week') { return 'Sem ' + date.toLocaleDateString('es-ES', { day: '2-digit', month: 'short' }).replace('.', ''); }
    return date.toLocaleDateString('es-ES', { day: '2-digit', month: 'short' }).replace('.', '');
  }
  function analysisSeries(accountIds, range, transactions, metric) {
    var interval = state.analysis.interval === 'auto' ? finance.recommendedInterval(range) : state.analysis.interval;
    var selectedMetric = metric || state.analysis.metric;
    var sourceTransactions = selectedMetric === 'balance'
      ? state.transactions.filter(function (transaction) { return analysisTransactionRelevant(transaction, accountIds); })
      : transactions;
    var timeline = finance.buildTimeline(sourceTransactions, accountIds, range, interval);
    var running = analysisAccounts().reduce(function (total, account) { return total + Number(account.initial || 0); }, 0);
    if (selectedMetric === 'balance') {
      state.transactions.forEach(function (transaction) {
        if (finance.transactionTime(transaction) < range.from) { running += finance.scopedEffect(transaction, accountIds).net; }
      });
    }
    return timeline.map(function (bucket) {
      var value;
      if (selectedMetric === 'income') { value = bucket.income; }
      else if (selectedMetric === 'expense') { value = bucket.expense; }
      else if (selectedMetric === 'transfers') { value = bucket.transferIn + bucket.transferOut + bucket.transferInternal; }
      else if (selectedMetric === 'balance') { running += bucket.net; value = running; }
      else { value = bucket.net; }
      return { label: analysisTimelineLabel(bucket, interval), value: value, start: bucket.start, end: bucket.end, count: bucket.count };
    });
  }
  function analysisTransactions(accountIds, range) {
    var selectedFrom = state.analysis.heatmapFrom ? new Date(state.analysis.heatmapFrom + 'T00:00:00').getTime() : 0;
    var selectedTo = state.analysis.heatmapTo ? new Date(state.analysis.heatmapTo + 'T23:59:59').getTime() : 0;
    return analysisBaseTransactions(accountIds, range).filter(function (transaction) {
      var time = finance.transactionTime(transaction);
      if (state.analysis.selectedGroup && analysisGroupLabel(transaction, state.analysis.group, accountIds) !== state.analysis.selectedGroup) { return false; }
      if (selectedFrom && (time < selectedFrom || time > selectedTo)) { return false; }
      return analysisMetricValue(transaction, accountIds, state.analysis.metric) !== 0;
    }).sort(function (first, second) { return finance.transactionTime(second) - finance.transactionTime(first); });
  }
  function comparisonChange(current, previous) {
    if (!previous) { return null; }
    return ((current - previous) / Math.abs(previous)) * 100;
  }
  function comparisonText(current, previous) {
    if (!state.analysis.compare) { return 'Comparación desactivada'; }
    var change = comparisonChange(current, previous);
    if (change == null) { return current ? 'Sin base comparable' : 'Sin actividad'; }
    return (change >= 0 ? '+' : '') + change.toLocaleString('es-ES', { maximumFractionDigits: 1 }) + '% vs. periodo anterior';
  }
  function comparisonTone(current, previous, inverse) {
    var change = comparisonChange(current, previous);
    if (change == null || change === 0) { return 'neutral'; }
    var improving = inverse ? change < 0 : change > 0;
    return improving ? 'good' : 'bad';
  }
  function analysisTransferSummary(transactions, accountIds) {
    return transactions.reduce(function (total, transaction) {
      var effect = analysisTransferEffect(transaction, accountIds);
      total.incoming += effect.incoming;
      total.outgoing += effect.outgoing;
      total.internal += effect.internal;
      total.total += effect.total;
      return total;
    }, { incoming: 0, outgoing: 0, internal: 0, total: 0 });
  }
  function analysisPeriodLabel() {
    return {
      'current-month': 'Mes actual',
      'previous-month': 'Mes pasado',
      quarter: 'Trimestre',
      semester: 'Semestre',
      year: 'Año',
      custom: 'Periodo personalizado'
    }[state.analysis.period] || 'Mes actual';
  }
  function analysisRangeLabel(range) {
    var options = { day: '2-digit', month: 'short', year: 'numeric' };
    return new Date(range.from).toLocaleDateString('es-ES', options).replace('.', '') + ' — ' + new Date(range.to).toLocaleDateString('es-ES', options).replace('.', '');
  }
  function analysisHeatmap(accountIds, range, transactions) {
    var days = Math.max(1, Math.round((range.to - range.from) / 86400000));
    var interval = days > 150 ? 'week' : 'day';
    var timeline = finance.buildTimeline(transactions, accountIds, range, interval);
    var maximum = timeline.reduce(function (value, bucket) { return Math.max(value, bucket.expense); }, 0);
    return {
      interval: interval,
      cells: timeline.map(function (bucket) {
        return {
          from: dateKey(new Date(bucket.start)),
          to: dateKey(new Date(bucket.end)),
          label: analysisTimelineLabel(bucket, interval),
          value: bucket.expense,
          level: maximum ? Math.max(0, Math.min(4, Math.ceil(bucket.expense / maximum * 4))) : 0
        };
      })
    };
  }
  function budgetRows(accountIds, range) {
    var environmentIds = new Set(analysisAccounts().map(function (account) { return account.environmentId; }));
    var firstDate = new Date(range.from);
    var lastDate = new Date(range.to);
    var months = Math.max(1, (lastDate.getFullYear() - firstDate.getFullYear()) * 12 + lastDate.getMonth() - firstDate.getMonth() + 1);
    var years = Math.max(1, lastDate.getFullYear() - firstDate.getFullYear() + 1);
    return state.budgets.filter(function (budget) { return environmentIds.has(budget.environmentId); }).map(function (budget) {
      var spent = state.transactions.reduce(function (total, transaction) {
        var time = finance.transactionTime(transaction);
        if (time < range.from || time > range.to || transaction.category !== budget.category) { return total; }
        return total + finance.scopedEffect(transaction, accountIds).expense;
      }, 0);
      var limit = Number(budget.amount || 0) * (budget.periodKind === 'annual' ? years : months);
      return { budget: budget, spent: spent, limit: limit, percent: limit ? Math.round(spent / limit * 100) : 0 };
    }).sort(function (first, second) { return second.percent - first.percent; });
  }
  function analysisExportData() {
    var environment = selectedEnvironment();
    var accounts = analysisAccounts();
    var accountIds = new Set(accounts.map(function (account) { return account.id; }));
    var range = analysisRange();
    var filteredTransactions = analysisBaseTransactions(accountIds, range);
    var summary = finance.summarize(filteredTransactions, accountIds, range);
    var rows = analysisTransactions(accountIds, range).map(function (transaction) {
      var source = state.accounts.find(function (account) { return account.id === transaction.accountId; });
      var destination = state.accounts.find(function (account) { return account.id === transaction.destinationId; });
      return {
        date: transaction.date,
        type: transaction.type,
        account: source ? source.nickname : '',
        destination: destination ? destination.nickname : '',
        category: transaction.category || '',
        subcategory: transaction.subcategory || '',
        beneficiary: transaction.beneficiary || '',
        payment: labelFor(transaction.payment),
        description: transaction.description || '',
        amount: analysisMetricValue(transaction, accountIds, state.analysis.metric)
      };
    });
    return { environment: environment, range: range, summary: summary, rows: rows };
  }
  function downloadBlob(filename, content, type) {
    var url = URL.createObjectURL(new Blob([content], { type: type }));
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function csvCell(value) {
    return '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"';
  }
  function exportAnalysisCsv() {
    var report = analysisExportData();
    var headers = ['Fecha', 'Tipo', 'Cuenta', 'Destino', 'Categoría', 'Subcategoría', 'Beneficiario', 'Forma de pago', 'Descripción', 'Valor'];
    var lines = [headers.map(csvCell).join(',')];
    report.rows.forEach(function (row) {
      lines.push([row.date, row.type, row.account, row.destination, row.category, row.subcategory, row.beneficiary, row.payment, row.description, row.amount.toFixed(2)].map(csvCell).join(','));
    });
    downloadBlob('cuanta-' + dateKey(new Date()) + '.csv', '\ufeff' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  }
  function exportAnalysisPdf() {
    if (!window.jspdf || !window.jspdf.jsPDF) {
      window.alert('El generador PDF todavía no está disponible. Intenta de nuevo en unos segundos.');
      return;
    }
    var report = analysisExportData();
    var doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' });
    var environmentName = report.environment ? report.environment.name : 'Cuanta';
    doc.setFillColor(15, 23, 36);
    doc.rect(0, 0, 210, 34, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(18);
    doc.text('CUANTA · INFORME FINANCIERO', 14, 15);
    doc.setFontSize(10);
    doc.text(environmentName + ' · ' + dateKey(new Date(report.range.from)) + ' a ' + dateKey(new Date(report.range.to)), 14, 24);
    doc.setTextColor(15, 23, 36);
    doc.setFontSize(11);
    doc.text('Ingresos', 14, 45);
    doc.text('Gastos', 65, 45);
    doc.text('Flujo neto', 116, 45);
    doc.text('Movimientos', 167, 45);
    doc.setFontSize(13);
    doc.text(money(report.summary.income), 14, 53);
    doc.text(money(report.summary.expense), 65, 53);
    doc.text(money(report.summary.net), 116, 53);
    doc.text(String(report.summary.count), 167, 53);
    var canvas = document.getElementById('analysis-chart');
    var y = 62;
    if (canvas && canvas.width && canvas.height) {
      try {
        doc.addImage(canvas.toDataURL('image/png'), 'PNG', 14, y, 182, 68);
        y += 76;
      } catch (error) {
        y += 4;
      }
    }
    doc.setFontSize(12);
    doc.text('Detalle de movimientos', 14, y);
    y += 8;
    doc.setFontSize(8);
    report.rows.slice(0, 80).forEach(function (row) {
      if (y > 282) { doc.addPage(); y = 18; }
      var description = [row.category, row.subcategory || row.beneficiary, row.account].filter(Boolean).join(' · ');
      doc.text(row.date, 14, y);
      doc.text(doc.splitTextToSize(description, 112)[0] || '', 38, y);
      doc.text(money(row.amount), 196, y, { align: 'right' });
      doc.setDrawColor(229, 231, 235);
      doc.line(14, y + 2, 196, y + 2);
      y += 7;
    });
    doc.save('cuanta-' + dateKey(new Date()) + '.pdf');
  }
  function notificationSnapshot() {
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var soon = new Date(today);
    soon.setDate(soon.getDate() + 3);
    var schedules = state.scheduledTransactions.filter(function (schedule) {
      var next = nextPendingOccurrence(schedule);
      return schedule.active !== false && next && next.date >= today && next.date <= soon;
    });
    var environment = selectedEnvironment();
    var accounts = environment ? state.accounts.filter(function (account) { return account.environmentId === environment.id; }) : state.accounts;
    var accountIds = new Set(accounts.map(function (account) { return account.id; }));
    var month = finance.periodRange('current-month', new Date());
    var budgets = budgetRows(accountIds, month).filter(function (item) { return item.percent >= 100; });
    return { schedules: schedules, budgets: budgets };
  }
  function maybeNotify() {
    if (!state.notifications.enabled || !('Notification' in window) || Notification.permission !== 'granted') { return; }
    var snapshot = notificationSnapshot();
    var today = dateKey(new Date());
    if (state.notifications.dueSchedules && snapshot.schedules.length && state.notifications.lastShown.schedules !== today) {
      new Notification('Cuanta · Próximos movimientos', { body: snapshot.schedules.length + ' movimiento(s) programado(s) vencen en los próximos 3 días.' });
      state.notifications.lastShown.schedules = today;
    }
    if (state.notifications.budgetAlerts && snapshot.budgets.length && state.notifications.lastShown.budgets !== today) {
      new Notification('Cuanta · Presupuesto', { body: snapshot.budgets.length + ' presupuesto(s) alcanzaron o superaron su límite.' });
      state.notifications.lastShown.budgets = today;
    }
    localStorage.setItem(activeStorageKey(), JSON.stringify(state));
  }
  function openNotificationsModal() {
    var settings = state.notifications;
    var permission = 'Notification' in window ? Notification.permission : 'unsupported';
    var permissionText = permission === 'granted' ? 'Permitidas por este dispositivo' : (permission === 'denied' ? 'Bloqueadas en la configuración del navegador' : 'Pendientes de autorización');
    modal('Alertas y recordatorios', '<div class="fields"><div class="field full notification-status"><strong>Notificaciones del dispositivo</strong><span>' + escapeHtml(permissionText) + '</span></div><label class="check-field full"><input id="notifications-enabled" type="checkbox"' + (settings.enabled ? ' checked' : '') + '> <span>Activar alertas de Cuanta</span></label><label class="check-field full"><input id="notifications-schedules" type="checkbox"' + (settings.dueSchedules ? ' checked' : '') + '> <span>Avisarme de movimientos programados próximos</span></label><label class="check-field full"><input id="notifications-budgets" type="checkbox"' + (settings.budgetAlerts ? ' checked' : '') + '> <span>Avisarme cuando un presupuesto llegue al límite</span></label><p class="field-hint full">Las alertas del dispositivo aparecen mientras Cuanta está abierta. Tus preferencias se sincronizan con tu cuenta.</p></div>', function (form) {
      form.addEventListener('submit', async function (event) {
        event.preventDefault();
        var enabled = form.querySelector('#notifications-enabled').checked;
        if (enabled && 'Notification' in window && Notification.permission === 'default') {
          var result = await Notification.requestPermission();
          if (result !== 'granted') { enabled = false; }
        }
        state.notifications.enabled = enabled;
        state.notifications.dueSchedules = form.querySelector('#notifications-schedules').checked;
        state.notifications.budgetAlerts = form.querySelector('#notifications-budgets').checked;
        save();
        closeModal();
        maybeNotify();
      });
    });
  }
  function renderAnalysisChart(accountIds, range, breakdown) {
    if (analysisChart) { analysisChart.destroy(); analysisChart = null; }
    var canvas = document.getElementById('analysis-chart');
    if (!canvas || !window.Chart) { return; }
    var requested = state.analysis.chart;
    var chartType = requested === 'auto' ? (state.analysis.metric === 'balance' || state.analysis.metric === 'net' ? 'line' : 'doughnut') : requested;
    var source = chartType === 'line' ? analysisSeries(accountIds, range) : breakdown.slice(0, 10);
    var labels = source.map(function (item) { return item.label; });
    var colors = ['#7248e8', '#2a9d8f', '#ee6c4d', '#e9c46a', '#4b7bec', '#9b5de5', '#00b4d8', '#f15bb5', '#43aa8b', '#f8961e'];
    analysisChart = new window.Chart(canvas, {
      type: chartType,
      data: { labels: labels, datasets: [{ label: 'Valor', data: source.map(function (item) { return item.value; }), borderColor: '#7248e8', backgroundColor: chartType === 'line' ? 'rgba(114,72,232,.14)' : colors, fill: chartType === 'line', tension: 0.3, borderWidth: 2 }] },
      options: { responsive: true, maintainAspectRatio: false, interaction: { intersect: false, mode: 'index' }, plugins: { legend: { display: chartType === 'doughnut', position: 'bottom' }, tooltip: { callbacks: { label: function (context) { return context.label + ': ' + money(context.raw); } } } }, scales: chartType === 'doughnut' ? {} : { y: { beginAtZero: state.analysis.metric !== 'balance', ticks: { callback: function (value) { return money(value); } } } }, onClick: function (event, elements) { if (!elements.length || chartType === 'line') { return; } state.analysis.selectedGroup = labels[elements[0].index]; save(); renderAnalysis(); } }
    });
  }
  function renderAnalysisLegacy() {
    var environment = selectedEnvironment();
    if (!environment) { view = 'environments'; render(); return; }
    var accounts = analysisAccounts();
    var accountIds = new Set(accounts.map(function (account) { return account.id; }));
    var range = analysisRange();
    var priorRange = finance.previousRange(range);
    var summary = finance.summarize(state.transactions, accountIds, range);
    var prior = finance.summarize(state.transactions, accountIds, priorRange);
    var breakdown = analysisBreakdown(accountIds, range);
    var rows = analysisTransactions(accountIds, range);
    var budgets = budgetRows(accountIds, range);
    var personOptions = state.people.filter(function (person) { return person.environmentId === environment.id; }).map(function (person) { return '<option value="' + escapeValue(person.id) + '"' + ((state.analysis.personId || state.selectedPerson) === person.id ? ' selected' : '') + '>' + escapeHtml(person.name) + '</option>'; }).join('');
    var accountOptions = state.accounts.filter(function (account) { return account.environmentId === environment.id; }).map(function (account) { return '<option value="' + escapeValue(account.id) + '"' + ((state.analysis.accountId || state.selectedAccount) === account.id ? ' selected' : '') + '>' + escapeHtml(account.nickname) + '</option>'; }).join('');
    var saved = state.savedViews.map(function (item) { return '<button class="saved-view" type="button" data-apply-view="' + escapeHtml(item.id) + '">' + escapeHtml(item.name) + '</button>'; }).join('');
    var budgetContent = budgets.length ? budgets.map(function (item) { return '<article class="budget-row"><div><strong>' + escapeHtml(item.budget.category) + '</strong><small>' + money(item.spent) + ' de ' + money(item.budget.amount) + '</small></div><div class="budget-progress"><span style="width:' + Math.min(100, item.percent) + '%"></span></div><strong class="' + (item.percent > 100 ? 'negative-text' : '') + '">' + item.percent + '%</strong><button class="edit-transaction" type="button" data-edit-budget="' + escapeHtml(item.budget.id) + '">Editar</button></article>'; }).join('') : '<p class="empty-inline">Aún no definiste presupuestos para este ambiente.</p>';
    var detailRows = rows.slice(0, 50).map(function (transaction) { var value = analysisMetricValue(transaction, accountIds, state.analysis.metric); return '<article class="analysis-detail-row"><div><strong>' + escapeHtml(transaction.category) + '</strong><small>' + escapeHtml(transaction.subcategory || transaction.beneficiary || labelFor(transaction.payment)) + '</small></div><span>' + escapeHtml(transaction.date) + '</span><strong class="' + (value < 0 ? 'negative-text' : '') + '">' + (value > 0 ? '+' : '') + money(value) + '</strong><button class="edit-transaction" type="button" data-edit-transaction="' + escapeHtml(transaction.id) + '">Editar</button></article>'; }).join('') || '<p class="empty-inline">No hay movimientos para esta combinación de filtros.</p>';
    var breakdownRows = breakdown.slice(0, 8).map(function (item) { return '<button class="breakdown-row' + (state.analysis.selectedGroup === item.label ? ' active' : '') + '" type="button" data-analysis-group="' + escapeHtml(item.label) + '"><span>' + escapeHtml(item.label) + '</span><strong>' + money(item.value) + '</strong></button>'; }).join('') || '<p class="empty-inline">No hay datos agrupados en este periodo.</p>';
    var customFields = state.analysis.period === 'custom' ? '<div class="filter"><label for="analysis-from">Desde</label><input id="analysis-from" type="date" value="' + escapeValue(state.analysis.customFrom || todayInputValue()) + '"></div><div class="filter"><label for="analysis-to">Hasta</label><input id="analysis-to" type="date" value="' + escapeValue(state.analysis.customTo || todayInputValue()) + '"></div>' : '';
    var selectedChip = state.analysis.selectedGroup ? '<button class="filter-chip" type="button" data-action="clear-analysis-group">' + escapeHtml(state.analysis.selectedGroup) + ' ×</button>' : '';
    app.innerHTML = header('ANÁLISIS') + '<section class="view analysis-view"><p class="breadcrumb"><button data-view="environments">Ambientes</button><span class="breadcrumb-separator">/</span><strong>' + escapeHtml(environment.name) + ' · Análisis</strong></p><div class="heading-row"><div class="heading-copy"><span class="eyebrow">Centro de decisiones</span><h1>Entiende qué está moviendo tu dinero</h1><p class="lead">Cambia periodo, alcance, métrica y agrupación. Las transferencias internas nunca inflan ingresos ni gastos.</p></div><div class="heading-actions"><button class="ghost" type="button" data-action="add-budget">+ Presupuesto</button><button class="action" type="button" data-action="save-analysis-view">Guardar vista</button></div></div><div class="saved-views">' + saved + selectedChip + '</div><section class="analysis-filters"><div class="filter"><label for="analysis-period">Periodo</label><select id="analysis-period"><option value="current-month"' + (state.analysis.period === 'current-month' ? ' selected' : '') + '>Mes actual</option><option value="previous-month"' + (state.analysis.period === 'previous-month' ? ' selected' : '') + '>Mes pasado</option><option value="quarter"' + (state.analysis.period === 'quarter' ? ' selected' : '') + '>Trimestre</option><option value="semester"' + (state.analysis.period === 'semester' ? ' selected' : '') + '>Semestre</option><option value="year"' + (state.analysis.period === 'year' ? ' selected' : '') + '>Año</option><option value="custom"' + (state.analysis.period === 'custom' ? ' selected' : '') + '>Personalizado</option></select></div>' + customFields + '<div class="filter"><label for="analysis-scope">Alcance</label><select id="analysis-scope"><option value="environment"' + (state.analysis.scope === 'environment' ? ' selected' : '') + '>Ambiente</option><option value="person"' + (state.analysis.scope === 'person' ? ' selected' : '') + '>Persona</option><option value="account"' + (state.analysis.scope === 'account' ? ' selected' : '') + '>Cuenta</option></select></div>' + (state.analysis.scope === 'person' ? '<div class="filter"><label for="analysis-person">Persona</label><select id="analysis-person">' + personOptions + '</select></div>' : '') + (state.analysis.scope === 'account' ? '<div class="filter"><label for="analysis-account">Cuenta</label><select id="analysis-account">' + accountOptions + '</select></div>' : '') + '<div class="filter"><label for="analysis-metric">Métrica</label><select id="analysis-metric"><option value="expense"' + (state.analysis.metric === 'expense' ? ' selected' : '') + '>Gastos</option><option value="income"' + (state.analysis.metric === 'income' ? ' selected' : '') + '>Ingresos</option><option value="net"' + (state.analysis.metric === 'net' ? ' selected' : '') + '>Flujo neto</option><option value="balance"' + (state.analysis.metric === 'balance' ? ' selected' : '') + '>Saldo</option><option value="transfers"' + (state.analysis.metric === 'transfers' ? ' selected' : '') + '>Transferencias externas al alcance</option></select></div><div class="filter"><label for="analysis-grouping">Agrupar</label><select id="analysis-grouping"><option value="category"' + (state.analysis.group === 'category' ? ' selected' : '') + '>Categoría</option><option value="account"' + (state.analysis.group === 'account' ? ' selected' : '') + '>Cuenta</option><option value="person"' + (state.analysis.group === 'person' ? ' selected' : '') + '>Persona</option><option value="beneficiary"' + (state.analysis.group === 'beneficiary' ? ' selected' : '') + '>Beneficiario</option><option value="payment"' + (state.analysis.group === 'payment' ? ' selected' : '') + '>Forma de pago</option></select></div><div class="filter"><label for="analysis-interval">Intervalo</label><select id="analysis-interval"><option value="auto"' + (state.analysis.interval === 'auto' ? ' selected' : '') + '>Automático</option><option value="day"' + (state.analysis.interval === 'day' ? ' selected' : '') + '>Día</option><option value="week"' + (state.analysis.interval === 'week' ? ' selected' : '') + '>Semana</option><option value="month"' + (state.analysis.interval === 'month' ? ' selected' : '') + '>Mes</option><option value="quarter"' + (state.analysis.interval === 'quarter' ? ' selected' : '') + '>Trimestre</option></select></div><div class="filter"><label for="analysis-chart-type">Gráfico</label><select id="analysis-chart-type"><option value="auto"' + (state.analysis.chart === 'auto' ? ' selected' : '') + '>Recomendado</option><option value="bar"' + (state.analysis.chart === 'bar' ? ' selected' : '') + '>Barras</option><option value="line"' + (state.analysis.chart === 'line' ? ' selected' : '') + '>Línea</option><option value="doughnut"' + (state.analysis.chart === 'doughnut' ? ' selected' : '') + '>Pastel</option></select></div></section><div class="analysis-kpis"><article class="stat positive"><span class="stat-label">Ingresos</span><strong class="stat-value">' + money(summary.income) + '</strong><span class="stat-context">' + comparisonText(summary.income, prior.income) + '</span></article><article class="stat attention"><span class="stat-label">Gastos</span><strong class="stat-value">' + money(summary.expense) + '</strong><span class="stat-context">' + comparisonText(summary.expense, prior.expense) + '</span></article><article class="stat"><span class="stat-label">Flujo neto</span><strong class="stat-value">' + (summary.net >= 0 ? '+' : '') + money(summary.net) + '</strong><span class="stat-context">' + summary.count + ' movimientos en el alcance</span></article><article class="stat"><span class="stat-label">Transferencias</span><strong class="stat-value">' + money(summary.transferIn) + ' / ' + money(summary.transferOut) + '</strong><span class="stat-context">Entradas / salidas del alcance</span></article></div><div class="analysis-grid"><section class="analysis-card chart-card"><div class="section-heading"><div class="section-heading-copy"><h2>Visualización</h2><p>Haz clic en una porción o barra para ver su detalle.</p></div></div><div class="chart-stage"><canvas id="analysis-chart"></canvas></div></section><section class="analysis-card breakdown-card"><div class="section-heading-copy"><h2>Desglose</h2><p>Principales grupos por valor.</p></div><div class="breakdown-list">' + breakdownRows + '</div></section></div><section class="analysis-card"><div class="section-heading"><div class="section-heading-copy"><h2>Presupuestos</h2><p>Avance por categoría dentro del periodo visible.</p></div><button class="ghost" type="button" data-action="add-budget">+ Definir</button></div><div class="budget-list">' + budgetContent + '</div></section><section class="analysis-card"><div class="section-heading-copy"><h2>Detalle auditable</h2><p>Los movimientos detrás de la visualización actual.</p></div><div class="analysis-detail">' + detailRows + '</div></section></section>' + closeApp();
    var analysisActions = app.querySelector('.analysis-view .heading-actions');
    if (analysisActions) {
      analysisActions.insertAdjacentHTML('afterbegin', '<button class="ghost" type="button" data-action="export-analysis-csv">Exportar CSV</button><button class="ghost" type="button" data-action="export-analysis-pdf">Descargar PDF</button>');
    }
    window.requestAnimationFrame(function () { renderAnalysisChart(accountIds, range, breakdown); });
  }
  function analysisMetricLabel(metric) {
    return { expense: 'Gastos', income: 'Ingresos', net: 'Flujo neto', balance: 'Saldo', transfers: 'Transferencias' }[metric] || 'Gastos';
  }
  function analysisGroupName(group) {
    return { category: 'categoría', account: 'cuenta', person: 'persona', environment: 'ambiente', beneficiary: 'beneficiario', payment: 'forma de pago' }[group] || 'categoría';
  }
  function analysisDelta(current, previous, inverse) {
    var tone = comparisonTone(current, previous, inverse);
    return '<span class="analysis-delta ' + tone + '">' + escapeHtml(comparisonText(current, previous)) + '</span>';
  }
  function renderAnalysisCharts(accountIds, range, priorRange, breakdown, transactions, priorTransactions) {
    if (analysisChart) { analysisChart.destroy(); analysisChart = null; }
    if (analysisCompositionChart) { analysisCompositionChart.destroy(); analysisCompositionChart = null; }
    if (!window.Chart) { return; }

    var styles = window.getComputedStyle(document.body);
    var blue = styles.getPropertyValue('--blue').trim() || '#1768d5';
    var green = styles.getPropertyValue('--green').trim() || '#147b60';
    var amber = styles.getPropertyValue('--amber').trim() || '#9c690d';
    var red = styles.getPropertyValue('--red').trim() || '#b64258';
    var muted = styles.getPropertyValue('--muted').trim() || '#66758c';
    var line = styles.getPropertyValue('--line').trim() || '#d8e0eb';
    var palette = [blue, green, amber, red, '#66758c'];
    var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var series = analysisSeries(accountIds, range, transactions, state.analysis.metric);
    var priorSeries = analysisSeries(accountIds, priorRange, priorTransactions, state.analysis.metric);
    var canvas = document.getElementById('analysis-trend-chart');
    var metricColors = { income: green, expense: amber, net: blue, balance: blue, transfers: muted };
    var metricColor = metricColors[state.analysis.metric] || blue;
    var requestedType = ['line', 'bar', 'area'].indexOf(state.analysis.chart) !== -1 ? state.analysis.chart : 'line';
    var chartType = requestedType === 'area' ? 'line' : requestedType;
    var fill = requestedType === 'area';
    var datasets = [{
      label: analysisMetricLabel(state.analysis.metric) + ' · periodo actual',
      data: series.map(function (item) { return item.value; }),
      borderColor: metricColor,
      backgroundColor: chartType === 'bar' ? metricColor : colorWithAlpha(metricColor, fill ? .2 : .08),
      fill: fill,
      tension: .28,
      pointRadius: series.length > 45 ? 0 : 3,
      pointHoverRadius: 5,
      borderWidth: 2
    }];
    if (state.analysis.compare) {
      datasets.push({
        label: 'Periodo anterior',
        data: series.map(function (item, index) { return priorSeries[index] ? priorSeries[index].value : null; }),
        borderColor: muted,
        backgroundColor: colorWithAlpha(muted, .1),
        borderDash: chartType === 'line' ? [6, 5] : [],
        fill: false,
        tension: .28,
        pointRadius: 0,
        borderWidth: 1.5
      });
    }
    if (canvas) {
      analysisChart = new window.Chart(canvas, {
        type: chartType,
        data: { labels: series.map(function (item) { return item.label; }), datasets: datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: { duration: reduceMotion ? 0 : 420 },
          interaction: { intersect: false, mode: 'index' },
          plugins: {
            legend: { display: state.analysis.compare, position: 'bottom', labels: { color: muted, usePointStyle: true, boxWidth: 7, boxHeight: 7 } },
            tooltip: {
              callbacks: {
                label: function (context) { return context.dataset.label + ': ' + money(context.raw); },
                afterBody: function (contexts) {
                  var item = contexts.length ? series[contexts[0].dataIndex] : null;
                  return item ? item.count + ' movimiento(s) en el intervalo' : '';
                }
              }
            }
          },
          scales: {
            x: { grid: { display: false }, ticks: { color: muted, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 } },
            y: { beginAtZero: state.analysis.metric !== 'balance' && state.analysis.metric !== 'net', grid: { color: line }, ticks: { color: muted, callback: function (value) { return money(value); } } }
          },
          onHover: function (event, elements) { if (event.native && event.native.target) { event.native.target.style.cursor = elements.length ? 'pointer' : 'default'; } },
          onClick: function (event, elements) {
            if (!elements.length) { return; }
            var selected = series[elements[0].index];
            if (!selected) { return; }
            state.analysis.heatmapFrom = dateKey(new Date(selected.start));
            state.analysis.heatmapTo = dateKey(new Date(selected.end));
            save();
            renderAnalysis();
          }
        }
      });
    }

    var compositionCanvas = document.getElementById('analysis-composition-chart');
    var composition = breakdown.slice(0, 8);
    if (!compositionCanvas || !composition.length) { return; }
    var compositionType = state.analysis.compositionChart === 'bar' ? 'bar' : 'doughnut';
    analysisCompositionChart = new window.Chart(compositionCanvas, {
      type: compositionType,
      data: {
        labels: composition.map(function (item) { return item.label; }),
        datasets: [{
          label: analysisMetricLabel(state.analysis.metric),
          data: composition.map(function (item) { return Math.abs(item.value); }),
          backgroundColor: composition.map(function (item, index) { return colorWithAlpha(palette[index % palette.length], compositionType === 'bar' ? .82 : .9); }),
          borderColor: composition.map(function (item, index) { return palette[index % palette.length]; }),
          borderWidth: 1.4,
          borderRadius: compositionType === 'bar' ? 7 : 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        indexAxis: compositionType === 'bar' ? 'y' : 'x',
        cutout: compositionType === 'doughnut' ? '68%' : undefined,
        animation: { duration: reduceMotion ? 0 : 420 },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: function (context) { return context.label + ': ' + money(composition[context.dataIndex].value); } } }
        },
        scales: compositionType === 'bar' ? {
          x: { beginAtZero: true, grid: { color: line }, ticks: { color: muted, callback: function (value) { return money(value); } } },
          y: { grid: { display: false }, ticks: { color: muted } }
        } : {},
        onHover: function (event, elements) { if (event.native && event.native.target) { event.native.target.style.cursor = elements.length ? 'pointer' : 'default'; } },
        onClick: function (event, elements) {
          if (!elements.length) { return; }
          state.analysis.selectedGroup = composition[elements[0].index].label;
          save();
          renderAnalysis();
        }
      }
    });
  }
  function colorWithAlpha(color, alpha) {
    if (/^#[0-9a-f]{6}$/i.test(color)) {
      return 'rgba(' + parseInt(color.slice(1, 3), 16) + ',' + parseInt(color.slice(3, 5), 16) + ',' + parseInt(color.slice(5, 7), 16) + ',' + alpha + ')';
    }
    return color;
  }
  function renderAnalysis() {
    var fallbackEnvironment = selectedEnvironment() || state.environments[0];
    if (!fallbackEnvironment) { view = 'environments'; render(); return; }

    var accounts = analysisAccounts();
    var accountIds = new Set(accounts.map(function (account) { return account.id; }));
    var range = analysisRange();
    var priorRange = finance.previousRange(range);
    var transactions = analysisBaseTransactions(accountIds, range);
    var priorTransactions = analysisBaseTransactions(accountIds, priorRange);
    var summary = finance.summarize(transactions, accountIds, range);
    var prior = finance.summarize(priorTransactions, accountIds, priorRange);
    var transferSummary = analysisTransferSummary(transactions, accountIds);
    var priorTransfers = analysisTransferSummary(priorTransactions, accountIds);
    var breakdown = analysisBreakdown(accountIds, range, transactions);
    var expenseBreakdown = analysisBreakdown(accountIds, range, transactions, 'expense', 'category');
    var rows = analysisTransactions(accountIds, range);
    var budgets = budgetRows(accountIds, range);
    var anomalies = finance.detectExpenseAnomalies(transactions, accountIds, range);
    var heatmap = analysisHeatmap(accountIds, range, transactions);
    var environmentId = analysisEnvironmentId();
    var environment = state.environments.find(function (item) { return item.id === environmentId; });
    var scopeLabel = environmentId === 'all' ? 'Todos los ambientes' : (environment ? environment.name : fallbackEnvironment.name);
    var savingsRate = summary.income ? summary.net / summary.income * 100 : 0;

    var relevantPeople = state.people.filter(function (person) { return environmentId === 'all' || person.environmentId === environmentId; });
    var relevantAccounts = state.accounts.filter(function (account) { return environmentId === 'all' || account.environmentId === environmentId; });
    var currentPersonId = state.analysis.personId || state.selectedPerson || (relevantPeople[0] && relevantPeople[0].id) || '';
    var currentAccountId = state.analysis.accountId || state.selectedAccount || (relevantAccounts[0] && relevantAccounts[0].id) || '';
    var environmentOptions = '<option value="all"' + (environmentId === 'all' ? ' selected' : '') + '>Todos los ambientes</option>' + state.environments.map(function (item) {
      return '<option value="' + escapeValue(item.id) + '"' + (environmentId === item.id ? ' selected' : '') + '>' + escapeHtml(item.name) + '</option>';
    }).join('');
    var personOptions = relevantPeople.map(function (person) {
      return '<option value="' + escapeValue(person.id) + '"' + (currentPersonId === person.id ? ' selected' : '') + '>' + escapeHtml(person.name) + '</option>';
    }).join('');
    var accountOptions = relevantAccounts.map(function (account) {
      return '<option value="' + escapeValue(account.id) + '"' + (currentAccountId === account.id ? ' selected' : '') + '>' + escapeHtml(account.nickname) + '</option>';
    }).join('');
    var categoryValues = Array.from(new Set(state.transactions.filter(function (transaction) {
      return analysisTransactionRelevant(transaction, new Set(relevantAccounts.map(function (account) { return account.id; })));
    }).map(function (transaction) { return transaction.category || 'Sin categoría'; }))).sort();
    var categoryOptions = '<option value="all">Todas</option>' + categoryValues.map(function (category) {
      return '<option value="' + escapeValue(category) + '"' + (state.analysis.category === category ? ' selected' : '') + '>' + escapeHtml(category) + '</option>';
    }).join('');
    var saved = state.savedViews.map(function (item) {
      return '<span class="saved-view-wrap"><button class="saved-view" type="button" data-apply-view="' + escapeValue(item.id) + '">' + escapeHtml(item.name) + '</button><button class="saved-view-delete" type="button" data-delete-view="' + escapeValue(item.id) + '" aria-label="Eliminar vista ' + escapeValue(item.name) + '">×</button></span>';
    }).join('');
    var periodButtons = [
      ['current-month', 'Mes actual'],
      ['previous-month', 'Mes pasado'],
      ['quarter', 'Trimestre'],
      ['semester', 'Semestre'],
      ['year', 'Año'],
      ['custom', 'Personalizado']
    ].map(function (item) {
      return '<button type="button" data-analysis-period="' + item[0] + '" class="' + (state.analysis.period === item[0] ? 'active' : '') + '" aria-pressed="' + (state.analysis.period === item[0]) + '">' + item[1] + '</button>';
    }).join('');
    var customFields = state.analysis.period === 'custom'
      ? '<div class="filter"><label for="analysis-from">Desde</label><input id="analysis-from" type="date" value="' + escapeValue(state.analysis.customFrom || todayInputValue()) + '"></div><div class="filter"><label for="analysis-to">Hasta</label><input id="analysis-to" type="date" value="' + escapeValue(state.analysis.customTo || todayInputValue()) + '"></div>'
      : '';
    var filtersActive = state.analysis.category !== 'all' || state.analysis.kind !== 'all' || state.analysis.scope !== 'environment' || environmentId === 'all';
    var selectedChips = '';
    if (state.analysis.selectedGroup) { selectedChips += '<button class="filter-chip" type="button" data-action="clear-analysis-group">Grupo: ' + escapeHtml(state.analysis.selectedGroup) + ' ×</button>'; }
    if (state.analysis.heatmapFrom) { selectedChips += '<button class="filter-chip" type="button" data-action="clear-analysis-date">Fecha: ' + escapeHtml(state.analysis.heatmapFrom) + (state.analysis.heatmapTo !== state.analysis.heatmapFrom ? ' — ' + escapeHtml(state.analysis.heatmapTo) : '') + ' ×</button>'; }

    var topCategory = expenseBreakdown[0];
    var expenseCount = transactions.filter(function (transaction) { return finance.scopedEffect(transaction, accountIds).expense > 0; }).length;
    var largestExpense = transactions.reduce(function (largest, transaction) {
      var amount = finance.scopedEffect(transaction, accountIds).expense;
      return amount > (largest ? largest.amount : 0) ? { transaction: transaction, amount: amount } : largest;
    }, null);
    var insightCards = [
      '<article class="insight-card"><span class="insight-icon">01</span><div><span class="overline">Concentración</span><strong>' + (topCategory ? escapeHtml(topCategory.label) : 'Sin gastos todavía') + '</strong><p>' + (topCategory && summary.expense ? (topCategory.value / summary.expense * 100).toLocaleString('es-ES', { maximumFractionDigits: 0 }) + '% del gasto visible' : 'Registra movimientos para descubrir patrones.') + '</p></div></article>',
      '<article class="insight-card"><span class="insight-icon">02</span><div><span class="overline">Movimiento mayor</span><strong>' + (largestExpense ? money(largestExpense.amount) : 'Sin datos') + '</strong><p>' + (largestExpense ? escapeHtml(largestExpense.transaction.category || 'Sin categoría') + ' · ' + escapeHtml(largestExpense.transaction.date) : 'No hay egresos en el periodo.') + '</p></div></article>',
      '<article class="insight-card ' + (anomalies.length ? 'attention' : '') + '"><span class="insight-icon">03</span><div><span class="overline">Gastos inusuales</span><strong>' + (anomalies.length ? anomalies.length + ' detectado(s)' : 'Sin alertas') + '</strong><p>' + (expenseCount < 4 ? 'Se necesitan al menos cuatro gastos para comparar.' : anomalies.length ? 'Superan claramente tu patrón habitual.' : 'Los importes siguen tu rango habitual.') + '</p></div></article>',
      '<article class="insight-card"><span class="insight-icon">04</span><div><span class="overline">Transferencias internas</span><strong>' + money(transferSummary.internal) + '</strong><p>No alteran ingresos, gastos ni el flujo neto.</p></div></article>'
    ].join('');
    var heatmapCells = heatmap.cells.map(function (cell) {
      var selected = state.analysis.heatmapFrom === cell.from && state.analysis.heatmapTo === cell.to;
      var description = cell.label + ': ' + money(cell.value) + ' en gastos';
      return '<button type="button" class="heatmap-cell level-' + cell.level + (selected ? ' active' : '') + '" data-heatmap-from="' + cell.from + '" data-heatmap-to="' + cell.to + '" title="' + escapeValue(description) + '" aria-label="' + escapeValue(description) + '"></button>';
    }).join('');
    var budgetContent = budgets.length ? budgets.map(function (item) {
      return '<article class="budget-row"><div><strong>' + escapeHtml(item.budget.category) + '</strong><small>' + money(item.spent) + ' de ' + money(item.limit) + '</small></div><div class="budget-progress ' + (item.percent > 100 ? 'over' : '') + '"><span style="width:' + Math.min(100, item.percent) + '%"></span></div><strong class="' + (item.percent > 100 ? 'negative-text' : '') + '">' + item.percent + '%</strong><button class="edit-transaction" type="button" data-edit-budget="' + escapeValue(item.budget.id) + '">Editar</button></article>';
    }).join('') : '<div class="analysis-empty-compact"><strong>Sin presupuestos todavía</strong><p>Define límites por categoría para seguir el avance desde este panel.</p><button class="ghost" type="button" data-action="add-budget">Crear presupuesto</button></div>';
    var breakdownTotal = breakdown.reduce(function (total, item) { return total + Math.abs(item.value); }, 0);
    var breakdownRows = breakdown.slice(0, 8).map(function (item) {
      var share = breakdownTotal ? Math.abs(item.value) / breakdownTotal * 100 : 0;
      return '<button class="breakdown-row' + (state.analysis.selectedGroup === item.label ? ' active' : '') + '" type="button" data-analysis-group="' + escapeValue(item.label) + '"><span><strong>' + escapeHtml(item.label) + '</strong><small>' + share.toLocaleString('es-ES', { maximumFractionDigits: 0 }) + '% del total visualizado</small></span><b>' + money(item.value) + '</b></button>';
    }).join('') || '<div class="analysis-empty-compact"><strong>Sin composición disponible</strong><p>Ajusta el periodo o los filtros para ver un desglose.</p></div>';
    var detailRows = rows.slice(0, 60).map(function (transaction) {
      var value = analysisMetricValue(transaction, accountIds, state.analysis.metric);
      var source = state.accounts.find(function (account) { return account.id === transaction.accountId; });
      var sign = state.analysis.metric === 'expense' ? '−' : state.analysis.metric === 'income' ? '+' : value > 0 && state.analysis.metric === 'net' ? '+' : '';
      var typeLabel = transaction.type === 'income' ? 'Ingreso' : transaction.type === 'expense' ? 'Gasto' : 'Transferencia';
      return '<article class="analysis-detail-row"><span class="movement-type ' + transaction.type + '">' + typeLabel + '</span><div><strong>' + escapeHtml(transaction.category || typeLabel) + '</strong><small>' + escapeHtml(transaction.subcategory || transaction.beneficiary || (source && source.nickname) || labelFor(transaction.payment)) + '</small></div><time datetime="' + escapeValue(transaction.date) + '">' + escapeHtml(new Date(transaction.date + 'T12:00:00').toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' }).replace('.', '')) + '</time><strong class="' + (sign === '−' || value < 0 ? 'negative-text' : '') + '">' + sign + money(Math.abs(value)) + '</strong><button class="edit-transaction" type="button" data-edit-transaction="' + escapeValue(transaction.id) + '">Editar</button></article>';
    }).join('') || '<div class="analysis-empty-compact"><strong>No hay movimientos para esta lectura</strong><p>Prueba otro periodo, categoría o alcance.</p></div>';
    var activeMetricDescription = state.analysis.metric === 'balance'
      ? 'El saldo usa todo el historial del alcance para conservar una línea real.'
      : analysisMetricLabel(state.analysis.metric) + ' por ' + (state.analysis.interval === 'auto' ? 'intervalo recomendado' : state.analysis.interval) + '. Haz clic en un punto para abrir su detalle.';

    app.innerHTML = header('ANÁLISIS') +
      '<section class="view analysis-view" aria-live="polite">' +
        '<p class="breadcrumb"><button data-view="environments">Ambientes</button><span class="breadcrumb-separator">/</span><strong>' + escapeHtml(scopeLabel) + ' · Análisis</strong></p>' +
        '<div class="analysis-hero">' +
          '<div class="heading-copy"><span class="eyebrow">Centro de decisiones</span><h1>Tu historia financiera, explicada</h1><p class="lead">Comprende la evolución, descubre qué concentra tus gastos y abre cualquier dato hasta llegar al movimiento original.</p></div>' +
          '<div class="heading-actions"><button class="ghost" type="button" data-action="export-analysis-csv">Exportar CSV</button><button class="ghost" type="button" data-action="export-analysis-pdf">Descargar PDF</button><button class="action" type="button" data-action="save-analysis-view">Guardar vista</button></div>' +
        '</div>' +
        '<section class="analysis-period-bar" aria-label="Periodo del análisis"><div><strong>' + analysisPeriodLabel() + '</strong><span>' + escapeHtml(analysisRangeLabel(range)) + '</span></div><div class="period-switch">' + periodButtons + '</div></section>' +
        '<div class="saved-views">' + (saved ? '<span class="saved-label">Vistas guardadas</span>' + saved : '') + selectedChips + '</div>' +
        '<details class="analysis-filter-panel"' + (filtersActive || state.analysis.period === 'custom' ? ' open' : '') + '><summary><span><strong>Ajustar lectura</strong><small>Ambiente, alcance, categoría, tipo y visualización</small></span><span class="filter-count">' + (filtersActive ? 'Filtros activos' : 'Vista general') + '</span></summary><div class="analysis-filters">' +
          customFields +
          '<div class="filter"><label for="analysis-environment">Ambiente</label><select id="analysis-environment">' + environmentOptions + '</select></div>' +
          '<div class="filter"><label for="analysis-scope">Alcance</label><select id="analysis-scope"><option value="environment"' + (state.analysis.scope === 'environment' ? ' selected' : '') + '>Ambiente completo</option><option value="person"' + (state.analysis.scope === 'person' ? ' selected' : '') + '>Una persona</option><option value="account"' + (state.analysis.scope === 'account' ? ' selected' : '') + '>Una cuenta</option></select></div>' +
          (state.analysis.scope === 'person' ? '<div class="filter"><label for="analysis-person">Persona</label><select id="analysis-person">' + personOptions + '</select></div>' : '') +
          (state.analysis.scope === 'account' ? '<div class="filter"><label for="analysis-account">Cuenta</label><select id="analysis-account">' + accountOptions + '</select></div>' : '') +
          '<div class="filter"><label for="analysis-category">Categoría</label><select id="analysis-category">' + categoryOptions + '</select></div>' +
          '<div class="filter"><label for="analysis-kind">Tipo</label><select id="analysis-kind"><option value="all"' + (state.analysis.kind === 'all' ? ' selected' : '') + '>Todos</option><option value="income"' + (state.analysis.kind === 'income' ? ' selected' : '') + '>Ingresos</option><option value="expense"' + (state.analysis.kind === 'expense' ? ' selected' : '') + '>Gastos</option><option value="transfer"' + (state.analysis.kind === 'transfer' ? ' selected' : '') + '>Transferencias</option></select></div>' +
          '<div class="filter"><label for="analysis-metric">Métrica principal</label><select id="analysis-metric"><option value="expense"' + (state.analysis.metric === 'expense' ? ' selected' : '') + '>Gastos</option><option value="income"' + (state.analysis.metric === 'income' ? ' selected' : '') + '>Ingresos</option><option value="net"' + (state.analysis.metric === 'net' ? ' selected' : '') + '>Flujo neto</option><option value="balance"' + (state.analysis.metric === 'balance' ? ' selected' : '') + '>Saldo histórico</option><option value="transfers"' + (state.analysis.metric === 'transfers' ? ' selected' : '') + '>Volumen transferido</option></select></div>' +
          '<div class="filter"><label for="analysis-grouping">Desglosar por</label><select id="analysis-grouping"><option value="category"' + (state.analysis.group === 'category' ? ' selected' : '') + '>Categoría</option><option value="account"' + (state.analysis.group === 'account' ? ' selected' : '') + '>Cuenta</option><option value="person"' + (state.analysis.group === 'person' ? ' selected' : '') + '>Persona</option><option value="environment"' + (state.analysis.group === 'environment' ? ' selected' : '') + '>Ambiente</option><option value="beneficiary"' + (state.analysis.group === 'beneficiary' ? ' selected' : '') + '>Beneficiario</option><option value="payment"' + (state.analysis.group === 'payment' ? ' selected' : '') + '>Forma de pago</option></select></div>' +
          '<div class="filter"><label for="analysis-interval">Intervalo</label><select id="analysis-interval"><option value="auto"' + (state.analysis.interval === 'auto' ? ' selected' : '') + '>Recomendado</option><option value="day"' + (state.analysis.interval === 'day' ? ' selected' : '') + '>Día</option><option value="week"' + (state.analysis.interval === 'week' ? ' selected' : '') + '>Semana</option><option value="month"' + (state.analysis.interval === 'month' ? ' selected' : '') + '>Mes</option><option value="quarter"' + (state.analysis.interval === 'quarter' ? ' selected' : '') + '>Trimestre</option></select></div>' +
          '<label class="analysis-compare"><input id="analysis-compare" type="checkbox"' + (state.analysis.compare ? ' checked' : '') + '><span><strong>Comparar periodo</strong><small>Superpone el intervalo anterior equivalente.</small></span></label>' +
        '</div></details>' +
        (!accounts.length ? '<div class="empty-state"><div class="empty-mark">05</div><h2>No hay cuentas en este alcance</h2><p>Selecciona otro ambiente o crea una cuenta para comenzar a construir tu histórico.</p><button class="action" type="button" data-view="accounts">Ir a cuentas</button></div>' :
        '<section class="analysis-kpis" aria-label="Resumen financiero">' +
          '<article class="analysis-kpi income"><div><span class="stat-label">Ingresos</span>' + analysisDelta(summary.income, prior.income, false) + '</div><strong>' + money(summary.income) + '</strong><p>' + summary.count + ' movimientos con efecto en el alcance</p></article>' +
          '<article class="analysis-kpi expense"><div><span class="stat-label">Gastos</span>' + analysisDelta(summary.expense, prior.expense, true) + '</div><strong>' + money(summary.expense) + '</strong><p>' + (summary.income ? (summary.expense / summary.income * 100).toLocaleString('es-ES', { maximumFractionDigits: 0 }) + '% de los ingresos' : 'Sin ingresos comparables') + '</p></article>' +
          '<article class="analysis-kpi net"><div><span class="stat-label">Flujo neto</span>' + analysisDelta(summary.net, prior.net, false) + '</div><strong>' + (summary.net >= 0 ? '+' : '') + money(summary.net) + '</strong><p>' + (savingsRate >= 0 ? savingsRate.toLocaleString('es-ES', { maximumFractionDigits: 1 }) + '% de capacidad de ahorro' : 'El gasto supera los ingresos') + '</p></article>' +
          '<article class="analysis-kpi transfers"><div><span class="stat-label">Transferencias</span>' + analysisDelta(transferSummary.total, priorTransfers.total, false) + '</div><strong>' + money(transferSummary.total) + '</strong><p>' + money(transferSummary.internal) + ' fueron internas y neutrales</p></article>' +
        '</section>' +
        '<div class="analysis-primary-grid">' +
          '<section class="analysis-card analysis-trend-card"><div class="analysis-card-heading"><div><span class="overline">Evolución</span><h2>' + analysisMetricLabel(state.analysis.metric) + ' en el tiempo</h2><p>' + escapeHtml(activeMetricDescription) + '</p></div><div class="chart-type-switch" aria-label="Tipo de gráfico"><button type="button" data-analysis-chart="line" class="' + (state.analysis.chart === 'line' ? 'active' : '') + '" aria-pressed="' + (state.analysis.chart === 'line') + '">Línea</button><button type="button" data-analysis-chart="bar" class="' + (state.analysis.chart === 'bar' ? 'active' : '') + '" aria-pressed="' + (state.analysis.chart === 'bar') + '">Barras</button><button type="button" data-analysis-chart="area" class="' + (state.analysis.chart === 'area' ? 'active' : '') + '" aria-pressed="' + (state.analysis.chart === 'area') + '">Área</button></div></div><div class="chart-stage chart-stage-large"><canvas id="analysis-trend-chart" role="img" aria-label="Evolución de ' + escapeValue(analysisMetricLabel(state.analysis.metric).toLowerCase()) + '" aria-describedby="analysis-chart-description"></canvas></div><p class="chart-a11y-copy" id="analysis-chart-description">' + escapeHtml(analysisMetricLabel(state.analysis.metric)) + ': ' + money(analysisSeries(accountIds, range, transactions, state.analysis.metric).reduce(function (total, item) { return state.analysis.metric === 'balance' ? item.value : total + item.value; }, 0)) + ' en ' + analysisPeriodLabel().toLowerCase() + '.</p></section>' +
          '<section class="analysis-card analysis-composition-card"><div class="analysis-card-heading"><div><span class="overline">Composición</span><h2>Desglose por ' + escapeHtml(analysisGroupName(state.analysis.group)) + '</h2><p>Selecciona un grupo para abrir sus movimientos.</p></div><div class="chart-type-switch compact"><button type="button" data-composition-chart="doughnut" class="' + (state.analysis.compositionChart !== 'bar' ? 'active' : '') + '" aria-pressed="' + (state.analysis.compositionChart !== 'bar') + '">Dona</button><button type="button" data-composition-chart="bar" class="' + (state.analysis.compositionChart === 'bar' ? 'active' : '') + '" aria-pressed="' + (state.analysis.compositionChart === 'bar') + '">Barras</button></div></div><div class="composition-chart-stage"><canvas id="analysis-composition-chart" role="img" aria-label="Composición de ' + escapeValue(analysisMetricLabel(state.analysis.metric).toLowerCase()) + '"></canvas></div><div class="breakdown-list">' + breakdownRows + '</div></section>' +
        '</div>' +
        '<section class="analysis-card"><div class="analysis-card-heading"><div><span class="overline">Lecturas automáticas</span><h2>Lo que merece tu atención</h2><p>Señales calculadas sobre la combinación actual de filtros.</p></div></div><div class="insight-grid">' + insightCards + '</div></section>' +
        '<div class="analysis-secondary-grid"><section class="analysis-card"><div class="analysis-card-heading"><div><span class="overline">Ritmo de gasto</span><h2>Mapa de intensidad</h2><p>' + (heatmap.interval === 'week' ? 'Cada celda representa una semana.' : 'Cada celda representa un día.') + ' Cuanto más intensa, mayor fue el gasto.</p></div><span class="heatmap-legend"><i class="level-0"></i><i class="level-1"></i><i class="level-2"></i><i class="level-3"></i><i class="level-4"></i></span></div><div class="analysis-heatmap">' + heatmapCells + '</div></section><section class="analysis-card"><div class="analysis-card-heading"><div><span class="overline">Control</span><h2>Presupuestos</h2><p>El límite se adapta a los meses o años incluidos.</p></div><button class="ghost" type="button" data-action="add-budget">+ Definir</button></div><div class="budget-list">' + budgetContent + '</div></section></div>' +
        '<section class="analysis-card analysis-detail-card"><div class="analysis-card-heading"><div><span class="overline">Detalle auditable</span><h2>Movimientos detrás de la lectura</h2><p>' + rows.length + ' resultado(s). Edita cualquier registro sin salir del análisis.</p></div>' + (selectedChips ? '<div class="detail-active-filters">' + selectedChips + '</div>' : '') + '</div><div class="analysis-detail">' + detailRows + '</div></section>') +
      '</section>' + closeApp();

    if (accounts.length) {
      window.requestAnimationFrame(function () { renderAnalysisCharts(accountIds, range, priorRange, breakdown, transactions, priorTransactions); });
    }
  }
  function openSavedViewModal() {
    modal('Guardar vista de análisis', '<div class="fields"><div class="field full"><label for="saved-view-name">Nombre</label><input id="saved-view-name" required maxlength="80" placeholder="Ej. Gastos trimestrales por categoría"></div></div>', function (form) { form.addEventListener('submit', function (event) { event.preventDefault(); state.savedViews.push({ id: id('view'), name: form.querySelector('#saved-view-name').value.trim(), config: Object.assign({}, state.analysis), createdAt: Date.now() }); save(); closeModal(); renderAnalysis(); }); });
  }
  function openBudgetModal(existing) {
    var item = existing || { category: 'Alimentacion', amount: '', periodKind: 'monthly', startsOn: new Date().getFullYear() + '-' + String(new Date().getMonth() + 1).padStart(2, '0') + '-01' };
    modal(existing ? 'Editar presupuesto' : 'Nuevo presupuesto', '<div class="fields"><div class="field"><label for="budget-category">Categoría</label><input id="budget-category" required maxlength="80" value="' + escapeValue(item.category) + '"></div><div class="field"><label for="budget-amount">Límite</label><input id="budget-amount" type="number" min="1" required value="' + escapeValue(item.amount) + '"></div><div class="field"><label for="budget-period">Frecuencia</label><select id="budget-period"><option value="monthly"' + (item.periodKind === 'monthly' ? ' selected' : '') + '>Mensual</option><option value="annual"' + (item.periodKind === 'annual' ? ' selected' : '') + '>Anual</option></select></div><div class="field"><label for="budget-start">Desde</label><input id="budget-start" type="date" required value="' + escapeValue(item.startsOn) + '"></div></div>', function (form) { form.addEventListener('submit', function (event) { event.preventDefault(); var budget = existing || { id: id('budget'), environmentId: state.selectedEnvironment }; budget.category = form.querySelector('#budget-category').value.trim(); budget.amount = Number(form.querySelector('#budget-amount').value); budget.periodKind = form.querySelector('#budget-period').value; budget.startsOn = form.querySelector('#budget-start').value; if (!existing) { state.budgets.push(budget); } save(); closeModal(); renderAnalysis(); }); });
  }

  function applyTheme() {
    var theme = localStorage.getItem(themeKey) || 'light';
    document.body.classList.toggle('dark', theme === 'dark');
  }
  function render() {
    applyTheme();
    if (view !== 'login') { refreshEnvironmentStats(); }
    if (view === 'login') { renderLogin(); return; }
    if (view === 'environments') { renderEnvironments(); return; }
    if (view === 'people') { renderPeople(); return; }
    if (view === 'accounts') { renderAccounts(); return; }
    if (view === 'transactions') { renderTransactions(); }
    if (view === 'analysis') { renderAnalysis(); }
  }

  document.addEventListener('click', function (event) {
    var target = event.target.closest('[data-action], [data-view], [data-open-environment], [data-open-person], [data-open-account], [data-edit-environment], [data-edit-person], [data-edit-account], [data-edit-transaction], [data-edit-schedule], [data-apply-schedule], [data-skip-schedule], [data-toggle-schedule], [data-delete-environment], [data-delete-person], [data-delete-account], [data-delete-transaction], [data-delete-schedule], [data-delete-view], [data-apply-view], [data-analysis-group], [data-analysis-period], [data-analysis-chart], [data-composition-chart], [data-heatmap-from], [data-edit-budget], [data-theme]');
    var openMenu = document.getElementById('account-menu');
    if (!target) {
      if (openMenu) { openMenu.classList.remove('open'); }
      return;
    }
    if (target.dataset.theme) { localStorage.setItem(themeKey, target.dataset.theme); render(); return; }
    if (target.dataset.view) { view = target.dataset.view; render(); return; }
    if (target.dataset.openEnvironment) { state.selectedEnvironment = target.dataset.openEnvironment; var person = state.people.find(function (item) { return item.environmentId === state.selectedEnvironment; }); state.selectedPerson = person ? person.id : ''; var environmentAccount = person ? personAccounts(person.id)[0] : null; state.selectedAccount = environmentAccount ? environmentAccount.id : ''; save(); view = 'people'; render(); return; }
    if (target.dataset.openPerson) { state.selectedPerson = target.dataset.openPerson; var account = personAccounts(state.selectedPerson)[0]; state.selectedAccount = account ? account.id : ''; save(); view = 'accounts'; render(); return; }
    if (target.dataset.openAccount) { state.selectedAccount = target.dataset.openAccount; save(); renderAccounts(); return; }
    if (target.dataset.editEnvironment) { openEnvironmentModal(state.environments.find(function (item) { return item.id === target.dataset.editEnvironment; })); return; }
    if (target.dataset.editPerson) { openPersonModal(state.people.find(function (item) { return item.id === target.dataset.editPerson; })); return; }
    if (target.dataset.editAccount) { openAccountModal(state.accounts.find(function (item) { return item.id === target.dataset.editAccount; })); return; }
    if (target.dataset.editTransaction) { openTransactionModal(state.transactions.find(function (item) { return item.id === target.dataset.editTransaction; })); return; }
    if (target.dataset.editSchedule) { openScheduledModal(state.scheduledTransactions.find(function (item) { return item.id === target.dataset.editSchedule; })); return; }
    if (target.dataset.editBudget) { openBudgetModal(state.budgets.find(function (item) { return item.id === target.dataset.editBudget; })); return; }
    if (target.dataset.applyView) { var savedView = state.savedViews.find(function (item) { return item.id === target.dataset.applyView; }); if (savedView) { state.analysis = Object.assign({}, state.analysis, savedView.config, { selectedGroup: '' }); save(); renderAnalysis(); } return; }
    if (target.dataset.deleteView) { confirmDelete('esta vista guardada', function () { state.savedViews = state.savedViews.filter(function (item) { return item.id !== target.dataset.deleteView; }); save(); renderAnalysis(); }); return; }
    if (target.dataset.analysisGroup) { state.analysis.selectedGroup = state.analysis.selectedGroup === target.dataset.analysisGroup ? '' : target.dataset.analysisGroup; save(); renderAnalysis(); return; }
    if (target.dataset.analysisPeriod) { state.analysis.period = target.dataset.analysisPeriod; state.analysis.selectedGroup = ''; state.analysis.heatmapFrom = ''; state.analysis.heatmapTo = ''; save(); renderAnalysis(); return; }
    if (target.dataset.analysisChart) { state.analysis.chart = target.dataset.analysisChart; save(); renderAnalysis(); return; }
    if (target.dataset.compositionChart) { state.analysis.compositionChart = target.dataset.compositionChart; save(); renderAnalysis(); return; }
    if (target.dataset.heatmapFrom) {
      state.analysis.heatmapFrom = target.dataset.heatmapFrom;
      state.analysis.heatmapTo = target.dataset.heatmapTo;
      save();
      renderAnalysis();
      return;
    }
    if (target.dataset.applySchedule) { applyScheduled(target.dataset.applySchedule); return; }
    if (target.dataset.skipSchedule) { skipScheduled(target.dataset.skipSchedule); return; }
    if (target.dataset.toggleSchedule) { toggleScheduled(target.dataset.toggleSchedule); return; }
    if (target.dataset.deleteEnvironment) { confirmDelete('este ambiente y todo su contenido', function () { deleteEnvironment(target.dataset.deleteEnvironment); }); return; }
    if (target.dataset.deletePerson) { confirmDelete('esta persona y sus cuentas', function () { deletePerson(target.dataset.deletePerson); }); return; }
    if (target.dataset.deleteAccount) { confirmDelete('esta cuenta y sus movimientos', function () { deleteAccount(target.dataset.deleteAccount); }); return; }
    if (target.dataset.deleteTransaction) { confirmDelete('este movimiento', function () { deleteTransaction(target.dataset.deleteTransaction); }); return; }
    if (target.dataset.deleteSchedule) { confirmDelete('este movimiento programado', function () { deleteScheduled(target.dataset.deleteSchedule); }); return; }
    var action = target.dataset.action;
    if (action === 'google-login') {
      if (remoteMode) { remote.signInWithGoogle().catch(function (error) { window.alert(error.message || 'No se pudo iniciar con Google.'); }); return; }
      localStorage.setItem(sessionKey, 'true'); view = 'environments'; render();
    }
    if (action === 'create-account') {
      authScreen = 'signup'; authNotice = ''; renderLogin(); return;
    }
    if (action === 'back-to-login') { authScreen = 'login'; authNotice = ''; renderLogin(); return; }
    if (action === 'account-menu' || action === 'profile') {
      var menu = document.getElementById('account-menu');
      if (menu) {
        var isOpen = menu.classList.toggle('open');
        Array.prototype.forEach.call(document.querySelectorAll('[aria-haspopup="menu"]'), function (button) { button.setAttribute('aria-expanded', String(isOpen)); });
      }
    } else if (openMenu) {
      openMenu.classList.remove('open');
      Array.prototype.forEach.call(document.querySelectorAll('[aria-haspopup="menu"]'), function (button) { button.setAttribute('aria-expanded', 'false'); });
    }
    if (action === 'logout') { signOutRemote().catch(function (error) { window.alert(error.message || 'No se pudo cerrar la sesion.'); }); }
    if (action === 'switch-user' || action === 'new-user') { signOutRemote().catch(function (error) { window.alert(error.message || 'No se pudo cambiar de cuenta.'); }); }
    if (action === 'add-environment') { openEnvironmentModal(); }
    if (action === 'add-person') { openPersonModal(); }
    if (action === 'add-account') { openAccountModal(); }
    if (action === 'open-transactions') { view = 'transactions'; render(); }
    if (action === 'add-transaction') { openTransactionModal(); }
    if (action === 'add-scheduled') { openScheduledModal(); }
    if (action === 'save-analysis-view') { openSavedViewModal(); }
    if (action === 'add-budget') { openBudgetModal(); }
    if (action === 'notifications') { openNotificationsModal(); }
    if (action === 'export-analysis-csv') { exportAnalysisCsv(); }
    if (action === 'export-analysis-pdf') { exportAnalysisPdf(); }
    if (action === 'clear-analysis-group') { state.analysis.selectedGroup = ''; save(); renderAnalysis(); }
    if (action === 'clear-analysis-date') { state.analysis.heatmapFrom = ''; state.analysis.heatmapTo = ''; save(); renderAnalysis(); }
  });
  document.addEventListener('submit', function (event) {
    if (event.target.id !== 'login-form') { return; }
    event.preventDefault();
    if (event.target.dataset.authMode === 'signup') {
      var password = event.target.querySelector('#login-password').value;
      var confirmation = event.target.querySelector('#login-password-confirm').value;
      if (password !== confirmation) { window.alert('Las contraseñas no coinciden.'); return; }
      if (remoteMode) {
        signUpRemote(event.target.querySelector('#login-email').value, password, event.target.querySelector('#signup-name').value)
          .catch(function (error) { window.alert(error.message || 'No se pudo crear la cuenta.'); });
        return;
      }
      localStorage.setItem(sessionKey, 'true'); view = 'environments'; render(); return;
    }
    if (remoteMode) {
      signInRemote(event.target.querySelector('#login-email').value, event.target.querySelector('#login-password').value)
        .catch(function (error) { updateServerStatus('error'); window.alert(error.message || 'Correo o contrasena incorrectos.'); });
      return;
    }
    localStorage.setItem(sessionKey, 'true'); view = 'environments'; render();
  });
  document.addEventListener('change', function (event) {
    if (event.target.id === 'transaction-filter') { state.transactionKind = event.target.value; save(); renderTransactions(); }
    if (event.target.id === 'transaction-period') { state.transactionPeriod = event.target.value; save(); renderTransactions(); }
    if (event.target.id === 'account-chart-metric' || event.target.id === 'account-chart-period') {
      state.accountChart = state.accountChart || { metric: 'balance', period: 'month' };
      if (event.target.id === 'account-chart-metric') { state.accountChart.metric = event.target.value; }
      if (event.target.id === 'account-chart-period') { state.accountChart.period = event.target.value; }
      save(); renderAccounts();
    }
    var analysisControls = {
      'analysis-period': 'period',
      'analysis-environment': 'environmentId',
      'analysis-scope': 'scope',
      'analysis-person': 'personId',
      'analysis-account': 'accountId',
      'analysis-category': 'category',
      'analysis-kind': 'kind',
      'analysis-metric': 'metric',
      'analysis-grouping': 'group',
      'analysis-interval': 'interval',
      'analysis-chart-type': 'chart',
      'analysis-from': 'customFrom',
      'analysis-to': 'customTo'
    };
    if (analysisControls[event.target.id]) {
      state.analysis[analysisControls[event.target.id]] = event.target.value;
      if (event.target.id === 'analysis-environment') { state.analysis.personId = ''; state.analysis.accountId = ''; }
      state.analysis.selectedGroup = '';
      state.analysis.heatmapFrom = '';
      state.analysis.heatmapTo = '';
      save();
      renderAnalysis();
    }
    if (event.target.id === 'analysis-compare') { state.analysis.compare = event.target.checked; save(); renderAnalysis(); }
  });
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') { return; }
    if (modalRoot.innerHTML) { closeModal(); return; }
    var menu = document.getElementById('account-menu');
    if (menu && menu.classList.contains('open')) {
      menu.classList.remove('open');
      Array.prototype.forEach.call(document.querySelectorAll('[aria-haspopup="menu"]'), function (button) { button.setAttribute('aria-expanded', 'false'); });
    }
  });
  render();
  connectServer();
}());
