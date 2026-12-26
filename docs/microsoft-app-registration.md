# Microsoft sign-in application identity

Sytronic Runner ships with its own Microsoft Entra application registration so Microsoft's device-code sign-in and consent pages display **Sytronic Runner**.

## Current registration

- **Display name:** Sytronic Runner
- **Application (client) ID:** `a943663f-425f-4df0-9e96-27a02e5267d1`
- **Directory (tenant) ID:** `edb02c73-4f7f-4a7e-9c9e-1acee44a903d`
- **Supported account types:** any Microsoft Entra tenant + personal Microsoft accounts
- **Authority used by the app:** `https://login.microsoftonline.com/common/oauth2/v2.0`
- **Allow public client flows:** enabled (device-code flow is a public client flow)
- **Consent permissions:** Xbox Live sign-in (`XboxLive.signin`, shown as Xbox Live profile info and services) and `offline_access`
- **Registered redirect URI:** `https://account.sytronichub.com/oauth/complete/microsoft/` — shared by Sytronic Hub Microsoft sign-in and Runner Web's OAuth authorization-code + PKCE flow. The Syhub callback relays `runnerweb.` states to the Runner website without consuming the PKCE flow.

The desktop app uses the Microsoft identity platform v2 device-code and token endpoints. The Runner Web account console uses the authorization-code + PKCE flow with the registered account callback URI, so Web users never enter a device code. The registration is a public client with no client secret. The client ID is not a secret; it is embedded in the launcher source.

## Fork / self-hosted registration (optional)

To use another Entra application registration, set these environment variables before launching Sytronic Runner:

```powershell
$env:SYTRONIC_MICROSOFT_CLIENT_ID = '<Application (client) ID>'
$env:SYTRONIC_MICROSOFT_TENANT = 'common'   # or a specific tenant id
```

The app registration must allow public client flows and expose the delegated Xbox Live sign-in scope. Without the environment override, Sytronic Runner uses its own registration above.

## Verification

On 2026-12-25 the app was tested with the shipped registration: the v2 device-code endpoint returned a code, Microsoft's sign-in page said it was signing in to **Sytronic Runner**, and the consent page showed the Xbox Live + offline access permissions with the **Sytronic Runner** name. After accepting, Microsoft confirmed sign-in to Sytronic Runner. The consent page labels the newly registered app as “unverified” (no verified publisher), which is expected and does not prevent this sign-in.
