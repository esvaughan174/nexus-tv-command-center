# NEXUS Command Center v0.5.2

Requires NEXUS Local TV Gateway v0.1.1 or later. Pair once with a private IPv4 URL on port 8765 and a random gateway-only key, stored locally on the TV. Direct HA authentication is not used. Local AES-GCM authenticated encryption with HKDF; no HA token crosses the LAN. The foreground TV requests status, eight fixed entertainment launches and one fixed Original Home command. Rotate the pairing key in the HA app to revoke. Not independently security audited; do not expose the gateway port to the internet.

## LG ORIG

The bottom-right LG ORIG button replaces Disconnect; it preserves the saved connection. Before sending the TV's HOME key, the gateway sets and verifies the HA helper `input_boolean.nexus_tv_original_home`. The native Home-to-NEXUS redirect automation must require this helper to be off. A separate HA automation watching the TV's app_id transition to `com.nexus.commandcenter` clears the helper when NEXUS is opened again. There is no timer that forces a return to NEXUS; the helper restores its previous state after HA restart. If the gateway cannot confirm the bypass, it refuses to send HOME.

## Previous release

0.5.1: webOS launch/relaunch, visibility, pageshow and focus recovery; foreground-only watchdog with stale-request recovery and no increased normal polling. LG may clear packaged-app storage on update; re-pair once if necessary. Keep v0.5.1 available for rollback; software installation is manual.
