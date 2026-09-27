# Agents-Of/office-procedures

Standing office procedures for the org-private-term agent fleet. See OFFICE-PROCEDURES.md.

## Local container quick start

On operator's Windows workstation, use the native `product-name` or `product-name_Red`
WSL Docker engine for product-name work. The former `org-private-term` runtime is deprecated.
Docker Desktop is not the recovery path
when it fails after reboot with a `dockerInference` lock or startup error.

From PowerShell, run this before any Docker command:

```powershell
& "$PWD\scripts\ensure-leagueos-docker.ps1" -Distro product-name
if ($LASTEXITCODE -ne 0) { throw 'product-name WSL Docker is unavailable; stop and report the exact output.' }
```

Do not run Compose automatically after the helper. First choose the runtime
mode in `OFFICE-PROCEDURES.md`, section 16: managed-grid mode inspects the
existing product-name grid and never runs `compose up`; isolated-lab mode requires
a native checkout plus an explicit non-overlapping matrix for ports, volumes,
networks, container names, and project name. Do not reset Docker Desktop,
delete Docker state, prune shared volumes, or mount a scratchpad checkout.
