'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const rootDirectory = __dirname;
const dataDirectory = process.env.CUANTA_DATA_DIR || path.join(rootDirectory, 'data');
const databasePath = path.join(dataDirectory, 'cuanta.db');
const port = Number(process.env.PORT) || 4173;
const host = process.env.HOST || '127.0.0.1';
const maximumBodySize = 20 * 1024 * 1024;

fs.mkdirSync(dataDirectory, { recursive: true });

const database = new DatabaseSync(databasePath);
database.exec('PRAGMA foreign_keys = ON;');
database.exec('PRAGMA journal_mode = WAL;');
database.exec('PRAGMA busy_timeout = 5000;');
database.exec(`
  create table if not exists app_meta (
    key text primary key,
    value text not null
  );

  create table if not exists environments (
    id text primary key,
    name text not null,
    type text not null,
    description text not null default '',
    photo text not null default ''
  );

  create table if not exists people (
    id text primary key,
    environment_id text not null references environments(id) on delete cascade,
    name text not null,
    photo text not null default ''
  );

  create table if not exists accounts (
    id text primary key,
    environment_id text not null references environments(id) on delete cascade,
    person_id text not null references people(id) on delete cascade,
    nickname text not null,
    bank text not null default '',
    type text not null default '',
    initial_amount real not null default 0,
    current_amount real not null default 0,
    future_amount real not null default 0,
    description text not null default '',
    url text not null default '',
    account_number text not null default ''
  );

  create table if not exists financial_transactions (
    id text primary key,
    account_id text not null references accounts(id) on delete cascade,
    destination_id text references accounts(id) on delete restrict,
    type text not null check (type in ('income', 'expense', 'transfer')),
    amount real not null check (amount > 0),
    category text not null,
    subcategory text not null default '',
    payment text not null default '',
    beneficiary text not null default '',
    description text not null default '',
    transaction_date text not null,
    occurred_at integer,
    created_at integer
  );

  create table if not exists scheduled_transactions (
    id text primary key,
    account_id text not null references accounts(id) on delete cascade,
    destination_id text references accounts(id) on delete restrict,
    category text not null,
    subcategory text not null default '',
    type text not null check (type in ('income', 'expense', 'transfer')),
    amount real not null check (amount > 0),
    start_date text not null,
    recurrence text not null check (recurrence in ('none', 'weekly', 'monthly')),
    payment text not null default '',
    beneficiary text not null default '',
    description text not null default '',
    active integer not null default 1 check (active in (0, 1)),
    applied_dates text not null default '[]',
    skipped_dates text not null default '[]',
    created_at integer
  );

  create index if not exists people_environment_idx on people(environment_id);
  create index if not exists accounts_environment_idx on accounts(environment_id);
  create index if not exists accounts_person_idx on accounts(person_id);
  create index if not exists transactions_account_idx on financial_transactions(account_id);
  create index if not exists transactions_destination_idx on financial_transactions(destination_id);
  create index if not exists schedules_account_idx on scheduled_transactions(account_id);
`);

const scheduleDefinition = database.prepare("select sql from sqlite_master where type = 'table' and name = 'scheduled_transactions'").get();
if (scheduleDefinition && (!scheduleDefinition.sql.includes('destination_id') || !scheduleDefinition.sql.includes("'transfer'"))) {
  database.pragma('foreign_keys = OFF');
  database.exec(`
    begin immediate;
    alter table scheduled_transactions rename to scheduled_transactions_legacy;
    create table scheduled_transactions (
      id text primary key,
      account_id text not null references accounts(id) on delete cascade,
      destination_id text references accounts(id) on delete restrict,
      category text not null,
      subcategory text not null default '',
      type text not null check (type in ('income', 'expense', 'transfer')),
      amount real not null check (amount > 0),
      start_date text not null,
      recurrence text not null check (recurrence in ('none', 'weekly', 'monthly')),
      payment text not null default '',
      beneficiary text not null default '',
      description text not null default '',
      active integer not null default 1 check (active in (0, 1)),
      applied_dates text not null default '[]',
      skipped_dates text not null default '[]',
      created_at integer
    );
    insert into scheduled_transactions(id, account_id, category, subcategory, type, amount, start_date, recurrence, payment, beneficiary, description, active, applied_dates, skipped_dates, created_at)
      select id, account_id, category, subcategory, type, amount, start_date, recurrence, payment, beneficiary, description, active, applied_dates, skipped_dates, created_at from scheduled_transactions_legacy;
    drop table scheduled_transactions_legacy;
    commit;
  `);
  database.pragma('foreign_keys = ON');
}
database.exec('create index if not exists schedules_account_idx on scheduled_transactions(account_id); create index if not exists schedules_destination_idx on scheduled_transactions(destination_id);');

