# Supabase — Cuanta

Esta carpeta contiene la primera migracion de produccion de Cuanta. El navegador nunca debe usar una clave `service_role`; solo la URL del proyecto y la clave anon publicable.

## Puesta en marcha

1. Crea un proyecto en Supabase y habilita Email/Password y Google en **Authentication**. Google requiere un cliente OAuth de tipo Web con la URL callback que muestra Supabase.
2. En el editor SQL, ejecuta los archivos de `migrations/` en orden. En un proyecto existente, aplica todas las migraciones pendientes.
3. `20260720235000_app_state_and_security.sql` habilita la sincronizacion y `20260721044000_google_auth_profiles.sql` completa los perfiles para correo y proveedores OAuth.
4. La configuracion publica del proyecto esta en `supabase-config.js`; nunca pongas una clave `service_role` en el navegador.
5. Configura las URLs de redireccion de desarrollo, produccion y recuperacion de contrasena en Supabase Auth.

## Regla importante

Los saldos no se guardan como campos mutables. Se calculan desde los movimientos confirmados y el saldo inicial de cada cuenta. Asi una transferencia actualiza origen y destino de forma consistente y queda auditada.

## Alcance de esta migracion

- Perfiles creados junto a la cuenta autenticada.
- Ambientes con roles `owner` y `member`.
- Personas, cuentas, movimientos y programaciones.
- Restricciones para que una transferencia siempre ocurra dentro del mismo ambiente.
- Politicas RLS para que un usuario solo vea sus propios ambientes o aquellos a los que fue invitado.

La interfaz usa Supabase Auth y guarda un estado privado por usuario en `app_states`. El almacenamiento local queda como respaldo cuando Supabase no esta disponible.

`auth.users` es la fuente oficial y privada de identidades de Supabase. `public.profiles` contiene solo los datos de perfil que necesita la interfaz (nombre, correo, proveedor y avatar) y sus politicas RLS permiten que cada usuario lea o edite exclusivamente su propio registro.
