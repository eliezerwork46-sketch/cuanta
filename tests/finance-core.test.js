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
