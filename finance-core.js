(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.CuantaFinance = api; }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function amount(value) {
    var result = Number(value);
    return Number.isFinite(result) ? Math.abs(result) : 0;
  }

  function transactionTime(transaction) {
    if (transaction && Number.isFinite(Number(transaction.occurredAt))) { return Number(transaction.occurredAt); }
    if (transaction && /^\d{4}-\d{2}-\d{2}$/.test(transaction.date || '')) {
      return new Date(transaction.date + 'T12:00:00').getTime();
    }
    if (transaction && Number.isFinite(Number(transaction.createdAt))) { return Number(transaction.createdAt); }
    return 0;
  }

  function computeBalances(accounts, transactions) {
    var balances = new Map();
    (accounts || []).forEach(function (account) {
      balances.set(account.id, Number(account.initial) || 0);
    });
    (transactions || []).forEach(function (transaction) {
      var value = amount(transaction.amount);
      if (!value || !balances.has(transaction.accountId)) { return; }
      if (transaction.type === 'income') {
        balances.set(transaction.accountId, balances.get(transaction.accountId) + value);
      } else if (transaction.type === 'expense') {
        balances.set(transaction.accountId, balances.get(transaction.accountId) - value);
      } else if (transaction.type === 'transfer' && balances.has(transaction.destinationId) && transaction.destinationId !== transaction.accountId) {
        balances.set(transaction.accountId, balances.get(transaction.accountId) - value);
        balances.set(transaction.destinationId, balances.get(transaction.destinationId) + value);
      }
    });
    return balances;
  }

  function applyBalances(accounts, transactions) {
    var balances = computeBalances(accounts, transactions);
    (accounts || []).forEach(function (account) {
      account.current = balances.has(account.id) ? balances.get(account.id) : Number(account.initial) || 0;
    });
    return balances;
  }

  function validateTransfer(transaction, accounts) {
    if (!transaction || transaction.type !== 'transfer') { return { valid: true }; }
    var source = (accounts || []).find(function (account) { return account.id === transaction.accountId; });
    var destination = (accounts || []).find(function (account) { return account.id === transaction.destinationId; });
    if (!source) { return { valid: false, reason: 'La cuenta de origen no existe.' }; }
    if (!destination || source.id === destination.id) { return { valid: false, reason: 'Selecciona una cuenta de destino distinta.' }; }
    if (source.environmentId !== destination.environmentId) { return { valid: false, reason: 'Las cuentas deben pertenecer al mismo ambiente.' }; }
    if (amount(transaction.amount) <= 0) { return { valid: false, reason: 'El monto debe ser mayor que cero.' }; }
    return { valid: true };
  }

  function accountEvents(accountId, transactions) {
    var events = [];
    (transactions || []).forEach(function (transaction) {
      var value = amount(transaction.amount);
      var time = transactionTime(transaction);
      if (transaction.accountId === accountId) {
        events.push({
          time: time,
          incoming: transaction.type === 'income' ? value : 0,
          outgoing: transaction.type === 'expense' || transaction.type === 'transfer' ? value : 0,
          balance: transaction.type === 'income' ? value : -value,
          kind: transaction.type,
          transaction: transaction
        });
      }
      if (transaction.type === 'transfer' && transaction.destinationId === accountId) {
        events.push({ time: time, incoming: value, outgoing: 0, balance: value, kind: 'transfer', transaction: transaction });
      }
    });
    return events.sort(function (first, second) { return first.time - second.time; });
  }

  function startOfDay(date) {
    var result = new Date(date);
    result.setHours(0, 0, 0, 0);
    return result;
  }

  function endOfDay(date) {
    var result = new Date(date);
    result.setHours(23, 59, 59, 999);
    return result;
  }

  function periodRange(period, now, customFrom, customTo) {
    var anchor = now ? new Date(now) : new Date();
    var from;
    var to;
    if (period === 'previous-month') {
      from = new Date(anchor.getFullYear(), anchor.getMonth() - 1, 1);
      to = new Date(anchor.getFullYear(), anchor.getMonth(), 0);
    } else if (period === 'quarter') {
      var quarterStart = Math.floor(anchor.getMonth() / 3) * 3;
      from = new Date(anchor.getFullYear(), quarterStart, 1);
      to = anchor;
    } else if (period === 'semester') {
      from = new Date(anchor.getFullYear(), anchor.getMonth() < 6 ? 0 : 6, 1);
      to = anchor;
    } else if (period === 'year') {
      from = new Date(anchor.getFullYear(), 0, 1);
      to = anchor;
    } else if (period === 'custom' && customFrom && customTo) {
      from = new Date(customFrom + 'T00:00:00');
      to = new Date(customTo + 'T23:59:59');
      if (from.getTime() > to.getTime()) {
        var customStart = from;
        from = new Date(to);
        from.setHours(0, 0, 0, 0);
        to = new Date(customStart);
        to.setHours(23, 59, 59, 999);
      }
    } else {
      from = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
      to = anchor;
    }
    return { from: startOfDay(from).getTime(), to: endOfDay(to).getTime() };
  }

  function previousRange(range) {
    var duration = Math.max(86400000, range.to - range.from + 1);
    return { from: range.from - duration, to: range.from - 1 };
  }

  function scopedEffect(transaction, accountIds) {
    var sourceInside = accountIds.has(transaction.accountId);
    var destinationInside = accountIds.has(transaction.destinationId);
    var value = amount(transaction.amount);
    if (transaction.type === 'income' && sourceInside) { return { income: value, expense: 0, transferIn: 0, transferOut: 0, net: value }; }
    if (transaction.type === 'expense' && sourceInside) { return { income: 0, expense: value, transferIn: 0, transferOut: 0, net: -value }; }
    if (transaction.type === 'transfer') {
      if (sourceInside && destinationInside) { return { income: 0, expense: 0, transferIn: 0, transferOut: 0, net: 0 }; }
      if (sourceInside) { return { income: 0, expense: 0, transferIn: 0, transferOut: value, net: -value }; }
      if (destinationInside) { return { income: 0, expense: 0, transferIn: value, transferOut: 0, net: value }; }
    }
    return { income: 0, expense: 0, transferIn: 0, transferOut: 0, net: 0 };
  }

  function summarize(transactions, accountIds, range) {
    var ids = accountIds instanceof Set ? accountIds : new Set(accountIds || []);
    return (transactions || []).reduce(function (totals, transaction) {
      var time = transactionTime(transaction);
      if (time < range.from || time > range.to) { return totals; }
      var effect = scopedEffect(transaction, ids);
      totals.income += effect.income;
      totals.expense += effect.expense;
      totals.transferIn += effect.transferIn;
      totals.transferOut += effect.transferOut;
      totals.net += effect.net;
      totals.count += effect.income || effect.expense || effect.transferIn || effect.transferOut ? 1 : 0;
      return totals;
    }, { income: 0, expense: 0, transferIn: 0, transferOut: 0, net: 0, count: 0 });
  }

  function isoWeekStart(date) {
    var result = startOfDay(date);
    var day = result.getDay() || 7;
    result.setDate(result.getDate() - day + 1);
    return result;
  }

  function intervalKey(time, interval) {
    var date = new Date(time);
    if (interval === 'day') { return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0'); }
    if (interval === 'week') { return intervalKey(isoWeekStart(date).getTime(), 'day'); }
    if (interval === 'quarter') { return date.getFullYear() + '-T' + (Math.floor(date.getMonth() / 3) + 1); }
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
  }

  function recommendedInterval(range) {
    var days = Math.max(1, Math.round((range.to - range.from) / 86400000));
    if (days <= 45) { return 'day'; }
    if (days <= 185) { return 'week'; }
    return 'month';
  }

  function intervalStart(time, interval) {
    var date = startOfDay(new Date(time));
    if (interval === 'week') { return isoWeekStart(date); }
    if (interval === 'month') { return new Date(date.getFullYear(), date.getMonth(), 1); }
    if (interval === 'quarter') { return new Date(date.getFullYear(), Math.floor(date.getMonth() / 3) * 3, 1); }
    return date;
  }

  function nextInterval(date, interval) {
    var result = new Date(date);
    if (interval === 'week') { result.setDate(result.getDate() + 7); }
    else if (interval === 'month') { result.setMonth(result.getMonth() + 1, 1); }
    else if (interval === 'quarter') { result.setMonth(result.getMonth() + 3, 1); }
    else { result.setDate(result.getDate() + 1); }
    return result;
  }

  function buildTimeline(transactions, accountIds, range, interval) {
    var ids = accountIds instanceof Set ? accountIds : new Set(accountIds || []);
    var selectedInterval = interval || recommendedInterval(range);
    var buckets = [];
    var byKey = {};
    var cursor = intervalStart(range.from, selectedInterval);
    var guard = 0;

    while (cursor.getTime() <= range.to && guard < 800) {
      var next = nextInterval(cursor, selectedInterval);
      var key = intervalKey(cursor.getTime(), selectedInterval);
      var bucket = {
        key: key,
        label: key,
        start: Math.max(cursor.getTime(), range.from),
        end: Math.min(next.getTime() - 1, range.to),
        income: 0,
        expense: 0,
        net: 0,
        transferIn: 0,
        transferOut: 0,
        transferInternal: 0,
        count: 0
      };
      buckets.push(bucket);
      byKey[key] = bucket;
      cursor = next;
      guard += 1;
    }

    (transactions || []).forEach(function (transaction) {
      var time = transactionTime(transaction);
      if (time < range.from || time > range.to) { return; }
      var bucket = byKey[intervalKey(time, selectedInterval)];
      if (!bucket) { return; }
      var effect = scopedEffect(transaction, ids);
      var sourceInside = ids.has(transaction.accountId);
      var destinationInside = ids.has(transaction.destinationId);
      var internal = transaction.type === 'transfer' && sourceInside && destinationInside ? amount(transaction.amount) : 0;
      bucket.income += effect.income;
      bucket.expense += effect.expense;
      bucket.net += effect.net;
      bucket.transferIn += effect.transferIn;
      bucket.transferOut += effect.transferOut;
      bucket.transferInternal += internal;
      if (effect.income || effect.expense || effect.transferIn || effect.transferOut || internal) { bucket.count += 1; }
    });

    return buckets;
  }

  function median(values) {
    if (!values.length) { return 0; }
    var sorted = values.slice().sort(function (first, second) { return first - second; });
    var middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  function detectExpenseAnomalies(transactions, accountIds, range) {
    var ids = accountIds instanceof Set ? accountIds : new Set(accountIds || []);
    var expenses = (transactions || []).map(function (transaction) {
      var time = transactionTime(transaction);
      if (time < range.from || time > range.to) { return null; }
      var value = scopedEffect(transaction, ids).expense;
      return value ? { transaction: transaction, amount: value } : null;
    }).filter(Boolean);
    if (expenses.length < 4) { return []; }

    var typical = median(expenses.map(function (item) { return item.amount; }));
    var deviation = median(expenses.map(function (item) { return Math.abs(item.amount - typical); }));
    var threshold = deviation
      ? Math.max(typical * 1.75, typical + 3 * 1.4826 * deviation)
      : typical * 2;

    return expenses.filter(function (item) { return item.amount > threshold; }).map(function (item) {
      return {
        transaction: item.transaction,
        amount: item.amount,
        threshold: threshold,
        ratio: typical ? item.amount / typical : 0
      };
    }).sort(function (first, second) { return second.amount - first.amount; });
  }

  return {
    amount: amount,
    transactionTime: transactionTime,
    computeBalances: computeBalances,
    applyBalances: applyBalances,
    validateTransfer: validateTransfer,
    accountEvents: accountEvents,
    periodRange: periodRange,
    previousRange: previousRange,
    scopedEffect: scopedEffect,
    summarize: summarize,
    intervalKey: intervalKey,
    recommendedInterval: recommendedInterval,
    buildTimeline: buildTimeline,
    detectExpenseAnomalies: detectExpenseAnomalies
  };
}));