const statements = {
  meta: database.prepare('insert into app_meta(key, value) values (?, ?) on conflict(key) do update set value = excluded.value'),
  environment: database.prepare('insert into environments(id, name, type, description, photo) values (?, ?, ?, ?, ?)'),
  person: database.prepare('insert into people(id, environment_id, name, photo) values (?, ?, ?, ?)'),
  account: database.prepare('insert into accounts(id, environment_id, person_id, nickname, bank, type, initial_amount, current_amount, future_amount, description, url, account_number) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
  transaction: database.prepare('insert into financial_transactions(id, account_id, destination_id, type, amount, category, subcategory, payment, beneficiary, description, transaction_date, occurred_at, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
  schedule: database.prepare('insert into scheduled_transactions(id, account_id, destination_id, category, subcategory, type, amount, start_date, recurrence, payment, beneficiary, description, active, applied_dates, skipped_dates, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function text(value, maximumLength = 5000) {
  const result = String(value == null ? '' : value);
  if (result.length > maximumLength) { throw new HttpError(400, 'Un campo supera el tamano permitido.'); }
  return result;
}

function identifier(value) {
  const result = text(value, 120);
  if (!result || !/^[a-zA-Z0-9_-]+$/.test(result)) { throw new HttpError(400, 'Se encontro un identificador invalido.'); }
  return result;
}

function number(value, fallback = 0) {
  const result = Number(value);
  return Number.isFinite(result) ? result : fallback;
}

function timestamp(value) {
  if (value == null || value === '') { return null; }
  const result = Number(value);
  return Number.isSafeInteger(result) ? result : null;
}

function date(value) {
  const result = text(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) { throw new HttpError(400, 'Se encontro una fecha invalida.'); }
  return result;
}

function array(value, name, maximumLength) {
  if (!Array.isArray(value)) { throw new HttpError(400, name + ' debe ser una lista.'); }
  if (value.length > maximumLength) { throw new HttpError(400, name + ' supera el limite permitido.'); }
  return value;
}

function jsonValue(value, fallback, maximumLength = 100000) {
  const serialized = JSON.stringify(value == null ? fallback : value);
  if (!serialized || serialized.length > maximumLength) { throw new HttpError(400, 'La configuracion supera el limite permitido.'); }
  return JSON.parse(serialized);
}

function validateState(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) { throw new HttpError(400, 'El estado de la aplicacion no es valido.'); }

  const environments = array(input.environments, 'Ambientes', 1000);
  const people = array(input.people, 'Personas', 10000);
  const accounts = array(input.accounts, 'Cuentas', 10000);
  const transactions = array(input.transactions, 'Movimientos', 50000);
  const schedules = array(input.scheduledTransactions || [], 'Programaciones', 10000);
  const budgets = array(input.budgets || [], 'Presupuestos', 10000);
  const savedViews = array(input.savedViews || [], 'Vistas guardadas', 1000);

  const environmentIds = new Set();
  environments.forEach((item) => {
    const itemId = identifier(item.id);
    if (environmentIds.has(itemId)) { throw new HttpError(400, 'Hay ambientes duplicados.'); }
    environmentIds.add(itemId);
  });

  const peopleById = new Map();
  people.forEach((item) => {
    const itemId = identifier(item.id);
    const environmentId = identifier(item.environmentId);
    if (!environmentIds.has(environmentId) || peopleById.has(itemId)) { throw new HttpError(400, 'Una persona tiene una relacion invalida.'); }
    peopleById.set(itemId, environmentId);
  });

  const accountsById = new Map();
  accounts.forEach((item) => {
    const itemId = identifier(item.id);
    const environmentId = identifier(item.environmentId);
    const personId = identifier(item.personId);
    if (!environmentIds.has(environmentId) || peopleById.get(personId) !== environmentId || accountsById.has(itemId)) {
      throw new HttpError(400, 'Una cuenta tiene una relacion invalida.');
    }
    accountsById.set(itemId, environmentId);
  });

  const transactionIds = new Set();
  transactions.forEach((item) => {
    const itemId = identifier(item.id);
    const accountId = identifier(item.accountId);
    const kind = text(item.type, 20);
    if (transactionIds.has(itemId) || !accountsById.has(accountId) || !['income', 'expense', 'transfer'].includes(kind) || number(item.amount) <= 0) {
      throw new HttpError(400, 'Un movimiento no es valido.');
    }
    transactionIds.add(itemId);
    if (kind === 'transfer') {
      const destinationId = identifier(item.destinationId);
      if (destinationId === accountId || accountsById.get(destinationId) !== accountsById.get(accountId)) {
        throw new HttpError(400, 'Una transferencia tiene un destino invalido.');
      }
    } else if (item.destinationId) {
      throw new HttpError(400, 'Solo una transferencia puede tener cuenta de destino.');
    }
  });

  const scheduleIds = new Set();
  schedules.forEach((item) => {
    const itemId = identifier(item.id);
    const accountId = identifier(item.accountId);
    if (scheduleIds.has(itemId) || !accountsById.has(accountId) || !['income', 'expense', 'transfer'].includes(item.type) || !['none', 'weekly', 'monthly'].includes(item.recurrence) || number(item.amount) <= 0) {
      throw new HttpError(400, 'Una programacion no es valida.');
    }
    if (item.type === 'transfer') {
      const destinationId = identifier(item.destinationId);
      if (destinationId === accountId || accountsById.get(destinationId) !== accountsById.get(accountId)) { throw new HttpError(400, 'Una transferencia programada tiene un destino invalido.'); }
    } else if (item.destinationId) { throw new HttpError(400, 'Solo una transferencia programada puede tener destino.'); }
    scheduleIds.add(itemId);
    array(item.appliedDates || [], 'Fechas aplicadas', 5000).forEach(date);
    array(item.skippedDates || [], 'Fechas omitidas', 5000).forEach(date);
  });

  const budgetIds = new Set();
  budgets.forEach((item) => {
    const itemId = identifier(item.id);
    if (budgetIds.has(itemId) || !environmentIds.has(identifier(item.environmentId)) || number(item.amount) <= 0) {
      throw new HttpError(400, 'Un presupuesto no es valido.');
    }
    budgetIds.add(itemId);
    text(item.category, 80);
    date(item.startsOn);
  });
  const viewIds = new Set();
  savedViews.forEach((item) => {
    const itemId = identifier(item.id);
    if (viewIds.has(itemId)) { throw new HttpError(400, 'Hay vistas guardadas duplicadas.'); }
    viewIds.add(itemId);
    text(item.name, 80);
    jsonValue(item.config, {}, 20000);
  });

  return {
    environments, people, accounts, transactions, schedules,
    budgets: jsonValue(budgets, [], 500000),
    savedViews: jsonValue(savedViews, [], 250000),
    analysis: jsonValue(input.analysis, {}, 20000),
    notifications: jsonValue(input.notifications, {}, 20000)
  };
}

function replaceState(input) {
  const validated = validateState(input);
  database.exec('begin immediate;');
  try {
    database.exec('delete from scheduled_transactions; delete from financial_transactions; delete from accounts; delete from people; delete from environments; delete from app_meta;');

    validated.environments.forEach((item) => statements.environment.run(identifier(item.id), text(item.name, 80), text(item.type, 30), text(item.description), text(item.photo, 4 * 1024 * 1024)));
    validated.people.forEach((item) => statements.person.run(identifier(item.id), identifier(item.environmentId), text(item.name, 100), text(item.photo, 4 * 1024 * 1024)));
    validated.accounts.forEach((item) => statements.account.run(identifier(item.id), identifier(item.environmentId), identifier(item.personId), text(item.nickname, 100), text(item.bank, 100), text(item.type, 50), number(item.initial), number(item.current), number(item.future), text(item.description), text(item.url, 2000), text(item.number, 200)));
    validated.transactions.forEach((item) => statements.transaction.run(identifier(item.id), identifier(item.accountId), item.type === 'transfer' ? identifier(item.destinationId) : null, item.type, number(item.amount), text(item.category, 80), text(item.subcategory, 100), text(item.payment, 50), text(item.beneficiary, 200), text(item.description), date(item.date), timestamp(item.occurredAt), timestamp(item.createdAt)));
    validated.schedules.forEach((item) => statements.schedule.run(identifier(item.id), identifier(item.accountId), item.type === 'transfer' ? identifier(item.destinationId) : null, text(item.category, 80), text(item.subcategory, 100), item.type, number(item.amount), date(item.date), item.recurrence, text(item.payment, 50), text(item.beneficiary, 200), text(item.description), item.active === false ? 0 : 1, JSON.stringify(item.appliedDates || []), JSON.stringify(item.skippedDates || []), timestamp(item.createdAt)));

    const metadata = {
      user: input.user && typeof input.user === 'object' ? { name: text(input.user.name, 100) } : { name: '' },
      selectedEnvironment: text(input.selectedEnvironment, 120),
      selectedPerson: text(input.selectedPerson, 120),
      selectedAccount: text(input.selectedAccount, 120),
      demoDataRemoved: input.demoDataRemoved !== false,
      accountChart: input.accountChart || null,
      transactionPeriod: text(input.transactionPeriod, 30),
      transactionKind: text(input.transactionKind, 30),
      analysis: validated.analysis,
      budgets: validated.budgets,
      savedViews: validated.savedViews,
      notifications: validated.notifications
    };
    statements.meta.run('state', JSON.stringify(metadata));
    statements.meta.run('initialized', 'true');
    statements.meta.run('updatedAt', new Date().toISOString());
    database.exec('commit;');
  } catch (error) {
    database.exec('rollback;');
    throw error;
  }
}

function readState() {
  const initialized = database.prepare("select value from app_meta where key = 'initialized'").get();
  if (!initialized) { return null; }
  const metadataRow = database.prepare("select value from app_meta where key = 'state'").get();
  const metadata = metadataRow ? JSON.parse(metadataRow.value) : {};

  return Object.assign({}, metadata, {
    environments: database.prepare('select id, name, type, description, photo from environments order by rowid').all(),
    people: database.prepare('select id, environment_id as environmentId, name, photo from people order by rowid').all(),
    accounts: database.prepare('select id, environment_id as environmentId, person_id as personId, nickname, bank, type, initial_amount as initial, current_amount as current, future_amount as future, description, url, account_number as number from accounts order by rowid').all(),
    transactions: database.prepare("select id, account_id as accountId, coalesce(destination_id, '') as destinationId, type, amount, category, subcategory, payment, beneficiary, description, transaction_date as date, occurred_at as occurredAt, created_at as createdAt from financial_transactions order by rowid desc").all(),
    scheduledTransactions: database.prepare("select id, account_id as accountId, coalesce(destination_id, '') as destinationId, category, subcategory, type, amount, start_date as date, recurrence, payment, beneficiary, description, active, applied_dates as appliedDates, skipped_dates as skippedDates, created_at as createdAt from scheduled_transactions order by rowid").all().map((item) => Object.assign(item, { active: Boolean(item.active), appliedDates: JSON.parse(item.appliedDates), skippedDates: JSON.parse(item.skippedDates) }))
  });
}

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  response.end(body);
}

async function readJson(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maximumBodySize) { throw new HttpError(413, 'La solicitud supera el limite de 20 MB.'); }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw new HttpError(400, 'El contenido JSON no es valido.');
  }
}

