(function () {
  var config = window.CUANTA_SUPABASE || {};
  var factory = window.supabase && window.supabase.createClient;
  if (!factory || !/^https:\/\/[a-z0-9]+\.supabase\.co$/i.test(config.url || '') || !config.publishableKey) { return; }

  var client = factory(config.url, config.publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    }
  });

  function requireData(result) {
    if (result.error) { throw result.error; }
    return result.data;
  }

  async function currentUser() {
    var result = await client.auth.getSession();
    var data = requireData(result);
    return data.session ? data.session.user : null;
  }

  window.CuantaRemote = {
    getSession: async function () {
      var result = await client.auth.getSession();
      return requireData(result).session;
    },
    signIn: async function (email, password) {
      var result = await client.auth.signInWithPassword({ email: email, password: password });
      return requireData(result).session;
    },
    signUp: async function (email, password, name) {
      var result = await client.auth.signUp({
        email: email,
        password: password,
        options: {
          data: { full_name: name || email.split('@')[0] },
          emailRedirectTo: window.location.origin + window.location.pathname
        }
      });
      return requireData(result);
    },
    signInWithGoogle: async function () {
      var result = await client.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin + window.location.pathname,
          queryParams: { prompt: 'select_account' }
        }
      });
      return requireData(result);
    },
    signOut: async function () {
      requireData(await client.auth.signOut());
    },
    loadState: async function () {
      var user = await currentUser();
      if (!user) { throw new Error('Debes iniciar sesion.'); }
      var result = await client.from('app_states').select('state').eq('user_id', user.id).maybeSingle();
      var data = requireData(result);
      return data ? data.state : null;
    },
    saveState: async function (state) {
      var user = await currentUser();
      if (!user) { throw new Error('Debes iniciar sesion.'); }
      requireData(await client.from('app_states').upsert({
        user_id: user.id,
        state: state,
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' }));
    }
  };
}());
