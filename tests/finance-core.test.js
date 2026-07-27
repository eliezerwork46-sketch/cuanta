'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const finance = require('../finance-core.js');

function accounts() {
  return [
    { id: 'a', environmentId: 'home', initial: 1000 },
    { id: 'b', environmentId: 'home', initial: 100 },
    { id: 'c', environmentId: 'business', initial: 500 }
  ];
}

test('una transferencia conserva el total del ambiente', () => {
  const list = accounts();
  finance.applyBalances(list, [{ id: 't', type: 'transfer', accountId: 'a', destinationId: 'b', amount: 250 }]);
  assert.equal(list[0].current, 750);
  assert.equal(list[1].current, 350);
  assert.equal(list[0].current + list[1].current, 1100);
});

test('editar o eliminar se resuelve recalculando desde el historial', () => {
  const list = accounts();
  const transaction = { id: 't', type: 'transfer', accountId: 'a', destinationId: 'b', amount: 250 };
  finance.applyBalances(list, [transaction]);
  transaction.amount = 100;
  finance.applyBalances(list, [transaction]);
  assert.equal(list[0].current, 900);
  assert.equal(list[1].current, 200);
  finance.applyBalances(list, []);
  assert.equal(list[0].current, 1000);
  assert.equal(list[1].current, 100);
});

test('bloquea destino igual o perteneciente a otro ambiente', () => {
  const list = accounts();
  assert.equal(finance.validateTransfer({ type: 'transfer', accountId: 'a', destinationId: 'a', amount: 10 }, list).valid, false);
  assert.equal(finance.validateTransfer({ type: 'transfer', accountId: 'a', destinationId: 'c', amount: 10 }, list).valid, false);
  assert.equal(finance.validateTransfer({ type: 'transfer', accountId: 'a', destinationId: 'b', amount: 10 }, list).valid, true);
});

test('las transferencias internas no se cuentan como ingreso o gasto del ambiente', () => {
  const range = { from: 0, to: Date.now() + 1000 };
  const transactions = [
    { type: 'income', accountId: 'a', amount: 500, occurredAt: 1 },
    { type: 'expense', accountId: 'a', amount: 100, occurredAt: 2 },
    { type: 'transfer', accountId: 'a', destinationId: 'b', amount: 250, occurredAt: 3 }
  ];
  const environment = finance.summarize(transactions, new Set(['a', 'b']), range);
  assert.deepEqual(environment, { income: 500, expense: 100, transferIn: 0, transferOut: 0, net: 400, count: 2 });
  const account = finance.summarize(transactions, new Set(['a']), range);
  assert.equal(account.income, 500);
  assert.equal(account.expense, 100);
  assert.equal(account.transferOut, 250);
  assert.equal(account.net, 150);
});

test('el movimiento aparece con signo opuesto en origen y destino', () => {
  const transaction = { type: 'transfer', accountId: 'a', destinationId: 'b', amount: 250, occurredAt: 1 };
  assert.equal(finance.accountEvents('a', [transaction])[0].balance, -250);
  assert.equal(finance.accountEvents('b', [transaction])[0].balance, 250);
});

test('la serie temporal conserva intervalos vacios y separa transferencias internas', () => {
  const range = {
    from: new Date('2026-07-01T00:00:00').getTime(),
    to: new Date('2026-07-03T23:59:59').getTime()
  };
  const transactions = [
    { type: 'income', accountId: 'a', amount: 500, date: '2026-07-01' },
    { type: 'transfer', accountId: 'a', destinationId: 'b', amount: 120, date: '2026-07-03' }
  ];
  const timeline = finance.buildTimeline(transactions, new Set(['a', 'b']), range, 'day');

  assert.equal(timeline.length, 3);
  assert.equal(timeline[1].count, 0);
  assert.equal(timeline[2].transferInternal, 120);
  assert.equal(timeline[2].net, 0);
});

test('detecta gastos claramente atipicos sin marcar la actividad normal', () => {
  const range = { from: 0, to: 10 };
  const transactions = [20, 22, 25, 24, 240].map((amount, index) => ({
    id: 'expense-' + index,
    type: 'expense',
    accountId: 'a',
    amount,
    occurredAt: index + 1
  }));
  const anomalies = finance.detectExpenseAnomalies(transactions, new Set(['a']), range);

  assert.equal(anomalies.length, 1);
  assert.equal(anomalies[0].transaction.id, 'expense-4');
});

test('normaliza un periodo personalizado escrito en orden inverso', () => {
  const range = finance.periodRange('custom', new Date('2026-07-27'), '2026-07-20', '2026-07-10');

  assert.equal(new Date(range.from).getDate(), 10);
  assert.equal(new Date(range.to).getDate(), 20);
});
