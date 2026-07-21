# Cuanta

Aplicacion web local de finanzas personales para organizar ambientes, personas, cuentas y movimientos sin lenguaje contable innecesario.

## Ejecutar con SQLite

Necesitas Node.js 22.5 o posterior. No hay dependencias externas que instalar.

```bash
npm start
```

Abre `http://127.0.0.1:4173`. El servidor crea `data/cuanta.db` automaticamente y guarda los cambios en tablas SQLite. Si abres `index.html` directamente o usas GitHub Pages, la interfaz conserva el modo local como respaldo.

## Acceso remoto con Supabase

La version publicada usa Supabase para inicio de sesion y sincronizacion privada entre dispositivos. Ejecuta las migraciones de [`supabase/migrations`](supabase/migrations) en orden y revisa [`supabase/README.md`](supabase/README.md).

`supabase-config.js` contiene unicamente la URL y la clave publicable del proyecto. Nunca uses una clave `service_role` en el navegador.

## Alcance inicial

- Acceso local de demostracion y modo claro/oscuro.
- Ambientes con balance actual y futuro.
- Personas dependientes del ambiente seleccionado.
- Cuentas con balance, proyeccion y vista de actividad.
- Movimientos con categorias, subcategorias, pagos y transferencias entre cuentas del entorno.
