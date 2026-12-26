# syntax=docker/dockerfile:1
# Build context: the backend/ folder  (docker build -f backend/Dockerfile backend)

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

# Restore first (cached layer) using only project/props files.
COPY Directory.Build.props Directory.Packages.props Inventory.slnx ./
COPY src/Inventory.Shared/Inventory.Shared.csproj                 src/Inventory.Shared/
COPY src/Inventory.Domain/Inventory.Domain.csproj                 src/Inventory.Domain/
COPY src/Inventory.Application/Inventory.Application.csproj       src/Inventory.Application/
COPY src/Inventory.Infrastructure/Inventory.Infrastructure.csproj src/Inventory.Infrastructure/
COPY src/Inventory.API/Inventory.API.csproj                       src/Inventory.API/
RUN dotnet restore src/Inventory.API/Inventory.API.csproj

COPY src/ src/
ARG VERSION=0.0.0-local
RUN dotnet publish src/Inventory.API/Inventory.API.csproj -c Release -o /app --no-restore \
    -p:InformationalVersion=${VERSION} -p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
ENV ASPNETCORE_HTTP_PORTS=8080 \
    DOTNET_CLI_TELEMETRY_OPTOUT=1 \
    DOTNET_gcServer=0
COPY --from=build /app ./
# A font with the ₹ sign for PDF exports (DejaVu, free licence); without it PDFs fall back to Helvetica and "Rs.".
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
# The uploads volume is mounted here; created now so the non-root user owns it.
RUN mkdir -p /app/uploads && chown "$APP_UID" /app/uploads
# Built-in non-root user of the official .NET images.
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "Inventory.API.dll"]
