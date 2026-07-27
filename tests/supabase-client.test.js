'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../supabase-client.js'), 'utf8');
const environmentId = '11111111-1111-4111-8111-111111111111';

function loadRemote(preferences, relationalResult) {
  let relationalReads = 0;
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'user-1' } } }, error: null })
    },
    from(table) {
      if (table === 'app_states') {
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle: async () => ({ data: preferences ? { state: preferences } : null, error: null })
                };
              }
            };
          }
        };
      }
      if (table === 'environments') {
        relationalReads += 1;
        return {
          select() {
            return {
              order: async () => relationalResult
            };
          }
        };
      }
      throw new Error('Lectura inesperada de ' + table);
    }
  };
  const browserWindow = {
    CUANTA_SUPABASE: { url: 'https://example.supabase.co', publishableKey: 'public-key' },
    supabase: { createClient: () => client },
    location: { origin: 'https://cuanta.example', pathname: '/' }
  };
  vm.runInNewContext(source, { window: browserWindow, console });
  return {
    remote: browserWindow.CuantaRemote,
    relationalReads: () => relationalReads
  };
}

function savedState(extra) {
  return Object.assign({
    user: { name: 'Eliezer' },
    environments: [{ id: environmentId, name: 'Casa', type: 'Casa' }],
    people: [],
    accounts: [],
    transactions: [],
    scheduledTransactions: []
  }, extra);
}

test('app_states sigue siendo la fuente principal hasta activar el esquema relacional', async () => {
  const setup = loadRemote(savedState(), { data: [], error: null });
  const state = await setup.remote.loadState();

  assert.equal(state.environments[0].name, 'Casa');
  assert.equal(setup.relationalReads(), 0);
});

test('un fallo relacional no invalida una sesion autenticada', async () => {
  const setup = loadRemote(
    savedState({ relationalReady: true }),
    { data: null, error: { code: '42501', message: 'row-level security policy' } }
  );
  const state = await setup.remote.loadState();

  assert.equal(state.environments[0].name, 'Casa');
  assert.equal(setup.relationalReads(), 1);
});
