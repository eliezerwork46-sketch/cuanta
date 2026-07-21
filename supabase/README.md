# Supabase — Cuanta

Esta carpeta contiene la primera migracion de produccion de Cuanta. El navegador nunca debe usar una clave `service_role`; solo la URL del proyecto y la clave anon publicable.

## Puesta en marcha

1. Crea un proyecto en Supabase y habilita Email/Password y Google en **Authentication**.
2. En el editor SQL, ejecuta los archivos de `migrations/` en orden. Si ya ejecutaste la migracion inicial, aplica solo `20260720190000_fix_integrity_and_rls.sql`.
3. Crea un archivo `.env.local` a partir de `.env.example` cuando migremos el cliente a Vite.
4. Configura las URLs de redireccion de desarrollo, produccion y recuperacion de contrasena en Supabase Auth.

## Regla importante

Los saldos no se guardan como campos mutables. Se calculan desde los movimientos confirmados y el saldo inicial de cada cuenta. Asi una transferencia actualiza origen y destino de forma consistente y queda auditada.

## Alcance de esta migracion

- Perfiles creados junto a la cuenta autenticada.
- Ambientes con roles `owner` y `member`.
- Personas, cuentas, movimientos y programaciones.
- Restricciones para que una transferencia siempre ocurra dentro del mismo ambiente.
- Politicas RLS para que un usuario solo vea sus propios ambientes o aquellos a los que fue invitado.

La interfaz actual continua usando almacenamiento local hasta que se implemente la capa cliente de Supabase.
