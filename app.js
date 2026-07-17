(function () {
  var storageKey = 'cuanta-data-v1';
  var sessionKey = 'cuanta-session-v1';
  var themeKey = 'cuanta-theme-v1';
  var app = document.getElementById('app');
  var modalRoot = document.getElementById('modal-root');

  function money(value) {
    return '$ ' + Number(value).toLocaleString('es-ES');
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
      demoDataRemoved: true
    };
  }

  function load() {
    try { return JSON.parse(localStorage.getItem(storageKey)) || seed(); } catch (error) { return seed(); }
  }
  var state = load();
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
    localStorage.setItem(storageKey, JSON.stringify(state));
  }
  removeOldDemoData();
  var view = localStorage.getItem(sessionKey) ? 'environments' : 'login';

  function save() { localStorage.setItem(storageKey, JSON.stringify(state)); }
  function id(prefix) { return prefix + '-' + Date.now().toString(36); }
  function selectedEnvironment() { return state.environments.find(function (item) { return item.id === state.selectedEnvironment; }); }
  function selectedPerson() { return state.people.find(function (item) { return item.id === state.selectedPerson; }); }
  function selectedAccount() { return state.accounts.find(function (item) { return item.id === state.selectedAccount; }); }
  function personAccounts(personId) { return state.accounts.filter(function (item) { return item.personId === personId; }); }
  function refreshEnvironmentStats() {
    state.environments.forEach(function (environment) {
      var accounts = state.accounts.filter(function (account) { return account.environmentId === environment.id; });
      environment.people = state.people.filter(function (person) { return person.environmentId === environment.id; }).length;
      environment.accounts = accounts.length;
      environment.current = accounts.reduce(function (total, account) { return total + account.current; }, 0);
      environment.future = accounts.reduce(function (total, account) { return total + account.future; }, 0);
    });
  }

  function header(title) {
    return '<div class="shell"><div class="topbar"><div class="brand"><span class="atom"></span><span>CUANTA · ' + title + '</span></div><div class="theme-switch"><button type="button" data-theme="light">Claro</button><button type="button" data-theme="dark">Oscuro</button></div></div><main class="app"><header class="app-header"><button type="button" class="identity" data-action="profile"><span class="person-mark"></span><span>' + state.user.name + '</span></button><button class="avatar" type="button" data-action="account-menu" aria-label="Menu de cuenta"></button><div class="account-menu" id="account-menu"><button type="button" data-action="profile">Mi cuenta</button><button type="button" data-action="switch-user">Usar otra cuenta</button><button type="button" data-action="new-user">Crear una cuenta</button><button type="button" data-action="logout">Cerrar sesion</button></div></header>';
  }
  function closeApp() { return '</main></div>'; }

  function renderLogin() {
    app.innerHTML = '<section class="login"><div class="login-panel"><div class="login-logo"><span class="atom"></span><strong>CUANTA</strong></div><h1>Tus finanzas, en orden.</h1><p class="lead">Una lectura clara de lo que importa.</p><form class="form-stack" id="login-form"><div class="field"><label for="login-email">Correo</label><input id="login-email" required type="email" placeholder="tu@correo.com"></div><div class="field"><label for="login-password">Contrasena</label><input id="login-password" required type="password" placeholder="••••••••"></div><button class="action" type="submit">Iniciar sesion</button><button class="ghost" data-action="google-login" type="button">Continuar con Google</button></form></div></section>';
  }

  function renderEnvironments() {
    var cards = state.environments.map(function (env) {
      var image = env.photo ? ' style="background-image:url(\'' + env.photo + '\')"' : '';
      return '<button type="button" class="env-card ' + (env.id === state.selectedEnvironment ? 'selected' : '') + '" data-open-environment="' + env.id + '"><span class="env-photo ' + (env.photo ? 'image' : '') + '"' + image + '></span><h2>' + env.name + '</h2><p class="description">' + env.description + '</p><div class="env-data"><div><small>ACTUAL</small><strong>' + money(env.current) + '</strong></div><div><small>FUTURO</small><strong class="future">' + money(env.future) + '</strong></div></div></button>';
    }).join('');
    var selected = selectedEnvironment();
    var deleteButton = selected ? '<button class="delete" type="button" data-delete-environment="' + selected.id + '">Eliminar ambiente</button>' : '';
    app.innerHTML = header('AMBIENTES') + '<section class="view"><p class="crumb">Ambientes</p><div class="heading-row"><div><h1>Tus ambientes</h1><p class="lead">Elige un espacio para ver a quienes lo habitan y sus cuentas.</p></div>' + deleteButton + '</div><div class="environment-grid">' + cards + '<button type="button" class="env-card new-card" data-action="add-environment"><div><span>+</span>Nuevo ambiente</div></button></div></section>' + closeApp();
  }

  function renderPeople() {
    var env = selectedEnvironment();
    var people = state.people.filter(function (person) { return person.environmentId === env.id; });
    var cards = people.map(function (person) {
      var initials = person.name.split(' ').map(function (part) { return part[0]; }).join('').slice(0, 2);
      return '<article class="person-card"><button type="button" class="ghost" data-open-person="' + person.id + '"><span class="person-avatar">' + initials + '</span><h2>' + person.name + '</h2><p>' + personAccounts(person.id).length + ' cuentas registradas</p></button><button type="button" class="delete" data-delete-person="' + person.id + '">Eliminar</button></article>';
    }).join('');
    app.innerHTML = header('PERSONAS') + '<section class="view"><p class="crumb"><button class="link-action" data-view="environments">Ambientes</button> / ' + env.name + '</p><div class="heading-row"><div><h1>Personas</h1><p class="lead">Selecciona a quien pertenece la cuenta que quieres consultar.</p></div></div><div class="person-carousel">' + cards + '<button type="button" class="person-card new-card" data-action="add-person"><div><span>+</span>Agregar persona</div></button></div></section>' + closeApp();
  }

  function transactionTime(transaction) {
    if (transaction.occurredAt) { return Number(transaction.occurredAt); }
    if (transaction.createdAt) { return Number(transaction.createdAt); }
    return Date.now();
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
      return '<button type="button" class="account-row ' + (item.id === state.selectedAccount ? 'selected' : '') + '" data-open-account="' + item.id + '"><div><h2>' + item.nickname + '</h2><p>' + item.bank + ' · ' + item.type + '</p></div><div class="money-col"><small>ACTUAL</small><strong>' + money(item.current) + '</strong><small>FUTURO ' + money(item.future) + '</small></div></button>';
    }).join('');
    var detail = account ? '<section class="account-detail"><h2>' + account.nickname + '</h2><div class="big-money">' + money(account.current) + '</div><p class="subtle">' + account.bank + ' · ' + account.type + '<br>Proyeccion ' + money(account.future) + '</p>' + accountChart(account) + '<div class="detail-actions"><button class="action" type="button" data-action="open-transactions">Movimientos</button><button class="delete" type="button" data-delete-account="' + account.id + '">Eliminar</button></div></section>' : '<section class="account-detail"><p class="subtle">Agrega una cuenta para comenzar.</p></section>';
    app.innerHTML = header('CUENTAS') + '<section class="view"><p class="crumb"><button class="link-action" data-view="people">Ambientes / ' + selectedEnvironment().name + '</button> / ' + person.name + '</p><div class="heading-row"><div><h1>Mis cuentas</h1><p class="lead">Elige una cuenta para ver sus movimientos.</p></div></div><div class="accounts-layout"><section class="accounts-list">' + rows + '<button type="button" class="account-row" data-action="add-account"><div><h2>+ Agregar cuenta</h2><p>Conecta o registra otra cuenta</p></div></button></section>' + detail + '</div></section>' + closeApp();
  }

  function renderTransactions() {
    var account = selectedAccount();
    if (!account) { view = 'accounts'; render(); return; }
    var entries = state.transactions.filter(function (item) { return item.accountId === account.id; });
    var rows = entries.map(transactionRow).join('');
    app.innerHTML = header('MOVIMIENTOS') + '<section class="view"><p class="crumb"><button class="link-action" data-view="accounts">Ambientes / ' + selectedEnvironment().name + ' / ' + selectedPerson().name + ' / ' + account.nickname + '</button></p><div class="heading-row"><div><h1>Movimientos</h1><p class="lead">' + account.nickname + ' · ' + money(account.current) + ' actuales</p></div><button class="action" type="button" data-action="add-transaction">+ Agregar movimiento</button></div><div class="transactions-toolbar"><h2>Transacciones recientes</h2><div class="filters"><div class="filter"><label for="transaction-period">Periodo</label><select id="transaction-period"><option>Este mes</option><option>Ultimos 30 dias</option><option>Esta semana</option></select></div><div class="filter"><label for="transaction-filter">Mostrar</label><select id="transaction-filter"><option value="all">Todo</option><option value="income">Ingresos</option><option value="expense">Egresos</option><option value="transfer">Transferencias</option></select></div></div></div><section class="transaction-list" id="transaction-list">' + (rows || '<p class="subtle" style="padding:18px">Aun no hay movimientos en esta cuenta.</p>') + '</section></section>' + closeApp();
  }

  function transactionRow(item) {
    var symbol = item.type === 'income' ? '+' : item.type === 'expense' ? '-' : '>';
    return '<article class="transaction-row" data-kind="' + item.type + '"><span class="transaction-icon ' + item.type + '">' + symbol + '</span><div><h2>' + item.category + '</h2><p>' + item.subcategory + ' · ' + item.payment + '</p></div><span class="date">' + item.date + '</span><span class="amount ' + item.type + '">' + (item.type === 'transfer' ? '' : symbol + ' ') + money(item.amount) + '</span><button class="delete-transaction" type="button" data-delete-transaction="' + item.id + '" aria-label="Eliminar movimiento">×</button></article>';
  }

  function modal(title, body, onReady) {
    modalRoot.innerHTML = '<div class="modal-backdrop"><form class="modal" id="modal-form"><h2>' + title + '</h2>' + body + '<div class="modal-actions"><button type="button" data-action="close-modal">Cancelar</button><button class="action modal-save" type="submit">Guardar</button></div></form></div>';
    modalRoot.querySelector('[data-action="close-modal"]').addEventListener('click', closeModal);
    if (onReady) { onReady(modalRoot.querySelector('#modal-form')); }
  }
  function closeModal() { modalRoot.innerHTML = ''; }
  function confirmDelete(label, onConfirm) {
    modalRoot.innerHTML = '<div class="modal-backdrop"><section class="modal"><h2>Eliminar ' + label + '</h2><p class="lead">Estas seguro que quieres eliminar definitivamente este elemento?</p><p class="subtle">Esta accion no se puede deshacer.</p><div class="modal-actions"><button type="button" data-action="close-modal">Cancelar</button><button class="delete" type="button" id="confirm-delete">Eliminar definitivamente</button></div></section></div>';
    modalRoot.querySelector('[data-action="close-modal"]').addEventListener('click', closeModal);
    modalRoot.querySelector('#confirm-delete').addEventListener('click', function () { onConfirm(); closeModal(); });
  }
  function deleteEnvironment(environmentId) {
    var accountIds = state.accounts.filter(function (account) { return account.environmentId === environmentId; }).map(function (account) { return account.id; });
    state.environments = state.environments.filter(function (environment) { return environment.id !== environmentId; });
    state.people = state.people.filter(function (person) { return person.environmentId !== environmentId; });
    state.accounts = state.accounts.filter(function (account) { return account.environmentId !== environmentId; });
    state.transactions = state.transactions.filter(function (transaction) { return accountIds.indexOf(transaction.accountId) === -1; });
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
    state.people = state.people.filter(function (item) { return item.id !== personId; });
    state.accounts = state.accounts.filter(function (account) { return account.personId !== personId; });
    state.transactions = state.transactions.filter(function (transaction) { return accountIds.indexOf(transaction.accountId) === -1; });
    if (state.selectedPerson === personId) { var next = state.people.find(function (item) { return item.environmentId === person.environmentId; }); state.selectedPerson = next ? next.id : ''; }
    state.selectedAccount = state.accounts.find(function (account) { return account.personId === state.selectedPerson; }) ? state.accounts.find(function (account) { return account.personId === state.selectedPerson; }).id : '';
    refreshEnvironmentStats(); save(); renderPeople();
  }
  function deleteAccount(accountId) {
    state.accounts = state.accounts.filter(function (account) { return account.id !== accountId; });
    state.transactions = state.transactions.filter(function (transaction) { return transaction.accountId !== accountId; });
    state.selectedAccount = state.accounts.find(function (account) { return account.personId === state.selectedPerson; }) ? state.accounts.find(function (account) { return account.personId === state.selectedPerson; }).id : '';
    refreshEnvironmentStats(); save(); renderAccounts();
  }
  function deleteTransaction(transactionId) {
    var transaction = state.transactions.find(function (item) { return item.id === transactionId; });
    var account = selectedAccount();
    if (!transaction || !account) { return; }
    if (transaction.type === 'income') { account.current -= transaction.amount; account.future -= transaction.amount; }
    if (transaction.type === 'expense') { account.current += transaction.amount; account.future += transaction.amount; }
    if (transaction.type === 'transfer') { account.current += transaction.amount; account.future += transaction.amount; var target = state.accounts.find(function (item) { return item.id === transaction.destinationId; }); if (target) { target.current -= transaction.amount; target.future -= transaction.amount; } }
    state.transactions = state.transactions.filter(function (item) { return item.id !== transactionId; });
    refreshEnvironmentStats(); save(); renderTransactions();
  }

  function openEnvironmentModal() {
    modal('Nuevo ambiente', '<div class="fields"><div class="field full"><label for="env-name">Nombre del ambiente</label><input id="env-name" required placeholder="Ej. Casa"></div><div class="field"><label for="env-type">Tipo</label><select id="env-type"><option>Casa</option><option>Negocio</option></select></div><div class="field full"><label for="env-description">Descripcion (opcional)</label><input id="env-description" placeholder="Para que usaras este ambiente"></div><div class="field full"><label for="env-photo">Foto del ambiente (opcional)</label><input id="env-photo" accept="image/*" type="file"></div></div>', function (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var photo = form.querySelector('#env-photo').files[0];
        var add = function (image) {
          var item = { id: id('env'), name: form.querySelector('#env-name').value, type: form.querySelector('#env-type').value, description: form.querySelector('#env-description').value, people: 0, accounts: 0, current: 0, future: 0, photo: image || '' };
          state.environments.push(item); state.selectedEnvironment = item.id; save(); closeModal(); view = 'people'; render();
        };
        if (photo) { var reader = new FileReader(); reader.onload = function () { add(reader.result); }; reader.readAsDataURL(photo); } else { add(''); }
      });
    });
  }

  function openPersonModal() {
    modal('Agregar persona', '<div class="fields"><div class="field full"><label for="person-name">Nombre</label><input id="person-name" required placeholder="Nombre y apellido"></div><div class="field full"><label for="person-photo">Foto (opcional)</label><input id="person-photo" accept="image/*" type="file"></div></div>', function (form) {
      form.addEventListener('submit', function (event) { event.preventDefault(); var item = { id: id('person'), environmentId: state.selectedEnvironment, name: form.querySelector('#person-name').value, photo: '' }; state.people.push(item); state.selectedPerson = item.id; refreshEnvironmentStats(); save(); closeModal(); renderPeople(); });
    });
  }

  function openAccountModal() {
    modal('Agregar cuenta', '<div class="fields"><div class="field"><label for="account-name">Apodo</label><input id="account-name" required placeholder="Ej. Cuenta diaria"></div><div class="field"><label for="account-bank">Banco</label><input id="account-bank" required placeholder="Nombre del banco"></div><div class="field"><label for="account-type">Tipo de cuenta</label><select id="account-type"><option>Corriente</option><option>Ahorros</option><option>Credito</option><option>Efectivo</option></select></div><div class="field"><label for="account-initial">Monto inicial (opcional)</label><input id="account-initial" min="0" type="number" value="0"></div><div class="field full"><label for="account-description">Descripcion (opcional)</label><input id="account-description" placeholder="Nota de la cuenta"></div><div class="field"><label for="account-url">Enlace web (opcional)</label><input id="account-url" type="url" placeholder="https://"></div><div class="field"><label for="account-number">Numero de cuenta (opcional)</label><input id="account-number" placeholder="0000"></div></div>', function (form) {
      form.addEventListener('submit', function (event) { event.preventDefault(); var initial = Number(form.querySelector('#account-initial').value); var item = { id: id('account'), environmentId: state.selectedEnvironment, personId: state.selectedPerson, nickname: form.querySelector('#account-name').value, bank: form.querySelector('#account-bank').value, type: form.querySelector('#account-type').value, current: initial, future: initial, initial: initial }; state.accounts.push(item); state.selectedAccount = item.id; refreshEnvironmentStats(); save(); closeModal(); renderAccounts(); });
    });
  }

  function openTransactionModal() {
    var destinations = state.accounts.filter(function (item) { return item.environmentId === state.selectedEnvironment && item.id !== state.selectedAccount; }).map(function (item) { var owner = state.people.find(function (person) { return person.id === item.personId; }); return '<option value="' + item.id + '">' + (owner ? owner.name : 'Sin persona') + ' · ' + item.nickname + '</option>'; }).join('');
    modal('Agregar movimiento', '<div class="fields"><div class="field"><label for="tx-category">Categoria</label><select id="tx-category"><option>Alimentacion</option><option>Facturas</option><option>Trabajo</option><option>Movilidad</option><option>Otros</option></select></div><div class="field"><label for="tx-subcategory">Subcategoria</label><input id="tx-subcategory" required placeholder="Ej. Electricidad"></div><div class="field"><label for="tx-type">Tipo</label><select id="tx-type"><option value="expense">Egreso</option><option value="income">Ingreso</option><option value="transfer">Transferencia</option></select></div><div class="field hidden" id="destination-field"><label for="tx-destination">Cuenta de destino</label><select id="tx-destination"><option value="">Selecciona una cuenta</option>' + destinations + '</select></div><div class="field"><label for="tx-amount">Monto</label><input id="tx-amount" min="1" required type="number" placeholder="0"></div><div class="field"><label for="tx-date">Fecha</label><input id="tx-date" type="date"></div><div class="field full"><label for="tx-payment">Tipo de pago</label><select id="tx-payment"><option>Debito</option><option>Credito</option><option>Efectivo</option><option>Pix</option></select></div><div class="field full"><label for="tx-beneficiary">Beneficiario (opcional)</label><input id="tx-beneficiary" placeholder="Persona o entidad"></div><div class="field full"><label for="tx-description">Descripcion (opcional)</label><textarea id="tx-description" placeholder="Nota adicional"></textarea></div></div>', function (form) {
      var type = form.querySelector('#tx-type'); var destination = form.querySelector('#destination-field'); var destinationSelect = form.querySelector('#tx-destination');
      type.addEventListener('change', function () { var transfer = type.value === 'transfer'; destination.classList.toggle('hidden', !transfer); destinationSelect.required = transfer; });
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var amount = Number(form.querySelector('#tx-amount').value); var current = selectedAccount(); var txType = type.value; var category = form.querySelector('#tx-category').value; var subcategory = form.querySelector('#tx-subcategory').value; var destinationId = destinationSelect.value; var dateInput = form.querySelector('#tx-date').value; var occurredAt = dateInput ? new Date(dateInput + 'T12:00:00').getTime() : Date.now();
        if (txType === 'transfer') { var target = state.accounts.find(function (item) { return item.id === destinationId; }); category = 'Transferencia'; subcategory = target ? target.nickname : subcategory; current.current -= amount; current.future -= amount; if (target) { target.current += amount; target.future += amount; } } else if (txType === 'income') { current.current += amount; current.future += amount; } else { current.current -= amount; current.future -= amount; }
        state.transactions.unshift({ id: id('tx'), accountId: current.id, category: category, subcategory: subcategory, type: txType, payment: form.querySelector('#tx-payment').value, amount: amount, date: dateInput || 'Hoy', occurredAt: occurredAt, createdAt: Date.now(), destinationId: destinationId, beneficiary: form.querySelector('#tx-beneficiary').value, description: form.querySelector('#tx-description').value });
        refreshEnvironmentStats(); save(); closeModal(); renderTransactions();
      });
    });
  }

  function applyTheme() {
    var theme = localStorage.getItem(themeKey) || 'light';
    document.body.classList.toggle('dark', theme === 'dark');
  }
  function render() {
    applyTheme();
    if (view === 'login') { renderLogin(); return; }
    if (view === 'environments') { renderEnvironments(); return; }
    if (view === 'people') { renderPeople(); return; }
    if (view === 'accounts') { renderAccounts(); return; }
    if (view === 'transactions') { renderTransactions(); }
  }

  document.addEventListener('click', function (event) {
    var target = event.target.closest('[data-action], [data-view], [data-open-environment], [data-open-person], [data-open-account], [data-delete-environment], [data-delete-person], [data-delete-account], [data-delete-transaction], [data-theme]');
    if (!target) { return; }
    if (target.dataset.theme) { localStorage.setItem(themeKey, target.dataset.theme); render(); return; }
    if (target.dataset.view) { view = target.dataset.view; render(); return; }
    if (target.dataset.openEnvironment) { state.selectedEnvironment = target.dataset.openEnvironment; var person = state.people.find(function (item) { return item.environmentId === state.selectedEnvironment; }); if (person) { state.selectedPerson = person.id; } save(); view = 'people'; render(); return; }
    if (target.dataset.openPerson) { state.selectedPerson = target.dataset.openPerson; var account = personAccounts(state.selectedPerson)[0]; if (account) { state.selectedAccount = account.id; } save(); view = 'accounts'; render(); return; }
    if (target.dataset.openAccount) { state.selectedAccount = target.dataset.openAccount; save(); renderAccounts(); return; }
    if (target.dataset.deleteEnvironment) { confirmDelete('este ambiente y todo su contenido', function () { deleteEnvironment(target.dataset.deleteEnvironment); }); return; }
    if (target.dataset.deletePerson) { confirmDelete('esta persona y sus cuentas', function () { deletePerson(target.dataset.deletePerson); }); return; }
    if (target.dataset.deleteAccount) { confirmDelete('esta cuenta y sus movimientos', function () { deleteAccount(target.dataset.deleteAccount); }); return; }
    if (target.dataset.deleteTransaction) { confirmDelete('este movimiento', function () { deleteTransaction(target.dataset.deleteTransaction); }); return; }
    var action = target.dataset.action;
    if (action === 'google-login') { localStorage.setItem(sessionKey, 'true'); view = 'environments'; render(); }
    if (action === 'account-menu' || action === 'profile') { var menu = document.getElementById('account-menu'); if (menu) { menu.classList.toggle('open'); } }
    if (action === 'logout') { localStorage.removeItem(sessionKey); view = 'login'; render(); }
    if (action === 'switch-user' || action === 'new-user') { localStorage.removeItem(sessionKey); view = 'login'; render(); }
    if (action === 'add-environment') { openEnvironmentModal(); }
    if (action === 'add-person') { openPersonModal(); }
    if (action === 'add-account') { openAccountModal(); }
    if (action === 'open-transactions') { view = 'transactions'; render(); }
    if (action === 'add-transaction') { openTransactionModal(); }
  });
  document.addEventListener('submit', function (event) { if (event.target.id === 'login-form') { event.preventDefault(); localStorage.setItem(sessionKey, 'true'); view = 'environments'; render(); } });
  document.addEventListener('change', function (event) {
    if (event.target.id === 'transaction-filter') { document.querySelectorAll('.transaction-row').forEach(function (row) { row.classList.toggle('hidden', event.target.value !== 'all' && row.dataset.kind !== event.target.value); }); }
    if (event.target.id === 'account-chart-metric' || event.target.id === 'account-chart-period') {
      state.accountChart = state.accountChart || { metric: 'balance', period: 'month' };
      if (event.target.id === 'account-chart-metric') { state.accountChart.metric = event.target.value; }
      if (event.target.id === 'account-chart-period') { state.accountChart.period = event.target.value; }
      save(); renderAccounts();
    }
  });
  render();
}());
