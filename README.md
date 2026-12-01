# Logueo Presencial Web

Aplicación web independiente de Google Apps Script. La interfaz se aloja en GitHub Pages y Supabase administra autenticación y datos. Conserva el registro de Entrada/Salida, nueve sedes, alertas diarias para asesores y sedes sin registros, perfiles de asesor/administrador, reportes y geolocalización puntual. Cada asesor puede registrar como máximo una Entrada y una Salida por día.

La interfaz está descrita para el PC de la oficina, según la solicitud. No incluye una restricción técnica de otros dispositivos.

## Datos y privacidad

- La ubicación se solicita únicamente cuando el usuario marca Entrada o Salida.
- Si no hay permiso, GPS o HTTPS, se guarda la asistencia con estado `No disponible`, sin coordenadas.
- No existe geolocalización en segundo plano.
- Los asesores solo pueden leer sus registros; los administradores pueden consultar todos.
- La base empieza vacía. No se importan hojas de cálculo.
- La app usa usuario y contraseña. Internamente Supabase recibe un correo no entregable `usuario@logueo.invalid`; no se requiere correo del asesor. La recuperación de contraseña la hace un administrador.
- Nunca publicar claves secretas ni `BOOTSTRAP_ADMIN_TOKEN`. Solo la URL y la clave pública publishable van en `supabase-config.js`.

## Preparar Supabase

1. Crear un proyecto Supabase en una organización de la entidad y guardar sus credenciales en un gestor seguro.
2. En **SQL Editor**, ejecutar `supabase/schema.sql`.
3. En **Authentication → Providers → Email**, mantener correo/contraseña habilitado y desactivar los registros públicos. Las cuentas son creadas por el administrador y usan el dominio interno `.invalid`; no necesitan correo entregable.
4. En **Authentication → URL Configuration**, agregar como URL permitida la dirección final de GitHub Pages.
5. Instalar Supabase CLI y vincular el proyecto. Desde esta carpeta:

   ```powershell
   supabase login
   supabase link --project-ref TU_PROJECT_REF
   supabase secrets set BOOTSTRAP_ADMIN_TOKEN=UN_TOKEN_ALEATORIO_LARGO APP_ALLOWED_ORIGIN=https://proyectosbpm.github.io
   supabase functions deploy manage-user
   ```

   Supabase entrega las claves `SUPABASE_PUBLISHABLE_KEYS` y `SUPABASE_SECRET_KEYS` a las funciones. La clave secreta se usa solo en servidor y nunca entra al navegador.
6. Copiar **Project URL** y **publishable key** a `supabase-config.js`. Esas dos configuraciones son públicas por diseño; la seguridad depende de Auth, RLS y las funciones de servidor.
7. Publicar el contenido de esta carpeta en la rama `main` del repositorio destinado al sitio. En GitHub, abrir **Settings → Pages**, seleccionar **Deploy from a branch**, elegir `main` y `/ (root)`. Para el repositorio `proyectosbpm/logueo-presencial`, la dirección predeterminada será `https://proyectosbpm.github.io/logueo-presencial/`; agrega esa URL en **Supabase → Authentication → URL Configuration**.
8. Cuando la base y la función estén listas, abrir la dirección web y seleccionar **Configurar cuenta administradora inicial**. Ingresar el token configurado en Supabase, nombre, usuario y contraseña inicial. El token se invalida lógicamente cuando se crea el primer administrador; la función no permite un segundo bootstrap.
9. Desde **Usuarios y accesos**, crear los asesores y administradores adicionales. Las cuentas nuevas deben cambiar su contraseña temporal al iniciar sesión.

Para un proyecto Supabase ya desplegado, ejecutar en SQL Editor `supabase/migrations/20261201_daily_attendance_limit.sql` y `supabase/migrations/20261201160840_update_attendance_sites.sql` antes de publicar. La migración de sedes mantiene válidos los nombres anteriores para conservar los registros históricos; los nuevos registros usarán las direcciones actualizadas.

Los logos adjuntos se guardan en `assets/logo-icetex.png` y `assets/logo-bpm.png`.

## Publicación y cambios

La aplicación debe servirse por HTTPS para que el navegador permita solicitar ubicación. GitHub Pages publica la raíz de la rama configurada. La función `manage-user` se despliega desde Supabase y no se incluye ninguna clave privada en el repositorio.
