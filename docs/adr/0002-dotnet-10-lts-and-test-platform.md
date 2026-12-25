# ADR-0002: Stay on .NET 10 LTS; tests run on Microsoft.Testing.Platform

- **Status:** Accepted
- **Date:** 2026-12-26

## Context

.NET 11 (STS, supported until mid-2028) shipped in November 2026, and the newest ASP.NET Core / Npgsql / Serilog packages target `net11.0`. .NET 10 is LTS (supported until November 2028). The development machine has both SDKs.

xUnit v3 (4.x) runs on Microsoft.Testing.Platform (MTP). On the .NET 10 SDK, `dotnet test` refuses the old VSTest mode for MTP projects.

## Decision

- `global.json` pins SDK **10.0.x** (`rollForward: latestFeature`). All projects target `net10.0`.
- `Directory.Packages.props` keeps Microsoft.AspNetCore.*, Microsoft.Extensions.*, EF Core and Npgsql on their **10.x** lines.
- `global.json` sets `"test": { "runner": "Microsoft.Testing.Platform" }`. Test projects reference only `xunit.v3` (no `Microsoft.NET.Test.Sdk` / `xunit.runner.visualstudio`). Run with `dotnet test --solution backend/Inventory.slnx`.

## Consequences

- `dotnet add package` without a version picks 11.x by default. Always add the version to `Directory.Packages.props` deliberately.
- Moving to .NET 12 (the next LTS, expected November 2027) gets its own ADR.