const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/finance-core.js', ['finance-core.js', 'text/javascript; charset=utf-8']],
  ['/supabase-config.js', ['supabase-config.js', 'text/javascript; charset=utf-8']],
  ['/supabase-client.js', ['supabase-client.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']]
]);

function sendStatic(response, pathname) {
  const descriptor = staticFiles.get(pathname);
  if (!descriptor) { return false; }
  const body = fs.readFileSync(path.join(rootDirectory, descriptor[0]));
  response.writeHead(200, {
    'Content-Type': descriptor[1],
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' https://cdn.jsdelivr.net; connect-src 'self' https://uxdohaghqspbpfbdchmr.supabase.co wss://uxdohaghqspbpfbdchmr.supabase.co; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  });
  response.end(body);
  return true;
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://' + request.headers.host);
    if (request.method === 'GET' && url.pathname === '/api/health') {
      sendJson(response, 200, { ok: true, database: 'sqlite', saved: Boolean(database.prepare("select 1 from app_meta where key = 'initialized'").get()) });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/api/state') {
      sendJson(response, 200, { state: readState() });
      return;
    }
    if (request.method === 'PUT' && url.pathname === '/api/state') {
      const body = await readJson(request);
      replaceState(body.state);
      sendJson(response, 200, { ok: true, savedAt: new Date().toISOString() });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/favicon.ico') {
      response.writeHead(204);
      response.end();
      return;
    }
    if (request.method === 'GET' && sendStatic(response, url.pathname)) { return; }
    sendJson(response, 404, { error: 'Recurso no encontrado.' });
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    if (status === 500) { console.error(error); }
    sendJson(response, status, { error: status === 500 ? 'Error interno del servidor.' : error.message });
  }
});

server.listen(port, host, () => {
  console.log(`Cuanta disponible en http://${host}:${port}`);
  console.log(`SQLite: ${databasePath}`);
});

function close() {
  server.close(() => {
    database.close();
    process.exit(0);
  });
}

process.on('SIGINT', close);
process.on('SIGTERM', close);
