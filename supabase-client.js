(function () {
  'use strict';

  var config = window.CUANTA_SUPABASE || {};
  var factory = window.supabase && window.supabase.createClient;
  if (!factory || !/^https:\/\/[a-z0-9]+\.supabase\.co$/i.test(config.url || '') || !config.publishableKey) { return; }

  var client = factory(config.url, config.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  var lastRelationalState = null;
  var relationalAvailable = null;

  function requireData(result) {
    if (result.error) { throw result.error; }
    return result.data;
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value == null ? null : value));
  }

  function isUuid(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
  }

  function uuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') { return window.crypto.randomUUID(); }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (character) {
      var random = Math.random() * 16 | 0;
      return (character === 'x' ? random : random & 3 | 8).toString(16);
    });
  }

  function mapId(value, mapping) {
    return mapping[value] || value || '';
  }

  function migrateLegacyIds(input) {
    var state = clone(input || {});
    var collections = ['environments', 'people', 'accounts', 'transactions', 'scheduledTransactions'];
    var maps = {};
    var needsMigration = collections.some(function (collection) {
      return (state[collection] || []).some(function (item) { return !isUuid(item.id); });
    });
    if (!needsMigration) { state.dataVersion = 2; return state; }

    collections.forEach(function (collection) {
      maps[collection] = {};
      (state[collection] || []).forEach(function (item) { maps[collection][item.id] = isUuid(item.id) ? item.id : uuid(); });
    });
    (state.environments || []).forEach(function (item) { item.id = mapId(item.id, maps.environments); });
    (state.people || []).forEach(function (item) {
      item.id = mapId(item.id, maps.people);
      item.environmentId = mapId(item.environmentId, maps.environments);
    });
    (state.accounts || []).forEach(function (item) {
      item.id = mapId(item.id, maps.accounts);
      item.environmentId = mapId(item.environmentId, maps.environments);
      item.personId = mapId(item.personId, maps.people);
    });
    (state.transactions || []).forEach(function (item) {
      item.id = mapId(item.id, maps.transactions);
      item.accountId = mapId(item.accountId, maps.accounts);
      item.destinationId = mapId(item.destinationId, maps.accounts);
      if (item.scheduleOccurrenceId && !isUuid(item.scheduleOccurrenceId)) { item.scheduleOccurrenceId = uuid(); }
    });
    (state.scheduledTransactions || []).forEach(function (item) {
      item.id = mapId(item.id, maps.scheduledTransactions);
      item.accountId = mapId(item.accountId, maps.accounts);
      item.destinationId = mapId(item.destinationId, maps.accounts);
    });
    state.selectedEnvironment = mapId(state.selectedEnvironment, maps.environments);
    state.selectedPerson = mapId(state.selectedPerson, maps.people);
    state.selectedAccount = mapId(state.selectedAccount, maps.accounts);
    state.dataVersion = 2;
    return state;
  }

  function currentUser() {
    return client.auth.getSession().then(function (result) {
      var data = requireData(result);
      return data.session ? data.session.user : null;
    });
  }

  function paymentToDatabase(value) {
    var normalized = String(value || '').toLowerCase();
    if (normalized === 'debito' || normalized === 'débito' || normalized === 'debit') { return 'debit'; }
    if (normalized === 'credito' || normalized === 'crédito' || normalized === 'credit') { return 'credit'; }
    if (normalized === 'efectivo' || normalized === 'cash') { return 'cash'; }
    if (normalized === 'pix') { return 'pix'; }
    return null;
  }

  function paymentFromDatabase(value) {
    return { debit: 'Debito', credit: 'Credito', cash: 'Efectivo', pix: 'Pix' }[value] || '';
  }

  function environmentKind(value) {
    return /negocio|business/i.test(String(value || '')) ? 'business' : 'home';
  }

  function accountTypeToDatabase(value) {
    var normalized = String(value || '').toLowerCase();
    if (/corriente|checking/.test(normalized)) { return 'checking'; }
    if (/ahorro|savings/.test(normalized)) { return 'savings'; }
    if (/credito|crédito|credit/.test(normalized)) { return 'credit'; }
    if (/efectivo|cash/.test(normalized)) { return 'cash'; }
    if (/inversion|inversión|investment/.test(normalized)) { return 'investment'; }
    return 'other';
  }

  function accountTypeFromDatabase(value) {
    return { checking: 'Corriente', savings: 'Ahorros', credit: 'Credito', cash: 'Efectivo', investment: 'Inversion', other: 'Otra' }[value] || 'Otra';
  }

  function preferencesFromState(state) {
    var environmentPhotos = {};
    var peoplePhotos = {};
    (state.environments || []).forEach(function (item) { if (item.photo) { environmentPhotos[item.id] = item.photo; } });
    (state.people || []).forEach(function (item) { if (item.photo) { peoplePhotos[item.id] = item.photo; } });
    return {
      dataVersion: 2,
      relationalReady: state.relationalReady === true,
      user: state.user || { name: '' },
      selectedEnvironment: state.selectedEnvironment || '',
      selectedPerson: state.selectedPerson || '',
      selectedAccount: state.selectedAccount || '',
      demoDataRemoved: state.demoDataRemoved !== false,
      accountChart: state.accountChart || null,
      transactionPeriod: state.transactionPeriod || 'month',
      transactionKind: state.transactionKind || 'all',
      analysis: state.analysis || null,
      notifications: state.notifications || null,
      budgets: state.budgets || [],
      savedViews: state.savedViews || [],
      media: { environments: environmentPhotos, people: peoplePhotos }
    };
  }

  async function loadPreferenceState(userId) {
    var result = await client.from('app_states').select('state').eq('user_id', userId).maybeSingle();
    var data = requireData(result);
    return data ? data.state : null;
  }

  async function savePreferenceState(userId, state) {
    requireData(await client.from('app_states').upsert({
      user_id: userId,
      state: preferencesFromState(state),
      updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' }));
  }

  async function saveFullState(userId, state) {
    requireData(await client.from('app_states').upsert({
      user_id: userId,
      state: state,
      updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' }));
    return state;
  }

  function mergePreferences(state, preferences) {
    var merged = Object.assign({}, preferences || {}, state);
    var media = preferences && preferences.media ? preferences.media : {};
    var environmentPhotos = media.environments || {};
    var peoplePhotos = media.people || {};
    merged.environments.forEach(function (item) { item.photo = environmentPhotos[item.id] || ''; });
    merged.people.forEach(function (item) { item.photo = peoplePhotos[item.id] || ''; });
    merged.budgets = Array.isArray(state.budgets) && state.budgets.length ? state.budgets : (Array.isArray(preferences && preferences.budgets) ? preferences.budgets : []);
    merged.savedViews = Array.isArray(state.savedViews) && state.savedViews.length ? state.savedViews : (Array.isArray(preferences && preferences.savedViews) ? preferences.savedViews : []);
    merged.dataVersion = 2;
    return merged;
  }

  async function loadRelationalState(userId, preferences) {
    try {
      var environmentResult = await client.from('environments').select('id,name,type,description,photo_path,created_at').order('created_at');
      var environments = requireData(environmentResult) || [];
      relationalAvailable = true;
      if (!environments.length) { return null; }

    var results = await Promise.all([
      client.from('people').select('id,environment_id,name,photo_path,created_at').order('created_at'),
      client.from('accounts').select('id,environment_id,person_id,nickname,bank,account_type,initial_balance_cents,description,account_url,account_number_last4,created_at').order('created_at'),
      client.from('financial_transactions').select('id,environment_id,source_account_id,destination_account_id,schedule_occurrence_id,kind,amount_cents,category,subcategory,payment_method,beneficiary,description,occurred_on,created_at').order('occurred_on', { ascending: false }),
      client.from('scheduled_movements').select('id,environment_id,account_id,destination_account_id,category,subcategory,kind,amount_cents,payment_method,beneficiary,description,starts_on,frequency,active,created_at').order('created_at'),
      client.from('scheduled_occurrences').select('id,scheduled_movement_id,occurrence_date,state'),
      client.from('account_balances').select('account_id,current_balance_cents'),
      client.from('budgets').select('id,environment_id,category,period_kind,starts_on,amount_cents').order('starts_on', { ascending: false }),
      client.from('saved_analysis_views').select('id,name,config,created_at').order('created_at')
    ]);
    var people = requireData(results[0]) || [];
    var accounts = requireData(results[1]) || [];
    var transactions = requireData(results[2]) || [];
    var schedules = requireData(results[3]) || [];
    var occurrences = requireData(results[4]) || [];
    var balances = requireData(results[5]) || [];
    var budgets = requireData(results[6]) || [];
    var savedViews = requireData(results[7]) || [];
    var balanceByAccount = {};
    balances.forEach(function (item) { balanceByAccount[item.account_id] = Number(item.current_balance_cents || 0) / 100; });
    var occurrencesBySchedule = {};
    occurrences.forEach(function (item) {
      occurrencesBySchedule[item.scheduled_movement_id] = occurrencesBySchedule[item.scheduled_movement_id] || [];
      occurrencesBySchedule[item.scheduled_movement_id].push(item);
    });

      var state = {
      user: { name: preferences && preferences.user ? preferences.user.name : '' },
      selectedEnvironment: preferences && preferences.selectedEnvironment || '',
      selectedPerson: preferences && preferences.selectedPerson || '',
      selectedAccount: preferences && preferences.selectedAccount || '',
      environments: environments.map(function (item) {
        return { id: item.id, name: item.name, type: item.type === 'business' ? 'Negocio' : 'Casa', description: item.description || '', photo: '' };
      }),
      people: people.map(function (item) { return { id: item.id, environmentId: item.environment_id, name: item.name, photo: '' }; }),
      accounts: accounts.map(function (item) {
        return { id: item.id, environmentId: item.environment_id, personId: item.person_id, nickname: item.nickname, bank: item.bank || '', type: accountTypeFromDatabase(item.account_type), initial: Number(item.initial_balance_cents || 0) / 100, current: balanceByAccount[item.id] == null ? Number(item.initial_balance_cents || 0) / 100 : balanceByAccount[item.id], future: 0, description: item.description || '', url: item.account_url || '', number: item.account_number_last4 || '' };
      }),
      transactions: transactions.map(function (item) {
        return { id: item.id, accountId: item.source_account_id, destinationId: item.destination_account_id || '', scheduleOccurrenceId: item.schedule_occurrence_id || '', type: item.kind, amount: Number(item.amount_cents || 0) / 100, category: item.category || '', subcategory: item.subcategory || '', payment: paymentFromDatabase(item.payment_method), beneficiary: item.beneficiary || '', description: item.description || '', date: item.occurred_on, occurredAt: new Date(item.occurred_on + 'T12:00:00').getTime(), createdAt: new Date(item.created_at).getTime() };
      }),
      scheduledTransactions: schedules.map(function (item) {
        var scheduleOccurrences = occurrencesBySchedule[item.id] || [];
        var occurrenceIds = {};
        scheduleOccurrences.forEach(function (occurrence) { occurrenceIds[occurrence.occurrence_date] = occurrence.id; });
        return { id: item.id, accountId: item.account_id, destinationId: item.destination_account_id || '', category: item.category || '', subcategory: item.subcategory || '', type: item.kind, amount: Number(item.amount_cents || 0) / 100, payment: paymentFromDatabase(item.payment_method), beneficiary: item.beneficiary || '', description: item.description || '', date: item.starts_on, recurrence: item.frequency === 'once' ? 'none' : item.frequency, active: item.active !== false, appliedDates: scheduleOccurrences.filter(function (occurrence) { return occurrence.state === 'posted'; }).map(function (occurrence) { return occurrence.occurrence_date; }), skippedDates: scheduleOccurrences.filter(function (occurrence) { return occurrence.state === 'skipped'; }).map(function (occurrence) { return occurrence.occurrence_date; }), occurrenceIds: occurrenceIds, createdAt: new Date(item.created_at).getTime() };
      }),
      budgets: budgets.map(function (item) { return { id: item.id, environmentId: item.environment_id, category: item.category, periodKind: item.period_kind, startsOn: item.starts_on, amount: Number(item.amount_cents || 0) / 100 }; }),
      savedViews: savedViews.map(function (item) { return { id: item.id, name: item.name, config: item.config || {}, createdAt: new Date(item.created_at).getTime() }; }),
      demoDataRemoved: true
    };
      state = mergePreferences(state, preferences || {});
      lastRelationalState = clone(state);
      return state;
    } catch (error) {
      console.warn('La sincronizacion relacional no esta disponible; se usara app_states.', error);
      relationalAvailable = false;
      lastRelationalState = null;
      return null;
    }
  }

  function ids(items) {
    return new Set((items || []).map(function (item) { return item.id; }));
  }

  function missingIds(previousItems, currentItems) {
    var current = ids(currentItems);
    return (previousItems || []).filter(function (item) { return !current.has(item.id); }).map(function (item) { return item.id; });
  }

  async function removeRows(table, rowIds) {
    if (!rowIds.length) { return; }
    requireData(await client.from(table).delete().in('id', rowIds));
  }

  async function upsertRows(table, rows) {
    if (!rows.length) { return; }
    requireData(await client.from(table).upsert(rows, { onConflict: 'id' }));
  }

  async function saveRelationalState(userId, input) {
    var state = migrateLegacyIds(input);
    var previous = lastRelationalState || { environments: [], people: [], accounts: [], transactions: [], scheduledTransactions: [], budgets: [], savedViews: [] };

    await removeRows('financial_transactions', missingIds(previous.transactions, state.transactions));
    await removeRows('budgets', missingIds(previous.budgets, state.budgets));
    await removeRows('saved_analysis_views', missingIds(previous.savedViews, state.savedViews));
    await removeRows('scheduled_movements', missingIds(previous.scheduledTransactions, state.scheduledTransactions));
    await removeRows('accounts', missingIds(previous.accounts, state.accounts));
    await removeRows('people', missingIds(previous.people, state.people));
    await removeRows('environments', missingIds(previous.environments, state.environments));

    await upsertRows('environments', (state.environments || []).map(function (item) {
      return { id: item.id, creator_id: userId, name: item.name, type: environmentKind(item.type), description: item.description || null, photo_path: null };
    }));
    await upsertRows('people', (state.people || []).map(function (item) {
      return { id: item.id, environment_id: item.environmentId, name: item.name, photo_path: null };
    }));
    await upsertRows('accounts', (state.accounts || []).map(function (item) {
      return { id: item.id, environment_id: item.environmentId, person_id: item.personId, nickname: item.nickname, bank: item.bank || null, account_type: accountTypeToDatabase(item.type), initial_balance_cents: Math.round(Number(item.initial || 0) * 100), description: item.description || null, account_url: item.url || null, account_number_last4: item.number ? String(item.number).slice(-4) : null };
    }));
    await upsertRows('scheduled_movements', (state.scheduledTransactions || []).map(function (item) {
      var source = (state.accounts || []).find(function (account) { return account.id === item.accountId; });
      return { id: item.id, environment_id: source ? source.environmentId : null, creator_id: userId, unique_key: item.id, account_id: item.accountId, destination_account_id: item.type === 'transfer' ? item.destinationId : null, category: item.type === 'transfer' ? 'Transferencia' : item.category, subcategory: item.subcategory || null, kind: item.type, amount_cents: Math.round(Number(item.amount || 0) * 100), payment_method: paymentToDatabase(item.payment), beneficiary: item.beneficiary || null, description: item.description || null, starts_on: item.date, frequency: item.recurrence === 'none' ? 'once' : item.recurrence, active: item.active !== false };
    }));

    var occurrenceRows = [];
    (state.scheduledTransactions || []).forEach(function (schedule) {
      schedule.occurrenceIds = schedule.occurrenceIds || {};
      (schedule.appliedDates || []).forEach(function (date) {
        schedule.occurrenceIds[date] = schedule.occurrenceIds[date] || uuid();
        var source = (state.accounts || []).find(function (account) { return account.id === schedule.accountId; });
        occurrenceRows.push({ id: schedule.occurrenceIds[date], scheduled_movement_id: schedule.id, environment_id: source ? source.environmentId : null, occurrence_date: date, state: 'posted' });
      });
      (schedule.skippedDates || []).forEach(function (date) {
        schedule.occurrenceIds[date] = schedule.occurrenceIds[date] || uuid();
        var source = (state.accounts || []).find(function (account) { return account.id === schedule.accountId; });
        occurrenceRows.push({ id: schedule.occurrenceIds[date], scheduled_movement_id: schedule.id, environment_id: source ? source.environmentId : null, occurrence_date: date, state: 'skipped' });
      });
    });
    await upsertRows('scheduled_occurrences', occurrenceRows);
    await upsertRows('financial_transactions', (state.transactions || []).map(function (item) {
      var source = (state.accounts || []).find(function (account) { return account.id === item.accountId; });
      return { id: item.id, environment_id: source ? source.environmentId : null, source_account_id: item.accountId, destination_account_id: item.type === 'transfer' ? item.destinationId : null, schedule_occurrence_id: item.scheduleOccurrenceId || null, kind: item.type, amount_cents: Math.round(Number(item.amount || 0) * 100), category: item.type === 'transfer' ? 'Transferencia' : item.category, subcategory: item.subcategory || null, payment_method: paymentToDatabase(item.payment), beneficiary: item.beneficiary || null, description: item.description || null, occurred_on: item.date, creator_id: userId };
    }));
    await upsertRows('budgets', (state.budgets || []).map(function (item) {
      return { id: item.id, user_id: userId, environment_id: item.environmentId, category: item.category, period_kind: item.periodKind || 'monthly', starts_on: item.startsOn, amount_cents: Math.round(Number(item.amount || 0) * 100) };
    }));
    await upsertRows('saved_analysis_views', (state.savedViews || []).map(function (item) {
      return { id: item.id, user_id: userId, name: item.name, config: item.config || {} };
    }));
    await savePreferenceState(userId, state);
    lastRelationalState = clone(state);
    return state;
  }

  window.CuantaRemote = {
    getSession: async function () { return requireData(await client.auth.getSession()).session; },
    signIn: async function (email, password) { return requireData(await client.auth.signInWithPassword({ email: email, password: password })).session; },
    signUp: async function (email, password, name) {
      return requireData(await client.auth.signUp({ email: email, password: password, options: { data: { full_name: name || email.split('@')[0] }, emailRedirectTo: window.location.origin + window.location.pathname } }));
    },
    signInWithGoogle: async function () {
      return requireData(await client.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin + window.location.pathname,
          queryParams: {
            prompt: 'consent select_account'
          }
        }
      }));
    },
    signOut: async function () { requireData(await client.auth.signOut({ scope: 'local' })); },
    loadState: async function () {
      var user = await currentUser();
      if (!user) { throw new Error('Debes iniciar sesion.'); }
      var preferences = await loadPreferenceState(user.id);
      if (!preferences || preferences.relationalReady !== true) {
        relationalAvailable = false;
        lastRelationalState = null;
        if (preferences && Array.isArray(preferences.environments)) {
          return migrateLegacyIds(preferences);
        }
        return mergePreferences({ environments: [], people: [], accounts: [], transactions: [], scheduledTransactions: [], user: { name: '' }, selectedEnvironment: '', selectedPerson: '', selectedAccount: '', demoDataRemoved: true }, preferences || {});
      }
      var relational = await loadRelationalState(user.id, preferences);
      if (relational) { return relational; }
      if (preferences && Array.isArray(preferences.environments)) {
        var migrated = migrateLegacyIds(preferences);
        if (relationalAvailable !== false) {
          try {
            await saveRelationalState(user.id, migrated);
          } catch (error) {
            console.warn('No se pudo migrar al esquema relacional; se conservara app_states.', error);
            relationalAvailable = false;
            await saveFullState(user.id, migrated);
          }
        }
        return migrated;
      }
      return mergePreferences({ environments: [], people: [], accounts: [], transactions: [], scheduledTransactions: [], user: { name: '' }, selectedEnvironment: '', selectedPerson: '', selectedAccount: '', demoDataRemoved: true }, preferences || {});
    },
    saveState: async function (state) {
      var user = await currentUser();
      if (!user) { throw new Error('Debes iniciar sesion.'); }
      if (relationalAvailable === false) { return saveFullState(user.id, state); }
      try {
        return await saveRelationalState(user.id, state);
      } catch (error) {
        console.warn('No se pudo guardar en el esquema relacional; se conservara app_states.', error);
        relationalAvailable = false;
        lastRelationalState = null;
        return saveFullState(user.id, state);
      }
    }
  };
}());
