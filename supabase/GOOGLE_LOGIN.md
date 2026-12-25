# Iniciar sesion con Google

El codigo ya esta (boton "Continuar con Google" en la pantalla de acceso). Faltan estos pasos de configuracion, una sola vez.

## 1. Google Cloud Console
1. Entra en https://console.cloud.google.com y crea un proyecto (o usa uno existente).
2. APIs y servicios > Pantalla de consentimiento de OAuth: tipo "Externo", nombre de la app, correo de soporte y tu correo de contacto. Scopes: los basicos (email, profile, openid).
3. APIs y servicios > Credenciales > Crear credenciales > ID de cliente de OAuth > Aplicacion web.
   - Origenes de JavaScript autorizados: la URL de tu app (por ejemplo `https://tu-app.vercel.app`).
   - URI de redireccionamiento autorizados: `https://<REF-DE-TU-PROYECTO>.supabase.co/auth/v1/callback`
     (el `<REF>` esta en Supabase > Project Settings > API > Project URL).
4. Copia el ID de cliente y el secreto de cliente.

## 2. Supabase
1. Authentication > Providers > Google: activar, pegar ID de cliente y secreto, guardar.
2. Authentication > URL Configuration:
   - Site URL: la URL de tu app en Vercel.
   - Redirect URLs: anade la misma URL (y `http://localhost:3000` si pruebas en local).
3. SQL Editor: ejecutar `migrations/20261225_010_profile_name_from_google.sql`
   (usa el nombre real de la cuenta de Google como nombre de perfil).

## 3. Publicar la pantalla de consentimiento
Mientras este en modo "Pruebas", solo pueden entrar los usuarios de prueba que anadas (maximo 100).
Para abrirlo a todos: Pantalla de consentimiento > Publicar aplicacion. Con los scopes basicos no pide verificacion larga.

## Notas
- Si alguien ya tiene cuenta con correo y contrasena y entra con Google usando el mismo correo, Supabase las une en una sola cuenta (identidades vinculadas automaticamente cuando el correo esta verificado).
- Las invitaciones por enlace sobreviven al salto a Google: el enlace se guarda en el navegador antes de redirigir.
