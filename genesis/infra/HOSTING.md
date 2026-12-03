# Genesis production hosting through a named Cloudflare Tunnel

Genesis is a Node application with an OpenSSL SLH-DSA verifier and a local SQLite ledger. Use a named Cloudflare Tunnel to publish that application from an existing always-on machine at no additional Cloudflare plan cost. An active Cloudflare DNS zone, an authorized named tunnel and a suitable host are separate prerequisites. GitHub Pages serves static files, and the current Node gateway needs a persistent filesystem. The RC2 Pages site can continue serving its own contract while Genesis comes online at its own hostname. [Cloudflare Tunnel setup](https://developers.cloudflare.com/tunnel/get-started/) · [Cloudflare quick tunnel limits](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) · [GitHub Pages hosting](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)

## Prepare the origin

Use a dedicated, always-on origin where Node and `cloudflared` run on the same machine. Keep port 4182 on loopback. Cloudflare Tunnel connects outbound, so an inbound firewall rule is unnecessary. Use the current frozen build and the approved manifest with `status: VERIFIED` and `explorerMatch: EXACT`. Genesis independently checks finality, the deployment receipt, the registry and the runtime with two RPC providers on every origin start.

Keep the private artifact staging directory and enrollment pin file outside the web directory and repository. The pin file maps each authenticated principal address to the separately authenticated SLH-DSA public-key fingerprint. Preserve one authorized random nonzero 32-byte gateway ID as an operator setting. That value is a public domain separator, and changing it invalidates existing signatures for this gateway. Use a dedicated operating system account and restrict the stage, pin file, connector credentials and the Genesis `var` directory to that account and the operator. Run a single Node writer against a persistent SQLite volume. Back up that ledger before an update with SQLite-aware tooling, or with the server stopped. Do not copy a live database file as a backup.

Set `MANDAVEX_PUBLIC_ORIGIN` to the exact approved HTTPS hostname, `MANDAVEX_STAGE_DIR` and `MANDAVEX_ENROLLMENT_PINS` to the private paths, and `MANDAVEX_GATEWAY_ID` to the pinned gateway identity. Keep these values in the service environment, with credential values outside command-line arguments, checked-in files and shell history. Use such a configured service environment to run the commands below.

```powershell
npm ci --ignore-scripts
npm run build
npm test
npm run serve
```

Use the exact Node build that passed the release tests or another maintained Node build that passes the same tests. The production origin remains unavailable until the verified manifest and exact build are supplied.

## Attach the named tunnel

For an existing locally managed tunnel, the generator writes `var/hosting/cloudflared.yml` only after validating the named hostname, tunnel UUID and the location of the existing credential file. It checks the file path and permissions boundary by location without reading the credential contents. It refuses to overwrite an existing configuration.

```powershell
node infra/configure-cloudflared.cjs genesis.example.com <existing-tunnel-uuid> <absolute-outside-repository-credential-file>
cloudflared tunnel --config var/hosting/cloudflared.yml ingress validate
cloudflared tunnel --config var/hosting/cloudflared.yml ingress rule https://genesis.example.com/api/config
node infra/verify-hosting.cjs https://genesis.example.com 4182
cloudflared tunnel --config var/hosting/cloudflared.yml run <existing-tunnel-uuid>
```

The tunnel needs a DNS route for that exact hostname. In a remotely managed tunnel, configure its public hostname in the dashboard with service URL `http://127.0.0.1:4182` and set the HTTP Host Header to the exact public hostname. The origin checks the incoming Host and the browser's Origin on POST. Keep the tunnel and Node on the same host so the plain HTTP hop stays on loopback. Cloudflare documents the encryption of the separate connector connection. Record the TLS settings actually observed after deployment before claiming transport properties. [Origin parameters](https://developers.cloudflare.com/tunnel/configuration/) · [Origin connection and TLS](https://developers.cloudflare.com/tunnel/troubleshooting/https-origins/)

Use a service manager for restart on failure and reboot. Use the existing host service account or provision a dedicated one. Store the connector token in its secure service configuration. Keep the connector metrics listener on loopback. Avoid a shared network filesystem for a multi-instance SQL writer. [Windows connector service](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/as-a-service/windows/)

## Verify and roll back

```powershell
node infra/verify-hosting.cjs https://genesis.example.com
```

The public probe verifies the same pinned release reported by the site, the hybrid domain and suite, the private-path boundary, security headers and rejection of cross-origin and unsigned release attempts. A successful probe establishes public transport and routing. Verify a separately approved task using genuine Agent ID holders with the existing live-runbook flow before announcing the production workspace. [Developer workflow](../docs/DEVELOPER.md) · [Release procedure](../docs/RELEASE.md)

For rollback, disconnect the Genesis hostname route or stop the Genesis connector and Node service, preserve the ledger and stage, and restore the prior verified release only if it expects the same persistent database schema and gateway ID. Keep RC2 connected to its own pinned deployment. Record the last confirmed public response and the reason for the rollback.

## Host prerequisites observed in the working environment

Node 26 is present. The shell has no `cloudflared` executable, configured Cloudflare API or Tunnel token, or standard local connector credential directory. The Wrangler installation in the related Crown checkout reports that it is not authenticated. The Cloudflare account entitlement, active project DNS zone and continuously running origin still need corroboration before production publication. An ephemeral Quick Tunnel is suitable only for development and grants no stable production hostname. Use the existing named tunnel and host if available. If the project has no Cloudflare-managed domain or always-on host, a separately authorized domain and host are required to make this path durable. [Cloudflare Tunnel setup](https://developers.cloudflare.com/tunnel/get-started/)


## Local validation

Both infrastructure tests passed with Node 26.13.1. The loopback test runs the Genesis HTTP server with fixture inputs and checks Host and Origin enforcement, the production manifest requirement, and the published API boundary. Run it with `node --test infra/hosting.test.cjs`.

A temporary copy of the official Cloudflare connector 2026.12.0 was verified against the release asset SHA-256 `d0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba`. Its ingress validation passed. Its route probe mapped the named host to loopback and a different host to HTTP 404. The tests used fixture credentials and performed no tunnel connection. [Cloudflared release](https://github.com/cloudflare/cloudflared/releases/tag/2026.12.0)
