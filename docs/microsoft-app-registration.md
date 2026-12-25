# Microsoft sign-in application identity

Microsoft shows the application name on the device-code page from the **Azure / Microsoft Entra app registration** identified by `client_id`. The repository has no Azure tenant credentials, so it cannot create or own that registration by itself.

## One-time app registration (Sytronic Runner owner)

1. In the Microsoft Entra admin center → **App registrations** → **New registration**, name the app **Sytronic Runner**.
2. Choose the account audience that should sign in (personal Microsoft accounts and/or the wanted tenant).
3. Under **Authentication**, enable **Allow public client flows** for device-code sign-in.
4. Add the delegated permission **Xbox Live sign-in** (`XboxLive.signin`) and `offline_access` (or the equivalent permissions supported by the tenant).
5. Copy the **Application (client) ID**.

## Configure Sytronic Runner

Set these environment variables before launching Sytronic Runner:

```powershell
$env:SYTRONIC_MICROSOFT_CLIENT_ID = '<the Application (client) ID of the Sytronic Runner app>'
# Optional; defaults to consumers
$env:SYTRONIC_MICROSOFT_TENANT = 'consumers'
```

When `SYTRONIC_MICROSOFT_CLIENT_ID` is set, the launcher uses the Microsoft identity platform v2 device-code/token endpoints for that app registration. Without it, the legacy public client is kept as a compatibility fallback so existing sign-ins continue to work.

Once the Sytronic Runner app registration is configured, Microsoft’s sign-in page displays the registered app name **Sytronic Runner** instead of the fallback client’s name. The in-app prompt is already branded Sytronic Runner.
