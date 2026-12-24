# Agents-Of/office-procedures

## Local container quick start

Docker Desktop is not the recovery path
when it fails after reboot with a `dockerInference` lock or startup error.

Before any Docker command, run the local runtime recovery helper for your
environment, as described in `OFFICE-PROCEDURES.md`, section 16.

Do not run Compose automatically after the helper. First choose the runtime
mode in `OFFICE-PROCEDURES.md`, section 16: managed-grid mode inspects the
existing shared stack and never runs `compose up`; isolated-lab mode requires
a native checkout plus an explicit non-overlapping matrix for ports, volumes,
networks, container names, and project name. Do not reset Docker Desktop,
delete Docker state, prune shared volumes, or mount a scratchpad checkout.
