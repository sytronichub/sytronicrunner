# Real Minecraft installer + launch validation (goal round 1)

Date: 2026-12-25 (Asia/Shanghai). This was run against the workspace source, before the final packaging round. Downloads and generated game files live in `tests/.tmp/live-full/` (gitignored), not in a release archive.

## Environment

- Windows 11, Intel UHD Graphics 630 (OpenGL 4.6), offline test account (`SytronicTester`, `userType: legacy`).
- Java 17: Adoptium's GitHub package was unreachable from this network, so the new Microsoft OpenJDK fallback in `downloadJavaRuntime` was exercised. Extracted at `tests/.tmp/live-full/data/runtimes/temurin-17/bin/javaw.exe` (Microsoft 17.0.21.1 LTS).
- Full Minecraft files downloaded with `downloadMinecraftVersion`:
  - 1.20.1: client, 88 libraries, 3,577 asset objects (asset index 5), 371 seconds first run; cached verification 3–4s afterwards.
  - 1.20.4: client, 88 libraries, 3,790 asset objects (asset index 12), 97 seconds.

## Commands

Each line is reproducible with `node scripts/validate-minecraft-installers.mjs <stage>`:

- `vanilla-forge` — vanilla 1.20.1 + official Forge installer (latest 47.4.32)
- `vanilla-neoforge` — vanilla 1.20.4 + official NeoForge installer 20.4.253
- `vanilla-optifine` — vanilla 1.20.1 + OptiFine installer 1.20.1 HD U I6
- `forge-optifine` — combined flow: Forge + OptiFine jar copied into Forge `mods` folder
- `launch-neoforge` — real NeoForge 20.4.253 launch through `buildMinecraftLaunch`
- `launch-forge-optifine` — real Forge + OptiFine launch through `buildMinecraftLaunch`

## Results

| Flow | Installed version | Install | Real launch |
| --- | --- | --- | --- |
| Forge 1.20.1 | `1.20.1-forge-47.4.32` | Pass | Covered by Forge+OptiFine launch on pinned Forge |
| OptiFine 1.20.1 | `1.20.1-OptiFine_HD_U_I6` | Pass | Covered by Forge+OptiFine launch |
| Forge + OptiFine | `1.20.1-forge-47.3.39` + `mods/OptiFine-1.20.1_HD_U_I6.jar` | Pass | Pass — 243 log lines, alive at 50s, Forge and OptiFine loaded, no crash |
| NeoForge 1.20.4 | `neoforge-20.4.253` | Pass | Pass — render thread texture atlases loaded, alive at 50s, no crash |

Real launch evidence is the generated `logs/latest.log` and process survival until the harness kills it after 50 seconds. NeoForge log included `Forge mod loading` / NeoForge classes and texture atlas creation; Forge+OptiFine log included `[OptiFine]` shader/texture reload lines and `MinecraftForge v47.3.39 Initialized`.

## Bugs found and fixed by the live validation

1. **Forge/NeoForge installer temp directory access denied** — the JVM tried to create its temp directory under system TEMP and received `AccessDeniedException` at `PostProcessors.loadData`. `runJavaInstaller` (and the OptiFine helper) now pass `-Djava.io.tmpdir=<installer-dir>/tmp`.
2. **Java download could stall on GitHub** — `downloadJavaRuntime` now falls back to Microsoft OpenJDK (`aka.ms/download-jdk`) when Adoptium's GitHub artifact cannot be downloaded, with shorter primary timeouts.
3. **NeoForge Maven unreachable** — installer JSON metadata/installer download falls back to BMCLAPI/ForgeCDN; the installer jar's `version.json` and `install_profile.json` URLs are rewritten to `neoforged.forgecdn.net` (on-disk original untouched). This fixes `JarJarFileSystems` missing on BMCLAPI.
4. **NeoForge real launch JPMS split package** — `-DignoreList=${version_name}.jar` did not match the actual parent client jar (`1.20.4.jar`), producing `Modules minecraft and _1._20_4 export package net.minecraft.server to module neoforge`. `buildMinecraftLaunch` now appends the actual client jar filename to every `-DignoreList` argument. Regression test added.
5. **Forge + OptiFine launch crash** — Forge 47.4+ breaks OptiFine I6 with `NoSuchMethodError ResourceLocation.parse(...)`. The combined flow now pins Forge to the newest pre-47.4 build (47.3.39 for 1.20.1) instead of latest; then both load and the client reaches render initialization.

## Remaining items after this round

- CurseForge modpack import is implemented and unit-tested via a mocked mirror; real mirror metadata was probed (`mod.mcimirror.top`), but a full live download of a large CurseForge pack is still to be exercised.
- HMCL export, MCBBS pack format import/export.
- Modrinth browser now searches/installs MODs, resource packs and shaders; modpack browsing/installation and installed-content update checking remain.
- More MOD conflict handling (optional/incompatible dependencies), version repair/delete UI, logs/crash diagnostics, final packaging and release.
