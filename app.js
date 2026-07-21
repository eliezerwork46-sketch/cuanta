(function () {
  var storageKey = 'cuanta-data-v1';
  var sessionKey = 'cuanta-session-v1';
  var themeKey = 'cuanta-theme-v1';
  var app = document.getElementById('app');
  var modalRoot = document.getElementById('modal-root');
  var remote = window.CuantaRemote || null;
  var remoteMode = false;
  var authUser = null;

  function activeStorageKey() {
    return remoteMode && authUser ? storageKey + '-' + authUser.id : storageKey;
  }

  function money(value) {
    return '$ ' + Number(value).toLocaleString('es-ES');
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
      if (!authUser) { throw new Error('Debes iniciar sesion.'); }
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
        view = 'login';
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
    if (!authUser) { throw new Error('No se pudo iniciar sesion.'); }
    await loadRemoteState();
  }
  async function signUpRemote(email, password) {
    var result = await remote.signUp(email, password, email.split('@')[0]);
    if (result.session) {
      authUser = result.session.user;
      await loadRemoteState();
      return;
    }
    window.alert('Cuenta creada. Revisa tu correo para confirmar el acceso.');
  }
  async function signOutRemote() {
    window.clearTimeout(serverSaveTimer);
    if (remoteMode && authUser && serverStatus === 'saving') { await persistServerState(); }
    if (remoteMode) { await remote.signOut(); }
    authUser = null;
    state = normalizeState(seed());
    localStorage.removeItem(sessionKey);
    view = 'login';
    updateServerStatus(remoteMode ? 'connected' : 'local');
    render();
  }
  function save() {
    try {
      localStorage.setItem(activeStorageKey(), JSON.stringify(state));
      queueServerSave();
      return true;
    } catch (error) {
      window.alert('No se pudieron guardar los cambios. Reduce el tamano de las imagenes o libera espacio del navegador.');
      return false;
    }
  }
  function id(prefix) { return prefix + '-' + Date.now().toString(36); }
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
    state.accounts.forEach(function (account) { account.future = account.current; });
    state.scheduledTransactions.filter(function (schedule) { return schedule.active !== false; }).forEach(function (schedule) {
      var account = state.accounts.find(function (item) { return item.id === schedule.accountId; });
      if (!account) { return; }
      var occurrences = scheduledOccurrences(schedule);
      var impact = (Number(schedule.amount) || 0) * occurrences.length;
      account.future += schedule.type === 'income' ? impact : -impact;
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

  function header(title) {
    return '<div class="shell"><div class="topbar"><div class="brand"><span class="atom"></span><span>CUANTA · ' + escapeHtml(title) + '</span></div><span class="server-status ' + serverStatus + '" id="server-status">' + serverStatusText() + '</span><div class="theme-switch"><button type="button" data-theme="light">Claro</button><button type="button" data-theme="dark">Oscuro</button></div></div><main class="app"><header class="app-header"><button type="button" class="identity" data-action="profile"><span class="person-mark"></span><span>' + escapeHtml(state.user.name) + '</span></button><button class="avatar" type="button" data-action="account-menu" aria-label="Menu de cuenta"></button><div class="account-menu" id="account-menu"><button type="button" data-action="profile">Mi cuenta</button><button type="button" data-action="switch-user">Usar otra cuenta</button><button type="button" data-action="new-user">Crear una cuenta</button><button type="button" data-action="logout">Cerrar sesion</button></div></header>';
  }
  function closeApp() { return '</main></div>'; }

  function renderLogin() {
    app.innerHTML = '<section class="login"><div class="login-panel"><div class="login-logo"><span class="atom"></span><strong>CUANTA</strong></div><h1>Tus finanzas, en orden.</h1><p class="lead">Una lectura clara de lo que importa.</p><form class="form-stack" id="login-form"><div class="field"><label for="login-email">Correo</label><input id="login-email" required type="email" autocomplete="email" placeholder="tu@correo.com"></div><div class="field"><label for="login-password">Contrasena</label><input id="login-password" required minlength="6" type="password" autocomplete="current-password" placeholder="••••••••"></div><button class="action" type="submit">Iniciar sesion</button><button class="ghost" data-action="create-account" type="button">Crear una cuenta</button></form></div></section>';
  }

  function renderEnvironments() {
    var cards = state.environments.map(function (env) {
      var photo = safeImageUrl(env.photo);
      var image = photo ? ' style="background-image:url(\'' + photo + '\')"' : '';
      return '<button type="button" class="env-card ' + (env.id === state.selectedEnvironment ? 'selected' : '') + '" data-open-environment="' + escapeHtml(env.id) + '"><span class="env-photo ' + (photo ? 'image' : '') + '"' + image + '></span><h2>' + escapeHtml(env.name) + '</h2><p class="description">' + escapeHtml(env.description) + '</p><div class="env-data"><div><small>ACTUAL</small><strong>' + money(env.current) + '</strong></div><div><small>FUTURO</small><strong class="future">' + money(env.future) + '</strong></div></div></button>';
    }).join('');
    var selected = selectedEnvironment();
    var environmentActions = selected ? '<div class="heading-actions"><button class="ghost" type="button" data-edit-environment="' + escapeHtml(selected.id) + '">Editar</button><button class="delete" type="button" data-delete-environment="' + escapeHtml(selected.id) + '">Eliminar ambiente</button></div>' : '';
    app.innerHTML = header('AMBIENTES') + '<section class="view"><p class="crumb">Ambientes</p><div class="heading-row"><div><h1>Tus ambientes</h1><p class="lead">Elige un espacio para ver a quienes lo habitan y sus cuentas.</p></div>' + environmentActions + '</div><div class="environment-grid">' + cards + '<button type="button" class="env-card new-card" data-action="add-environment"><div><span>+</span>Nuevo ambiente</div></button></div></section>' + closeApp();
  }

  function renderPeople() {
    var env = selectedEnvironment();
    var people = state.people.filter(function (person) { return person.environmentId === env.id; });
    var cards = people.map(function (person) {
      var initials = person.name.split(' ').map(function (part) { return part[0]; }).join('').slice(0, 2);
      var photo = safeImageUrl(person.photo);
      var avatar = photo ? '<span class="person-avatar" style="background-image:url(\'' + photo + '\'); background-size:cover"><span class="hidden">' + escapeHtml(initials) + '</span></span>' : '<span class="person-avatar">' + escapeHtml(initials) + '</span>';
      return '<article class="person-card"><button type="button" class="ghost" data-open-person="' + escapeHtml(person.id) + '">' + avatar + '<h2>' + escapeHtml(person.name) + '</h2><p>' + personAccounts(person.id).length + ' cuentas registradas</p></button><div class="person-actions"><button type="button" class="ghost" data-edit-person="' + escapeHtml(person.id) + '">Editar</button><button type="button" class="delete" data-delete-person="' + escapeHtml(person.id) + '">Eliminar</button></div></article>';
    }).join('');
    app.innerHTML = header('PERSONAS') + '<section class="view"><p class="crumb"><button class="link-action" data-view="environments">Ambientes</button> / ' + escapeHtml(env.name) + '</p><div class="heading-row"><div><h1>Personas</h1><p class="lead">Selecciona a quien pertenece la cuenta que quieres consultar.</p></div></div><div class="person-carousel">' + cards + '<button type="button" class="person-card new-card" data-action="add-person"><div><span>+</span>Agregar persona</div></button></div></section>' + closeApp();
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
    var controls = '<div class="chart-controls"><div class="filter"><label for="account-chart-metric">Vista</label><select id="account-chart-metric"><option value="incoming"' + (chartState.metric === 'incoming' ? ' selected' : '') + '>Entradas</option><option value="outgoing"' + (chartState.metric === 'outgoing' ? ' selected' : '') + '>Salidas</option><option value="balance"' + (chartState.metric === 'balance' ? ' selected' : '') + '>Balance</option></select></div><div class="filter"><label for="account-chart-period">Periodo</label><select id="account-chart-period"><option value="day"' + (chartState.period === 'day' ? ' selected' : '') + '>1 dia</option><option value="week"' + (chartState.period === 'week' ? ' selected' : '') + '>1 semana</option><option value="month"' + (chartState.period === 'month' ? ' selected' : '') + '>1 mes</option><option value="year"' + (chartState.period === 'year' ? ' selected' : '') + '>1 ano</option></select></div></div>';
    return '<div class="chart-heading"><span>' + title + ' en el tiempo</span><strong>' + money(values[values.length - 1]) + '</strong></div><div class="mini-chart" role="img" aria-label="Grafico temporal de ' + title.toLowerCase() + ' de la cuenta seleccionada"><svg viewBox="0 0 370 190"><line class="chart-grid" x1="26" y1="33" x2="346" y2="33"></line><line class="chart-grid" x1="26" y1="97" x2="346" y2="97"></line><line class="chart-grid" x1="26" y1="161" x2="346" y2="161"></line><text class="chart-label" x="3" y="36">' + topLabel + '</text><text class="chart-label" x="3" y="101">$ 0</text><text class="chart-label" x="3" y="165">' + lowerLabel + '</text><text class="chart-label" x="26" y="178">' + buckets[0].label + '</text><text class="chart-label" x="303" y="178">' + buckets[buckets.length - 1].label + '</text><path class="chart-area" d="' + area + '"></path><path class="chart-curve" d="' + curve + '"></path>' + circles + '</svg></div>' + controls;
  }
  function renderAccounts() {
    var person = selectedPerson();
    var accounts = personAccounts(person.id);
    if (!accounts.some(function (account) { return account.id === state.selectedAccount; })) { state.selectedAccount = accounts.length ? accounts[0].id : ''; }
    var account = selectedAccount();
    var rows = accounts.map(function (item) {
      return '<button type="button" class="account-row ' + (item.id === state.selectedAccount ? 'selected' : '') + '" data-open-account="' + escapeHtml(item.id) + '"><div><h2>' + escapeHtml(item.nickname) + '</h2><p>' + escapeHtml(item.bank) + ' · ' + escapeHtml(item.type) + '</p></div><div class="money-col"><small>ACTUAL</small><strong>' + money(item.current) + '</strong><small>FUTURO ' + money(item.future) + '</small></div></button>';
    }).join('');
    var detail = account ? '<section class="account-detail"><h2>' + escapeHtml(account.nickname) + '</h2><div class="big-money">' + money(account.current) + '</div><p class="subtle">' + escapeHtml(account.bank) + ' · ' + escapeHtml(account.type) + '<br>Proyeccion ' + money(account.future) + '</p>' + accountChart(account) + '<div class="detail-actions"><button class="action" type="button" data-action="open-transactions">Movimientos</button><button class="ghost" type="button" data-edit-account="' + escapeHtml(account.id) + '">Editar</button><button class="delete" type="button" data-delete-account="' + escapeHtml(account.id) + '">Eliminar</button></div></section>' : '<section class="account-detail"><p class="subtle">Agrega una cuenta para comenzar.</p></section>';
    app.innerHTML = header('CUENTAS') + '<section class="view"><p class="crumb"><button class="link-action" data-view="people">Ambientes / ' + escapeHtml(selectedEnvironment().name) + '</button> / ' + escapeHtml(person.name) + '</p><div class="heading-row"><div><h1>Mis cuentas</h1><p class="lead">Elige una cuenta para ver sus movimientos.</p></div></div><div class="accounts-layout"><section class="accounts-list">' + rows + '<button type="button" class="account-row" data-action="add-account"><div><h2>+ Agregar cuenta</h2><p>Conecta o registra otra cuenta</p></div></button></section>' + detail + '</div></section>' + closeApp();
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
    var schedules = state.scheduledTransactions.filter(function (item) { return item.accountId === account.id; });
    var scheduleRows = schedules.map(scheduledRow).join('');
    app.innerHTML = header('MOVIMIENTOS') + '<section class="view"><p class="crumb"><button class="link-action" data-view="accounts">Ambientes / ' + escapeHtml(selectedEnvironment().name) + ' / ' + escapeHtml(selectedPerson().name) + ' / ' + escapeHtml(account.nickname) + '</button></p><div class="heading-row"><div><h1>Movimientos</h1><p class="lead">' + escapeHtml(account.nickname) + ' · ' + money(account.current) + ' actuales · Proyeccion ' + money(account.future) + '</p></div><div class="heading-actions"><button class="ghost" type="button" data-action="add-scheduled">+ Programar movimiento</button><button class="action" type="button" data-action="add-transaction">+ Agregar movimiento</button></div></div><section class="scheduled-section"><div class="scheduled-heading"><h2>Proximos movimientos</h2><span class="subtle">Proyeccion de 30 dias</span></div><div class="scheduled-list">' + (scheduleRows || '<p class="subtle" style="padding:18px">No hay movimientos programados.</p>') + '</div></section><div class="transactions-toolbar"><h2>Transacciones recientes</h2><div class="filters"><div class="filter"><label for="transaction-period">Periodo</label><select id="transaction-period"><option value="month"' + (period === 'month' ? ' selected' : '') + '>Este mes</option><option value="30-days"' + (period === '30-days' ? ' selected' : '') + '>Ultimos 30 dias</option><option value="week"' + (period === 'week' ? ' selected' : '') + '>Esta semana</option></select></div><div class="filter"><label for="transaction-filter">Mostrar</label><select id="transaction-filter"><option value="all"' + (kind === 'all' ? ' selected' : '') + '>Todo</option><option value="income"' + (kind === 'income' ? ' selected' : '') + '>Ingresos</option><option value="expense"' + (kind === 'expense' ? ' selected' : '') + '>Egresos</option><option value="transfer"' + (kind === 'transfer' ? ' selected' : '') + '>Transferencias</option></select></div></div></div><section class="transaction-list" id="transaction-list">' + (rows || '<p class="subtle" style="padding:18px">No hay movimientos para estos filtros.</p>') + '</section></section>' + closeApp();
  }

  function transactionRow(item, accountId) {
    var type = ['income', 'expense', 'transfer'].indexOf(item.type) !== -1 ? item.type : 'expense';
    var incomingTransfer = type === 'transfer' && item.destinationId === accountId;
    var symbol = type === 'income' || incomingTransfer ? '+' : type === 'expense' ? '-' : '>';
    var source = incomingTransfer ? state.accounts.find(function (account) { return account.id === item.accountId; }) : null;
    var category = incomingTransfer ? 'Transferencia recibida' : item.category;
    var details = incomingTransfer ? (source ? source.nickname : 'Cuenta eliminada') : item.subcategory;
    return '<article class="transaction-row" data-kind="' + type + '"><span class="transaction-icon ' + type + '">' + symbol + '</span><div><h2>' + escapeHtml(category) + '</h2><p>' + escapeHtml(details) + ' · ' + escapeHtml(item.payment) + '</p></div><span class="date">' + escapeHtml(item.date) + '</span><span class="amount ' + type + '">' + (type === 'transfer' && !incomingTransfer ? '' : symbol + ' ') + money(item.amount) + '</span><button class="edit-transaction" type="button" data-edit-transaction="' + escapeHtml(item.id) + '">Editar</button><button class="delete-transaction" type="button" data-delete-transaction="' + escapeHtml(item.id) + '" aria-label="Eliminar movimiento">×</button></article>';
  }
  function scheduledRow(item) {
    var recurrence = item.recurrence === 'weekly' ? 'Cada semana' : item.recurrence === 'monthly' ? 'Cada mes' : 'Una vez';
    var type = item.type === 'income' ? 'income' : 'expense';
    var symbol = type === 'income' ? '+' : '-';
    var next = nextPendingOccurrence(item);
    var status = item.active === false ? 'Pausado' : next ? (next.overdue ? 'Vencido: ' : 'Proximo: ') + next.key : item.appliedDates && item.appliedDates.length ? 'Realizado' : 'Omitido';
    var safeId = escapeHtml(item.id);
    var lifecycle = item.active === false ? '<button class="schedule-apply" type="button" data-toggle-schedule="' + safeId + '">Reanudar</button>' : next ? '<button class="schedule-apply" type="button" data-apply-schedule="' + safeId + '">Registrar</button><button class="edit-transaction" type="button" data-skip-schedule="' + safeId + '">Omitir</button><button class="edit-transaction" type="button" data-toggle-schedule="' + safeId + '">Pausar</button>' : '';
    return '<article class="scheduled-row"><span class="scheduled-icon" aria-hidden="true">~</span><div><h2>' + escapeHtml(item.category) + '</h2><p>' + escapeHtml(item.subcategory) + ' · ' + recurrence + ' · ' + escapeHtml(status) + '</p></div><span class="amount ' + type + '">' + symbol + ' ' + money(item.amount) + '</span><div class="schedule-actions">' + lifecycle + '</div><button class="edit-transaction" type="button" data-edit-schedule="' + safeId + '">Editar</button><button class="delete-transaction" type="button" data-delete-schedule="' + safeId + '" aria-label="Eliminar movimiento programado">×</button></article>';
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
    modalRoot.innerHTML = '<div class="modal-backdrop"><form class="modal" id="modal-form"><h2>' + escapeHtml(title) + '</h2>' + body + '<div class="modal-actions"><button type="button" data-action="close-modal">Cancelar</button><button class="action modal-save" type="submit">Guardar</button></div></form></div>';
    modalRoot.querySelector('[data-action="close-modal"]').addEventListener('click', closeModal);
    if (onReady) { onReady(modalRoot.querySelector('#modal-form')); }
  }
  function closeModal() { modalRoot.innerHTML = ''; }
  function confirmDelete(label, onConfirm) {
    modalRoot.innerHTML = '<div class="modal-backdrop"><section class="modal"><h2>Eliminar ' + escapeHtml(label) + '</h2><p class="lead">Estas seguro que quieres eliminar definitivamente este elemento?</p><p class="subtle">Esta accion no se puede deshacer.</p><div class="modal-actions"><button type="button" data-action="close-modal">Cancelar</button><button class="delete" type="button" id="confirm-delete">Eliminar definitivamente</button></div></section></div>';
    modalRoot.querySelector('[data-action="close-modal"]').addEventListener('click', closeModal);
    modalRoot.querySelector('#confirm-delete').addEventListener('click', function () { onConfirm(); closeModal(); });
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
  function optionList(values, selected) {
    return values.map(function (value) { return '<option' + (value === selected ? ' selected' : '') + '>' + escapeValue(value) + '</option>'; }).join('');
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
        if (existing) { applyTransactionImpact(existing, -1); }
        var dateInput = form.querySelector('#tx-date').value;
        var transaction = existing || { id: id('tx'), accountId: sourceAccount.id, createdAt: Date.now() };
        transaction.type = type.value; transaction.amount = Number(form.querySelector('#tx-amount').value); transaction.payment = form.querySelector('#tx-payment').value; transaction.destinationId = transaction.type === 'transfer' ? destinationSelect.value : ''; transaction.category = transaction.type === 'transfer' ? 'Transferencia' : form.querySelector('#tx-category').value; transaction.subcategory = form.querySelector('#tx-subcategory').value; transaction.date = dateInput; transaction.occurredAt = new Date(dateInput + 'T12:00:00').getTime(); transaction.beneficiary = form.querySelector('#tx-beneficiary').value; transaction.description = form.querySelector('#tx-description').value;
        if (transaction.type === 'transfer') { var target = state.accounts.find(function (account) { return account.id === transaction.destinationId; }); if (target) { transaction.subcategory = target.nickname; } }
        if (!existing) { state.transactions.unshift(transaction); }
        applyTransactionImpact(transaction, 1);
        refreshEnvironmentStats(); save(); closeModal(); renderTransactions();
      });
    });
  }

  function openScheduledModal(existing) {
    var editing = Boolean(existing);
    var item = existing || { category: 'Facturas', subcategory: '', type: 'expense', amount: '', date: todayInputValue(), recurrence: 'none', payment: 'Debito', beneficiary: '', description: '', active: true };
    var categories = ['Alimentacion', 'Facturas', 'Trabajo', 'Movilidad', 'Otros'];
    if (categories.indexOf(item.category) === -1) { categories.push(item.category); }
    modal(editing ? 'Editar movimiento programado' : 'Programar movimiento', '<div class="fields"><div class="field"><label for="schedule-category">Categoria</label><select id="schedule-category">' + optionList(categories, item.category) + '</select></div><div class="field"><label for="schedule-subcategory">Subcategoria</label><input id="schedule-subcategory" required value="' + escapeValue(item.subcategory) + '" placeholder="Ej. Electricidad"></div><div class="field"><label for="schedule-type">Tipo</label><select id="schedule-type"><option value="expense"' + (item.type === 'expense' ? ' selected' : '') + '>Egreso</option><option value="income"' + (item.type === 'income' ? ' selected' : '') + '>Ingreso</option></select></div><div class="field"><label for="schedule-amount">Monto</label><input id="schedule-amount" min="1" required type="number" value="' + escapeValue(item.amount) + '" placeholder="0"></div><div class="field"><label for="schedule-date">Primera fecha</label><input id="schedule-date" required type="date" value="' + escapeValue(item.date || todayInputValue()) + '"></div><div class="field"><label for="schedule-recurrence">Repetir</label><select id="schedule-recurrence"><option value="none"' + (item.recurrence === 'none' ? ' selected' : '') + '>Una vez</option><option value="weekly"' + (item.recurrence === 'weekly' ? ' selected' : '') + '>Cada semana</option><option value="monthly"' + (item.recurrence === 'monthly' ? ' selected' : '') + '>Cada mes</option></select></div><div class="field full"><label for="schedule-payment">Tipo de pago</label><select id="schedule-payment">' + optionList(['Debito', 'Credito', 'Efectivo', 'Pix'], item.payment) + '</select></div><div class="field full"><label for="schedule-beneficiary">Beneficiario (opcional)</label><input id="schedule-beneficiary" value="' + escapeValue(item.beneficiary) + '" placeholder="Persona o entidad"></div><div class="field full"><label for="schedule-description">Descripcion (opcional)</label><textarea id="schedule-description" placeholder="Nota adicional">' + escapeValue(item.description) + '</textarea></div></div>', function (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var schedule = existing || { id: id('schedule'), accountId: selectedAccount().id, active: true, appliedDates: [], skippedDates: [], createdAt: Date.now() };
        schedule.category = form.querySelector('#schedule-category').value; schedule.subcategory = form.querySelector('#schedule-subcategory').value; schedule.type = form.querySelector('#schedule-type').value; schedule.amount = Number(form.querySelector('#schedule-amount').value); schedule.date = form.querySelector('#schedule-date').value; schedule.recurrence = form.querySelector('#schedule-recurrence').value; schedule.payment = form.querySelector('#schedule-payment').value; schedule.beneficiary = form.querySelector('#schedule-beneficiary').value; schedule.description = form.querySelector('#schedule-description').value;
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
    var transaction = { id: id('tx'), accountId: schedule.accountId, category: schedule.category, subcategory: schedule.subcategory, type: schedule.type, payment: schedule.payment, amount: schedule.amount, date: next.key, occurredAt: next.date.getTime(), createdAt: Date.now(), destinationId: '', beneficiary: schedule.beneficiary, description: schedule.description };
    schedule.appliedDates = schedule.appliedDates || [];
    schedule.appliedDates.push(next.key);
    state.transactions.unshift(transaction);
    applyTransactionImpact(transaction, 1);
    refreshEnvironmentStats(); save(); renderTransactions();
  }
  function skipScheduled(scheduleId) {
    var schedule = state.scheduledTransactions.find(function (item) { return item.id === scheduleId; });
    var next = schedule ? nextPendingOccurrence(schedule) : null;
    if (!schedule || !next) { return; }
    schedule.skippedDates = schedule.skippedDates || [];
    schedule.skippedDates.push(next.key);
    refreshEnvironmentStats(); save(); renderTransactions();
  }
  function toggleScheduled(scheduleId) {
    var schedule = state.scheduledTransactions.find(function (item) { return item.id === scheduleId; });
    if (!schedule) { return; }
    schedule.active = schedule.active === false;
    refreshEnvironmentStats(); save(); renderTransactions();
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
  }

  document.addEventListener('click', function (event) {
    var target = event.target.closest('[data-action], [data-view], [data-open-environment], [data-open-person], [data-open-account], [data-edit-environment], [data-edit-person], [data-edit-account], [data-edit-transaction], [data-edit-schedule], [data-apply-schedule], [data-skip-schedule], [data-toggle-schedule], [data-delete-environment], [data-delete-person], [data-delete-account], [data-delete-transaction], [data-delete-schedule], [data-theme]');
    if (!target) { return; }
    if (target.dataset.theme) { localStorage.setItem(themeKey, target.dataset.theme); render(); return; }
    if (target.dataset.view) { view = target.dataset.view; render(); return; }
    if (target.dataset.openEnvironment) { state.selectedEnvironment = target.dataset.openEnvironment; var person = state.people.find(function (item) { return item.environmentId === state.selectedEnvironment; }); if (person) { state.selectedPerson = person.id; } save(); view = 'people'; render(); return; }
    if (target.dataset.openPerson) { state.selectedPerson = target.dataset.openPerson; var account = personAccounts(state.selectedPerson)[0]; if (account) { state.selectedAccount = account.id; } save(); view = 'accounts'; render(); return; }
    if (target.dataset.openAccount) { state.selectedAccount = target.dataset.openAccount; save(); renderAccounts(); return; }
    if (target.dataset.editEnvironment) { openEnvironmentModal(state.environments.find(function (item) { return item.id === target.dataset.editEnvironment; })); return; }
    if (target.dataset.editPerson) { openPersonModal(state.people.find(function (item) { return item.id === target.dataset.editPerson; })); return; }
    if (target.dataset.editAccount) { openAccountModal(state.accounts.find(function (item) { return item.id === target.dataset.editAccount; })); return; }
    if (target.dataset.editTransaction) { openTransactionModal(state.transactions.find(function (item) { return item.id === target.dataset.editTransaction; })); return; }
    if (target.dataset.editSchedule) { openScheduledModal(state.scheduledTransactions.find(function (item) { return item.id === target.dataset.editSchedule; })); return; }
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
      var loginForm = document.getElementById('login-form');
      if (!loginForm || !loginForm.reportValidity()) { return; }
      if (remoteMode) {
        signUpRemote(loginForm.querySelector('#login-email').value, loginForm.querySelector('#login-password').value)
          .catch(function (error) { window.alert(error.message || 'No se pudo crear la cuenta.'); });
        return;
      }
      localStorage.setItem(sessionKey, 'true'); view = 'environments'; render();
    }
    if (action === 'account-menu' || action === 'profile') { var menu = document.getElementById('account-menu'); if (menu) { menu.classList.toggle('open'); } }
    if (action === 'logout') { signOutRemote().catch(function (error) { window.alert(error.message || 'No se pudo cerrar la sesion.'); }); }
    if (action === 'switch-user' || action === 'new-user') { signOutRemote().catch(function (error) { window.alert(error.message || 'No se pudo cambiar de cuenta.'); }); }
    if (action === 'add-environment') { openEnvironmentModal(); }
    if (action === 'add-person') { openPersonModal(); }
    if (action === 'add-account') { openAccountModal(); }
    if (action === 'open-transactions') { view = 'transactions'; render(); }
    if (action === 'add-transaction') { openTransactionModal(); }
    if (action === 'add-scheduled') { openScheduledModal(); }
  });
  document.addEventListener('submit', function (event) {
    if (event.target.id !== 'login-form') { return; }
    event.preventDefault();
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
  });
  render();
  connectServer();
}());
