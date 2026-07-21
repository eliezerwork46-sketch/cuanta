# Cuanta

Aplicacion web local de finanzas personales para organizar ambientes, personas, cuentas y movimientos sin lenguaje contable innecesario.

## Ejecutar

Abre `index.html` en un navegador moderno. La aplicacion guarda los cambios de prueba en el almacenamiento local del navegador.

## Camino a produccion

La primera migracion para **Supabase** esta en [`supabase/migrations/20260717160000_initial_schema.sql`](supabase/migrations/20260717160000_initial_schema.sql). Define usuarios, permisos, ambientes, personas, cuentas, movimientos, transferencias, programaciones y almacenamiento privado de fotos.

Consulta [`supabase/README.md`](supabase/README.md) antes de crear el proyecto remoto. La interfaz actual seguira funcionando como demo local hasta completar la migracion del cliente y la autenticacion real.

## Alcance inicial

- Acceso local de demostracion y modo claro/oscuro.
- Ambientes con balance actual y futuro.
- Personas dependientes del ambiente seleccionado.
- Cuentas con balance, proyeccion y vista de actividad.
- Movimientos con categorias, subcategorias, pagos y transferencias entre cuentas del entorno.
